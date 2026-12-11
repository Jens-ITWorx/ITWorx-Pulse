import { useEffect, useState } from 'react';
import { copy } from './copy';
import { presentComponent, presentReason } from './presentation';

export type ComponentStatus = { id: string; state: string; reason: string; lastSuccessAt?: string };
export type SourceLag = { sourceId: string; state: string; reason: string; ageSeconds?: number };
export type BackupStatus = { state: string; reason: string; ageSeconds?: number; verifiedAt?: string; lastSuccessAt?: string };
export type SystemStatus = {
  version: string;
  release?: { version: string; commit: string; builtAt?: string; migrationVersion: string };
  generatedAt: string;
  overallState: string;
  components: ComponentStatus[];
  backup: BackupStatus;
  sourceLag: SourceLag[];
};

export type SystemStatusState = 'loading' | 'ready' | 'error' | 'unauthorized' | 'forbidden';
export type SystemStatusSnapshot = { state: SystemStatusState; status: SystemStatus | null; fetchedAt: number };

/**
 * ADR-0008: a snapshot older than this is treated as missing telemetry. It is
 * generous relative to the refresh interval so that a single skipped refresh
 * does not flip the badge, but it guarantees a wallboard that lost its backend
 * degrades to Unknown instead of freezing on a green badge.
 */
export const STALE_AFTER_MS = 180_000;
export const BACKUP_STALE_AFTER_SECONDS = 24 * 60 * 60;
const REFRESH_MS = 30_000;

const listeners = new Set<(snapshot: SystemStatusSnapshot) => void>();
let snapshot: SystemStatusSnapshot = { state: 'loading', status: null, fetchedAt: 0 };
let controller: AbortController | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function publish(next: SystemStatusSnapshot): void {
  snapshot = next;
  [...listeners].forEach((listener) => listener(snapshot));
}

async function load(): Promise<void> {
  // A newer request always wins; the older one is aborted and its result
  // discarded even if it happened to resolve first.
  controller?.abort();
  const active = new AbortController();
  controller = active;
  try {
    const response = await fetch('/api/v1/system/status', { signal: active.signal });
    if (controller !== active) return;
    if (response.status === 401) {
      publish({ state: 'unauthorized', status: null, fetchedAt: Date.now() });
      return;
    }
    if (response.status === 403) {
      publish({ state: 'forbidden', status: null, fetchedAt: Date.now() });
      return;
    }
    if (!response.ok) throw new Error('status');
    const value = await response.json() as SystemStatus;
    if (controller !== active) return;
    publish({ state: 'ready', status: value, fetchedAt: Date.now() });
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    if (controller !== active) return;
    // ADR-0008: a failed refresh must never leave a previously healthy snapshot
    // behind as if it were current.
    publish({ state: 'error', status: null, fetchedAt: Date.now() });
  } finally {
    if (controller === active) controller = null;
  }
}

let requestedAt = 0;

/** Starts a request only when nothing recent is in flight or cached. */
function loadIfStale(): void {
  const now = Date.now();
  if (controller && now - requestedAt < REFRESH_MS) return;
  if (snapshot.fetchedAt !== 0 && now - snapshot.fetchedAt < REFRESH_MS) return;
  requestedAt = now;
  void load();
}

/** Forces a refresh, e.g. from a retry button. */
export function refreshSystemStatus(): void {
  publish({ state: 'loading', status: null, fetchedAt: 0 });
  requestedAt = Date.now();
  void load();
}

/** Clears the singleton between isolated DOM tests; production code never calls this. */
export function resetSystemStatusForTests(): void {
  if (timer) clearInterval(timer);
  timer = null;
  controller?.abort();
  controller = null;
  listeners.clear();
  snapshot = { state: 'loading', status: null, fetchedAt: 0 };
  requestedAt = 0;
}

/**
 * One shared `/api/v1/system/status` reader. Several surfaces (overview,
 * sidebar, dashboard header, status page) need the same aggregate, and a
 * rotating wallboard remounts them constantly; a single polled store keeps that
 * to one bounded request per interval and cleans up when the last consumer goes.
 */
export function useSystemStatus(): SystemStatusSnapshot {
  const [value, setValue] = useState<SystemStatusSnapshot>(snapshot);
  useEffect(() => {
    listeners.add(setValue);
    setValue(snapshot);
    queueMicrotask(() => {
      if (listeners.has(setValue)) loadIfStale();
    });
    if (!timer) timer = setInterval(() => { requestedAt = Date.now(); void load(); }, REFRESH_MS);
    return () => {
      listeners.delete(setValue);
      if (listeners.size > 0) return;
      if (timer) clearInterval(timer);
      timer = null;
      controller?.abort();
      controller = null;
    };
  }, []);
  return value;
}

export function systemStateLabel(state: string): string {
  if (state === 'healthy') return copy.systemStatus.healthy;
  if (state === 'disabled') return copy.systemStatus.disabled;
  if (state === 'degraded') return copy.systemStatus.degraded;
  return copy.systemStatus.unknown;
}

export function componentStatus(status: SystemStatus | null, id: string): ComponentStatus | null {
  return status?.components.find((component) => component.id === id) ?? null;
}

