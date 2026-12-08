import type { MetricQueryRequest } from './metricClient';
import type { LiveSample } from './liveBuffer';

export type LiveStatus = 'subscribed' | 'resync-required' | 'paused' | 'unsubscribed';
export type LiveEvent =
  | { type: 'samples'; subscriptionId: string; sequence: number; samples: LiveSample[] }
  | { type: 'status'; subscriptionId: string; state: LiveStatus; detail?: string }
  | { type: 'error'; subscriptionId?: string; code: string; message: string };

type SocketLike = {
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  send: (payload: string) => void;
  close: () => void;
};

export type SocketFactory = (url: string) => SocketLike;
export type LiveListener = (event: LiveEvent) => void;
export type LiveSubscription = { key: string; unsubscribe: () => void };

const defaultOpenTimeoutMs = 5000;
const maxReconnectDelayMs = 10000;
const subscriptionReleaseGraceMs = 250;
const socketIdleCloseGraceMs = 10000;
const heartbeatIntervalMs = 30000;

export class LiveClientError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

type SharedSubscription = {
  key: string;
  id: string;
  request: MetricQueryRequest;
  listeners: Set<LiveListener>;
  releaseTimer: ReturnType<typeof setTimeout> | null;
  sent: boolean;
  lastSequence: number;
};

function sortedValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sortedValue(item)]));
  }
  return value;
}

export function liveQueryKey(request: MetricQueryRequest): string {
  // `from` and `to` seed the historical query only. Once subscribed, the live
  // sampler continuously evaluates the semantic metric at `stepSeconds`;
  // rotating to a dashboard with the same metric must therefore share the
  // existing stream instead of opening a new socket for a newer seed window.
  const { range, ...semantic } = request;
  return JSON.stringify(sortedValue({ ...semantic, range: { stepSeconds: range.stepSeconds } }));
}

function defaultSocketFactory(url: string): SocketLike {
  const parsed = new URL(url, window.location.href);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return new WebSocket(parsed.toString()) as unknown as SocketLike;
}

export class LiveClient {
  private readonly url: string;
  private readonly factory: SocketFactory;
  private socket: SocketLike | null = null;
  private opening: Promise<void> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private idleCloseTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private heartbeatSequence = 0;
  private sequence = 0;
  private hidden = false;
  private readonly subscriptions = new Map<string, SharedSubscription>();
  private readonly byId = new Map<string, SharedSubscription>();
  private readonly visibilityHandler: (() => void) | null;

