import { formatDateTime } from './locale';
import { useEffect, useState } from 'react';
import { copy } from './copy';

type Forecast = {
  entityId: string;
  name: string;
  kind: string;
  enabled: boolean;
  method: string;
  windowSeconds: number;
  dataPoints: number;
  confidence: string;
  currentUsedBytes: number;
  capacityBytes: number;
  rateBytesPerDay: number;
  daysToCapacity?: number;
  projectedAt?: string;
  reason?: string;
};
type Snapshot = { contractVersion: string; generatedAt: string; policy: { enabled: boolean; windowSeconds: number; minPoints: number; method: string }; items: Forecast[]; qualifiedCount: number; reason?: string };

function formatBytes(value: number): string { if (!Number.isFinite(value) || value < 0) return '—'; const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let amount = value; let index = 0; while (amount >= 1024 && index < units.length - 1) { amount /= 1024; index += 1; } return `${amount.toLocaleString('nl-BE', { maximumFractionDigits: 1 })} ${units[index]}`; }
function formatWindow(seconds: number): string { const days = Math.round(seconds / 86400); return `${days} ${days === 1 ? copy.capacity.day : copy.capacity.days}`; }
function formatDate(value?: string): string { return formatDateTime(value); }
function label(value: string): string {
  const labels: Record<string, string> = {
    linear_median_rate: copy.capacity.linearMedian, insufficient_data: copy.capacity.insufficient,
    disabled: copy.capacity.disabled, high: copy.capacity.high, medium: copy.capacity.medium,
    low: copy.capacity.low, none: copy.capacity.none, insufficient_points: copy.capacity.insufficientPoints,
    insufficient_time_span: copy.capacity.insufficientSpan, history_stale: copy.capacity.historyStale,
    history_unavailable: copy.capacity.historyUnavailable, source_unavailable: copy.capacity.sourceUnavailable,
    no_capacity_entities: copy.capacity.noEntities, capacity_unknown_or_reached: copy.capacity.capacityUnknown,
    no_positive_growth: copy.capacity.noGrowth, bulk_import_detected: copy.capacity.bulkImport,
    irregular_intervals: copy.capacity.irregular, disabled_by_policy: copy.capacity.disabledByPolicy,
  };
  return labels[value] ?? copy.capacity.unknown;
}

export function CapacityPage() {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  useEffect(() => { const controller = new AbortController(); fetch('/api/v1/forecasts', { signal: controller.signal }).then((response) => { if (!response.ok) throw new Error('forecasts'); return response.json() as Promise<Snapshot>; }).then((data) => { setSnapshot(data); setState('ready'); }).catch((error: unknown) => { if (error instanceof DOMException && error.name === 'AbortError') return; setState('error'); }); return () => controller.abort(); }, []);
  if (state === 'loading') return <section className="state-page" role="status"><span className="loader" aria-hidden="true" /><h1>{copy.capacity.loading}</h1></section>;
  if (state === 'error' || !snapshot) return <section className="state-page" role="alert"><span className="state-icon" aria-hidden="true">×</span><h1>{copy.capacity.errorTitle}</h1><p>{copy.capacity.errorDetail}</p></section>;
  return <><header className="page-intro"><p className="eyebrow">{copy.capacity.eyebrow}</p><h1>{copy.capacity.title}</h1><p className="intro">{copy.capacity.intro}</p></header><section className="card container-summary" aria-labelledby="capacity-policy-title"><div className="card-heading"><div><p className="card-kicker">{copy.capacity.policy}</p><h2 id="capacity-policy-title">{snapshot.policy.enabled ? copy.capacity.enabled : copy.capacity.disabled}</h2><p className="card-copy">{copy.capacity.method}: {label(snapshot.policy.method)} · {copy.capacity.window}: {formatWindow(snapshot.policy.windowSeconds)} · {copy.capacity.minimum}: {snapshot.policy.minPoints}</p></div><span className="status-badge status-badge--unknown"><span className="status-icon" aria-hidden="true">i</span>{copy.capacity.readOnly}</span></div><p className="container-provenance">{copy.capacity.observed}: {formatDate(snapshot.generatedAt)} · {snapshot.qualifiedCount ?? 0} {copy.capacity.items} · {snapshot.items.length} {copy.capacity.assessments}</p></section><section className="card-grid" aria-label={copy.capacity.cards}>{snapshot.items.length ? snapshot.items.map((item) => <ForecastCard key={item.entityId + item.kind} item={item} />) : <article className="card empty-state"><h2>{copy.capacity.emptyTitle}</h2><p className="card-copy">{snapshot.reason ? label(snapshot.reason) : copy.capacity.empty}</p><a className="button" href="/shares">{copy.capacity.openShares}</a></article>}</section></>;
}

function ForecastCard({ item }: { item: Forecast }) {
  const qualified = item.confidence === 'high' || item.confidence === 'medium';
  return <article className="card forecast-card"><div className="card-heading"><div><p className="card-kicker">{item.kind === 'share' ? copy.capacity.share : item.kind}</p><h2>{item.name || item.entityId || copy.capacity.unknown}</h2></div><span className={'status-badge status-badge--' + (qualified ? 'ready' : 'unknown')}><span className="status-icon" aria-hidden="true">{qualified ? '✓' : '?'}</span>{label(item.confidence)}</span></div><dl className="metric-list"><div><dt>{copy.capacity.method}</dt><dd>{label(item.method)}</dd></div><div><dt>{copy.capacity.window}</dt><dd>{formatWindow(item.windowSeconds)}</dd></div><div><dt>{copy.capacity.points}</dt><dd>{item.dataPoints}</dd></div><div><dt>{copy.capacity.current}</dt><dd>{formatBytes(item.currentUsedBytes)} / {item.capacityBytes > 0 ? formatBytes(item.capacityBytes) : '—'}</dd></div><div><dt>{copy.capacity.rate}</dt><dd>{qualified && item.rateBytesPerDay > 0 ? `${formatBytes(item.rateBytesPerDay)} / ${copy.capacity.day}` : '—'}</dd></div>{qualified && item.daysToCapacity !== undefined && <div><dt>{copy.capacity.projected}</dt><dd>{Math.round(item.daysToCapacity)} {copy.capacity.days} · {formatDate(item.projectedAt)}</dd></div>}</dl><p className="card-copy">{item.reason ? label(item.reason) : copy.capacity.qualified}</p></article>;
}
