// Frontend half of the OIDC sign-in flow.
//
// The backend exposes `GET /auth/login` (302 to the identity provider) and
// `GET /auth/callback` (302 back into the app). Sign-in is therefore a full
// document navigation, never a fetch: a redirect to a third-party identity
// provider cannot be followed by XHR.
export const LOGIN_PATH = '/auth/login';
// Query parameter used to hand the backend a relative in-app path to return to.
export const RETURN_PARAM = 'redirect';
// Query parameters the backend may set when it redirects back after a failed or
// cancelled authorization. `error` is the OAuth 2.0 / OIDC standard name.
export const ERROR_PARAMS = ['reason', 'error'] as const;

export type AuthNoticeKind = 'required' | 'expired' | 'failed' | 'cancelled';
export type AuthNotice = { kind: AuthNoticeKind; returnPath: string };

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * Reduces an arbitrary value to a safe, relative, in-app path. Anything that
 * could leave the origin (absolute URLs, protocol-relative `//host`, backslash
 * variants, control characters) collapses to the overview route.
 */
export function safeReturnPath(value: string | null | undefined): string {
  if (typeof value !== 'string' || value === '') return '/';
  const candidate = value.trim();
  if (!candidate.startsWith('/')) return '/';
  if (candidate.startsWith('//') || candidate.startsWith('/\\')) return '/';
  if (CONTROL_CHARACTERS.test(candidate)) return '/';
  return candidate;
}

/** The current in-app location, including query and hash, as a safe return path. */
export function currentReturnPath(): string {
  if (typeof window === 'undefined') return '/';
  return safeReturnPath(window.location.pathname + window.location.search + window.location.hash);
}

/** Absolute-path href for the backend login entry point. */
export function loginHref(returnPath: string = currentReturnPath()): string {
  const target = safeReturnPath(returnPath);
  return target === '/' ? LOGIN_PATH : LOGIN_PATH + '?' + RETURN_PARAM + '=' + encodeURIComponent(target);
}

/** Leaves the SPA and hands control to the backend login endpoint. */
export function startLogin(returnPath: string = currentReturnPath()): void {
  if (typeof window === 'undefined') return;
  window.location.assign(loginHref(returnPath));
}

function noticeKind(raw: string): AuthNoticeKind {
  const value = raw.toLowerCase();
  if (value === 'access_denied' || value === 'cancelled' || value === 'canceled' || value === 'user_cancelled') return 'cancelled';
  return 'failed';
}

/**
 * Reads a failed/cancelled-login marker left in the URL by `/auth/callback` and
 * removes it again, so a refresh or a shared link does not resurrect the notice.
 */
export function consumeAuthNoticeFromUrl(): AuthNotice | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const present = ERROR_PARAMS.find((name) => (params.get(name) ?? '') !== '');
  if (!present) return null;
  const kind = noticeKind(params.get(present) ?? '');
  ERROR_PARAMS.forEach((name) => params.delete(name));
  const query = params.toString();
  window.history.replaceState({}, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
  return { kind, returnPath: currentReturnPath() };
}

type SessionListener = (notice: AuthNotice) => void;
const sessionListeners = new Set<SessionListener>();
let sawAuthenticatedResponse = false;
let watcherInstalled = false;
let sessionRevoked = false;
const sessionController = new AbortController();

/** Subscribe to authentication failures observed on any API call. */
export function onUnauthenticated(listener: SessionListener): () => void {
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}

function emitUnauthenticated(): void {
  // A 401 before any successful API call is an unauthenticated first visit; a
  // 401 after one is a session that expired while the user was working.
  const notice: AuthNotice = { kind: sawAuthenticatedResponse ? 'expired' : 'required', returnPath: currentReturnPath() };
  [...sessionListeners].forEach((listener) => listener(notice));
}

function isSameOriginAPIRequest(input: RequestInfo | URL): boolean {
  if (typeof window === 'undefined') return false;
  const raw = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
  const url = new URL(raw, window.location.href);
  return url.origin === window.location.origin && (url.pathname === '/api' || url.pathname.startsWith('/api/'));
}

function revokeSession(): void {
  if (sessionRevoked) return;
  sessionRevoked = true;
  sessionController.abort();
  emitUnauthenticated();
}

export function apiRequestInit(input: RequestInfo | URL, init?: RequestInit): RequestInit | undefined {
  if (!isSameOriginAPIRequest(input)) return init;
  const signal = init?.signal ? AbortSignal.any([init.signal, sessionController.signal]) : sessionController.signal;
  return { ...init, cache: 'no-store', signal };
}

/**
 * Observes API responses in one place so that a 401 on any page can offer a
 * sign-in affordance without every page having to know about authentication.
 * Responses are passed through untouched; only the notification is added.
 */
export function installSessionWatcher(): void {
  if (watcherInstalled || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  watcherInstalled = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!isSameOriginAPIRequest(input)) return original(input, init);
    if (sessionRevoked) return new Response(null, { status: 401, statusText: 'Unauthorized' });
    const response = await original(input, apiRequestInit(input, init));
    if (response.status === 401) revokeSession();
    else if (response.ok) sawAuthenticatedResponse = true;
    return response;
  };
}