  constructor(url = '/api/v1/live', factory: SocketFactory = defaultSocketFactory) {
    this.url = url;
    this.factory = factory;
    if (typeof document !== 'undefined') {
      this.hidden = document.visibilityState === 'hidden';
      this.visibilityHandler = () => {
        this.hidden = document.visibilityState === 'hidden';
        this.resubscribeAll();
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    } else {
      this.visibilityHandler = null;
    }
  }

  subscribe(request: MetricQueryRequest, listener: LiveListener): LiveSubscription {
    this.cancelIdleClose();
    const key = liveQueryKey(request);
    let shared = this.subscriptions.get(key);
    if (!shared) {
      shared = { key, id: 'browser-' + (++this.sequence), request, listeners: new Set(), releaseTimer: null, sent: false, lastSequence: 0 };
      this.subscriptions.set(key, shared);
      this.byId.set(shared.id, shared);
    }
    if (shared.releaseTimer) clearTimeout(shared.releaseTimer);
    shared.releaseTimer = null;
    shared.listeners.add(listener);
    let active = true;
    void this.ensureOpen().then(() => {
      if (active && this.subscriptions.get(key) === shared) this.sendSubscribe(shared);
    }).catch((error: unknown) => {
      this.notify(shared as SharedSubscription, { type: 'error', subscriptionId: shared?.id, code: error instanceof LiveClientError ? error.code : 'LIVE_CONNECTION_UNAVAILABLE', message: error instanceof Error ? error.message : 'Live verbinding is niet beschikbaar.' });
      this.scheduleReconnect();
    });
    return { key, unsubscribe: () => {
      if (!active) return;
      active = false;
      this.removeListener(shared as SharedSubscription, listener);
    }};
  }

  /**
   * Drops shared subscriptions that no longer have listeners. `removeListener`
   * already does this on the happy path; this is the safety net for a component
   * tree that unmounts without a matching unsubscribe (dashboard rotation on a
   * wallboard, a widget that threw), so neither map grows for the lifetime of
   * the process.
   */
  releaseUnused(): void {
    [...this.subscriptions.values()].forEach((shared) => {
      if (shared.listeners.size > 0) return;
      this.scheduleRelease(shared);
    });
  }

  close(): void {
    this.stopHeartbeat();
    this.cancelIdleClose();
    this.subscriptions.forEach((shared) => {
      if (shared.releaseTimer) clearTimeout(shared.releaseTimer);
      shared.releaseTimer = null;
    });
    this.subscriptions.clear();
    this.byId.clear();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    const socket = this.socket;
    this.socket = null;
    this.opening = null;
    socket?.close();
  }

  private removeListener(shared: SharedSubscription, listener: LiveListener): void {
    shared.listeners.delete(listener);
    if (shared.listeners.size > 0) return;
    this.scheduleRelease(shared);
  }

  private scheduleRelease(shared: SharedSubscription): void {
    if (shared.releaseTimer) return;
    shared.releaseTimer = setTimeout(() => {
      shared.releaseTimer = null;
      if (shared.listeners.size > 0 || this.subscriptions.get(shared.key) !== shared) return;
      this.subscriptions.delete(shared.key);
      this.byId.delete(shared.id);
      if (shared.sent && this.socket?.readyState === 1) {
        this.socket.send(JSON.stringify({ schemaVersion: 1, type: 'unsubscribe', subscriptionId: shared.id }));
      }
      if (this.subscriptions.size === 0 && this.socket) this.scheduleIdleClose();
    }, subscriptionReleaseGraceMs);
  }

  private scheduleIdleClose(): void {
    if (this.idleCloseTimer || !this.socket) return;
    this.idleCloseTimer = setTimeout(() => {
      this.idleCloseTimer = null;
      if (this.subscriptions.size === 0) this.close();
    }, socketIdleCloseGraceMs);
  }

  private cancelIdleClose(): void {
    if (this.idleCloseTimer) clearTimeout(this.idleCloseTimer);
    this.idleCloseTimer = null;
  }

  private ensureOpen(): Promise<void> {
    this.cancelIdleClose();
    if (this.socket?.readyState === 1) return Promise.resolve();
    if (this.opening) return this.opening;
    const socket = this.factory(this.url);
    this.socket = socket;
    this.opening = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.close();
        reject(new LiveClientError('LIVE_CONNECTION_TIMEOUT', 'Live verbinding reageert niet.'));
      }, defaultOpenTimeoutMs);
      socket.onopen = () => {
        clearTimeout(timer);
        this.reconnectAttempt = 0;
        this.startHeartbeat();
        resolve();
        this.byId.forEach((shared) => this.sendSubscribe(shared));
      };
      socket.onerror = () => { clearTimeout(timer); reject(new LiveClientError('LIVE_CONNECTION_UNAVAILABLE', 'Live verbinding is niet beschikbaar.')); };
      socket.onclose = () => {
        clearTimeout(timer);
        this.stopHeartbeat();
        if (this.socket === socket) this.socket = null;
        this.byId.forEach((shared) => {
          shared.sent = false;
          shared.lastSequence = 0;
          this.notify(shared, { type: 'status', subscriptionId: shared.id, state: 'resync-required', detail: 'Live verbinding wordt hersteld.' });
        });
        if (this.subscriptions.size > 0) this.scheduleReconnect();
      };
      socket.onmessage = (event) => this.handleMessage(event.data);
    }).finally(() => {
      if (this.opening) this.opening = null;
    });
    return this.opening;
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.subscriptions.size === 0) return;
    const delay = Math.min(maxReconnectDelayMs, 1000 * (2 ** this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.ensureOpen().catch(() => this.scheduleReconnect());
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket?.readyState !== 1 || this.subscriptions.size === 0) return;
      this.heartbeatSequence += 1;
      this.socket.send(JSON.stringify({ schemaVersion: 1, type: 'ping', nonce: 'browser-' + this.heartbeatSequence }));
    }, heartbeatIntervalMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private effectiveInterval(shared: SharedSubscription): number {
    const requested = Math.max(1, Math.min(300, Math.round(shared.request.range.stepSeconds)));
    return this.hidden ? Math.min(300, Math.max(requested, requested * 5)) : requested;
  }

  private sendSubscribe(shared: SharedSubscription): void {
    if (shared.sent || this.socket?.readyState !== 1) return;
    shared.sent = true;
    this.socket.send(JSON.stringify({ schemaVersion: 1, type: 'subscribe', subscriptionId: shared.id, query: shared.request, intervalSeconds: this.effectiveInterval(shared) }));
  }

  private resubscribeAll(): void {
    if (this.socket?.readyState !== 1) return;
    this.byId.forEach((shared) => {
      if (shared.sent) {
        this.socket?.send(JSON.stringify({ schemaVersion: 1, type: 'unsubscribe', subscriptionId: shared.id }));
        shared.sent = false;
        shared.lastSequence = 0;
      }
      this.sendSubscribe(shared);
    });
  }

  private requestResync(shared: SharedSubscription): void {
    this.notify(shared, { type: 'status', subscriptionId: shared.id, state: 'resync-required', detail: 'Live data bevat een gat; synchronisatie wordt herhaald.' });
    if (this.socket?.readyState === 1 && shared.sent) {
      this.socket.send(JSON.stringify({ schemaVersion: 1, type: 'unsubscribe', subscriptionId: shared.id }));
      shared.sent = false;
    }
    shared.lastSequence = 0;
    this.sendSubscribe(shared);
  }

  private handleMessage(data: unknown): void {
    if (typeof data !== 'string') return;
    let message: Record<string, unknown>;
    try { message = JSON.parse(data) as Record<string, unknown>; } catch { return; }
    const id = typeof message.subscriptionId === 'string' ? message.subscriptionId : undefined;
    const shared = id ? this.byId.get(id) : undefined;
    if (message.type === 'samples' && shared && Array.isArray(message.samples) && typeof message.sequence === 'number') {
      if (message.sequence <= shared.lastSequence) return;
      if (shared.lastSequence > 0 && message.sequence > shared.lastSequence + 1) {
        this.requestResync(shared);
        return;
      }
      shared.lastSequence = message.sequence;
      this.notify(shared, { type: 'samples', subscriptionId: shared.id, sequence: message.sequence, samples: message.samples as LiveSample[] });
    } else if (message.type === 'status' && shared && typeof message.state === 'string') {
      this.notify(shared, { type: 'status', subscriptionId: shared.id, state: message.state as LiveStatus, detail: typeof message.detail === 'string' ? message.detail : undefined });
    } else if (message.type === 'error' && shared) {
      this.notify(shared, { type: 'error', subscriptionId: shared.id, code: String(message.code ?? 'LIVE_ERROR'), message: String(message.message ?? 'Live fout.') });
    }
  }

  private notify(shared: SharedSubscription, event: LiveEvent): void {
    [...shared.listeners].forEach((listener) => listener(event));
  }
}