/** Fails closed when an allegedly healthy backup is old or has no usable age. */
export function backupPresentation(backup: BackupStatus | undefined, now = Date.now()): BackupStatus {
  if (!backup) return { state: 'unknown', reason: 'no_verified_backup' };
  let ageSeconds = backup.ageSeconds;
  if (ageSeconds == null || !Number.isFinite(ageSeconds)) {
    const observed = Date.parse(backup.lastSuccessAt ?? backup.verifiedAt ?? '');
    ageSeconds = Number.isNaN(observed) ? undefined : Math.max(0, (now - observed) / 1000);
  }
  if (backup.state !== 'healthy') return { ...backup, ageSeconds };
  if (ageSeconds == null) return { ...backup, state: 'unknown', reason: 'no_verified_backup', ageSeconds };
  if (ageSeconds > BACKUP_STALE_AFTER_SECONDS) return { ...backup, state: 'degraded', reason: 'backup_stale', ageSeconds };
  return { ...backup, ageSeconds };
}

function isStale(snapshotValue: SystemStatusSnapshot, now: number): boolean {
  const generated = Date.parse(snapshotValue.status?.generatedAt ?? '');
  if (Number.isNaN(generated)) return true;
  return now - generated > STALE_AFTER_MS || now - snapshotValue.fetchedAt > STALE_AFTER_MS;
}

export type AggregateStatus = { state: string; label: string; tone: 'ready' | 'unknown'; detail: string; stale: boolean };

/**
 * Maps a snapshot to what the UI may claim. ADR-0008: only a `ready` snapshot
 * whose payload says `healthy` and whose observation is fresh may render as
 * healthy. Loading, error, unauthorized, forbidden, unknown, missing and stale
 * all render as Unknown, and `degraded`/`disabled` keep the Unknown tone because
 * neither is a healthy system.
 */
export function aggregateStatus(snapshotValue: SystemStatusSnapshot, now = Date.now()): AggregateStatus {
  if (snapshotValue.state === 'loading') {
    return { state: 'unknown', label: copy.systemStatus.unknown, tone: 'unknown', detail: copy.overview.statusLoadingDetail, stale: false };
  }
  if (snapshotValue.state === 'unauthorized') {
    return { state: 'unknown', label: copy.systemStatus.unknown, tone: 'unknown', detail: copy.overview.unauthorizedDetail, stale: false };
  }
  if (snapshotValue.state === 'forbidden') {
    return { state: 'unknown', label: copy.systemStatus.unknown, tone: 'unknown', detail: copy.overview.forbiddenDetail, stale: false };
  }
  if (snapshotValue.state === 'error' || !snapshotValue.status) {
    return { state: 'unknown', label: copy.systemStatus.unknown, tone: 'unknown', detail: copy.overview.unavailableDetail, stale: false };
  }
  const stale = isStale(snapshotValue, now);
  if (stale) {
    return { state: 'unknown', label: copy.systemStatus.unknown, tone: 'unknown', detail: copy.overview.staleDetail, stale: true };
  }
  const state = snapshotValue.status.overallState;
  if (state === 'healthy') {
    return { state, label: copy.systemStatus.healthy, tone: 'ready', detail: copy.overview.healthyDetail, stale: false };
  }
  if (state === 'degraded') {
    return { state, label: copy.systemStatus.degraded, tone: 'unknown', detail: copy.overview.degradedDetail, stale: false };
  }
  if (state === 'disabled') {
    return { state, label: copy.systemStatus.disabled, tone: 'unknown', detail: copy.overview.disabledDetail, stale: false };
  }
  const connectedSources = snapshotValue.status.sourceLag?.length ?? 0;
  return { state: 'unknown', label: copy.systemStatus.unknown, tone: 'unknown', detail: connectedSources > 0 ? copy.overview.partialDetail : copy.overview.unknownDetail, stale: false };
}

/** The optimistic overview heading is reserved for a fully healthy, issue-free view. */
export function overviewTitle(status: AggregateStatus, problemCount: number, operationalAttention = false): string {
  if (status.state === 'healthy' && problemCount === 0 && !operationalAttention) return copy.overview.title;
  if (status.state === 'degraded' || problemCount > 0 || operationalAttention) return copy.overview.attentionTitle;
  return copy.overview.unknownTitle;
}

/** Bounded list of non-healthy signals, used for the degraded overview summary. */
export function statusProblems(status: SystemStatus | null): Array<{ id: string; label: string; reason: string }> {
  if (!status) return [];
  const required = new Set(['database', 'worker', 'prometheus', 'query', 'unraid', 'storage']);
  const actionableComponents = (status.components ?? []).filter((component) => component.state !== 'healthy' && (component.state !== 'disabled' || required.has(component.id)));
  const componentIDs = new Set(actionableComponents.map((component) => component.id));
  const components = actionableComponents
    .map((component) => ({ id: 'component:' + component.id, label: presentComponent(component.id), reason: presentReason(component.reason) }));
  const sources = (status.sourceLag ?? []).filter((source) => source.state !== 'healthy' && !componentIDs.has(source.sourceId))
    .map((source) => ({ id: 'source:' + source.sourceId, label: presentComponent(source.sourceId), reason: presentReason(source.reason) }));
  const backupStatus = backupPresentation(status.backup);
  const backup = backupStatus.state !== 'healthy' && backupStatus.state !== 'disabled'
    ? [{ id: 'backup', label: copy.systemStatus.backup, reason: presentReason(backupStatus.reason) }]
    : [];
  return [...components, ...sources, ...backup].slice(0, 10);
}
