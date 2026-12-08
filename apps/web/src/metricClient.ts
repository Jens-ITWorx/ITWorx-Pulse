import { UI_LOCALE, UI_TIME_ZONE } from './locale';
export type MetricFreshness = 'fresh' | 'delayed' | 'stale' | 'unavailable';
export type MetricRangePreset = 'live' | '15m' | '1h' | '6h' | '24h' | '7d' | '30d';
export type MetricRange = { from: string; to: string; stepSeconds: number };
export type MetricQueryRequest = { metric: string; scope?: Record<string, string>; range: MetricRange; aggregation?: string; groupBy?: string[]; maxSeries?: number; maxPoints?: number };
export type MetricInspector = { semanticMetric: string; generatedQuery: string; cost: { series: number; points: number; estimatedSamples: number }; limits: { maxSeries: number; maxPoints: number } };
export type MetricQueryResponse = { status: string; data: unknown; warnings?: string[]; provenance: { source: string; metric: string; catalogVersion: string; cacheKey: string }; sourceObservedAt: string; receivedAt: string; freshness: MetricFreshness; cacheHit: boolean; inspector?: MetricInspector };
export type MetricProblem = { code: string; detail: string; fields?: Record<string, string> };

export class MetricApiError extends Error {
  constructor(readonly status: number, readonly problem?: MetricProblem) { super(problem?.detail ?? ((status >= 500 || status === 404 || status === 0) ? 'De metricbron is tijdelijk niet beschikbaar.' : 'Metricquery mislukt.')); }
  get actionable(): string { if (this.status >= 500 || this.status === 404) return 'De metricbron is tijdelijk niet beschikbaar.'; if (this.problem?.code === 'QUERY_POINT_LIMIT' || this.problem?.code === 'QUERY_SERIES_LIMIT' || this.problem?.code === 'QUERY_COST_LIMIT') return 'Verklein de periode of beperk het aantal reeksen.'; return this.message; }
}

export class MetricClient {
  // Resolve the ambient fetch at request time. Runtime widget modules are
  // evaluated before App installs the shared session watcher; capturing the
  // native function here would bypass that wrapper and can also invoke an
  // unbound browser fetch implementation.
  constructor(private readonly fetcher: typeof fetch = (input, init) => fetch(input, init)) {}
  async queryRange(request: MetricQueryRequest, signal?: AbortSignal): Promise<MetricQueryResponse> {
    const response = await this.fetcher('/api/v1/metrics/query-range', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal });
    if (!response.ok) {
      let problem: MetricProblem | undefined;
      try { problem = await response.json() as MetricProblem; } catch { /* safe fallback below */ }
      throw new MetricApiError(response.status, problem);
    }
    return await response.json() as MetricQueryResponse;
  }
}

export function rangeForPreset(preset: MetricRangePreset, now = new Date()): MetricRange {
  const seconds: Record<MetricRangePreset, number> = { live: 300, '15m': 900, '1h': 3600, '6h': 21600, '24h': 86400, '7d': 604800, '30d': 2592000 };
  const to = new Date(now.getTime());
  const from = new Date(to.getTime() - seconds[preset] * 1000);
  const stepSeconds = preset === 'live' ? 15 : Math.max(15, Math.ceil(seconds[preset] / 4000));
  return { from: from.toISOString(), to: to.toISOString(), stepSeconds };
}

export function rangeForSelection(selection: string, now = new Date()): MetricRange {
  if (selection === 'paused') return rangeForPreset('live', now);
  if (selection.startsWith('custom|')) {
    const [, fromRaw = '', toRaw = ''] = selection.split('|', 3);
    const from = new Date(fromRaw);
    const to = new Date(toRaw);
    if (!Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) && from < to) {
      const seconds = Math.max(1, (to.getTime() - from.getTime()) / 1000);
      return { from: from.toISOString(), to: to.toISOString(), stepSeconds: Math.max(15, Math.ceil(seconds / 4000)) };
    }
    return rangeForPreset('1h', now);
  }
  const supported: readonly MetricRangePreset[] = ['live', '15m', '1h', '6h', '24h', '7d', '30d'];
  return rangeForPreset(supported.includes(selection as MetricRangePreset) ? selection as MetricRangePreset : '1h', now);
}

export function displayTime(iso: string, locale = UI_LOCALE): string { const date = new Date(iso); return Number.isNaN(date.getTime()) ? 'Onbekende tijd' : new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short', timeZone: UI_TIME_ZONE }).format(date); }
