export type ApiProblem = { title?: string; detail?: string; status?: number; code?: string; correlationId?: string; instance?: string };

export class ApiProblemError extends Error {
  constructor(readonly status: number, readonly problem: ApiProblem, readonly correlationId?: string) {
    super(problem.detail || problem.title || `API request failed (${status})`);
    this.name = 'ApiProblemError';
  }
}

type RequestOptions = RequestInit & { retries?: number };

function retryable(method: string, status: number): boolean {
  return method === 'GET' && (status === 429 || status === 502 || status === 503 || status === 504);
}

async function problemFrom(response: Response): Promise<ApiProblem> {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('json')) return {};
  try {
    const value = await response.json() as Record<string, unknown>;
    const bounded = (field: string, limit: number) => typeof value[field] === 'string' ? value[field].slice(0, limit) : undefined;
    return { title: bounded('title', 240), detail: bounded('detail', 1000), code: bounded('code', 120), correlationId: bounded('correlationId', 160), instance: bounded('instance', 500), status: typeof value.status === 'number' ? value.status : undefined };
  } catch { return {}; }
}

export async function requestJSON<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const { retries = 0, ...init } = options;
  const method = (init.method || 'GET').toUpperCase();
  const attempts = Math.min(2, Math.max(0, Math.trunc(retries))) + 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let response: Response;
    try { response = await fetch(url, { cache: 'no-store', ...init }); }
    catch (error) {
      if (attempt + 1 < attempts && method === 'GET' && !(error instanceof DOMException && error.name === 'AbortError')) continue;
      throw error;
    }
    if (response.ok) return response.status === 204 ? undefined as T : response.json() as Promise<T>;
    if (attempt + 1 < attempts && retryable(method, response.status)) continue;
    const problem = await problemFrom(response);
    const correlationId = (response.headers.get('x-correlation-id') || problem.correlationId)?.slice(0, 160);
    throw new ApiProblemError(response.status, problem, correlationId || undefined);
  }
  throw new ApiProblemError(500, { title: 'Onbereikbare requeststatus' });
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}
