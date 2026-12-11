import { useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { TimeSeriesCursor, type CursorSeries } from './TimeSeriesCursor';
import type { BufferedPoint, ChartSeries, LiveFreshness } from './liveBuffer';
import type { MetricInspector } from './metricClient';
import { copy } from './copy';
import { presentMetric, presentStatus } from './presentation';

export type MetricWidgetKind = 'stat' | 'timeseries' | 'gauge' | 'query-inspector';
export type MetricWidgetAvailability = 'idle' | 'loading' | 'success' | 'error' | 'connecting' | 'live';
export type MetricWidgetProps = {
  exploreLink?: boolean;
  chartStyle?: 'line' | 'area';
  kind: MetricWidgetKind;
  series: ChartSeries[];
  freshness: LiveFreshness;
  expectedStepSeconds: number;
  availability: MetricWidgetAvailability;
  error?: string | null;
  visualization?: Record<string, unknown>;
  metricName?: string;
  sourceObservedAt?: string;
  receivedAt?: string;
  warnings?: string[];
  inspector?: MetricInspector;
  annotations?: Array<{ id: string; label: string; timestamp: number; tone: 'warning' | 'critical' | 'info' }>;
};

type LimitedSeries = { key: string; points: BufferedPoint[] };
type NumericPoint = Omit<BufferedPoint, 'value'> & { value: number };
type Summary = { min: number; max: number; average: number; count: number };

export function seriesDisplayName(series: LimitedSeries, metricName?: string): string {
  const pointLabels = series.points.at(-1)?.labels ?? {};
  const labels = Object.entries(pointLabels)
    .filter(([key, value]) => key !== '__name__' && String(value).trim() !== '')
    .sort(([left], [right]) => left.localeCompare(right, 'nl-BE'));
  if (labels.length > 0) return labels.map(([, value]) => String(value)).join(' · ');

  if (series.key.startsWith('{')) {
    try {
      const parsed = JSON.parse(series.key) as Record<string, unknown>;
      const values = Object.entries(parsed)
        .filter(([key, value]) => key !== '__name__' && String(value).trim() !== '')
        .sort(([left], [right]) => left.localeCompare(right, 'nl-BE'))
        .map(([, value]) => String(value));
      if (values.length > 0) return values.join(' · ');
    } catch { /* A non-JSON series key is handled by the readable fallback below. */ }
  }
  if (series.key === metricName) return copy.metrics.totalSeries;
  return series.key.replaceAll('.', ' › ').replaceAll('_', ' ');
}

const freshnessLabels: Record<LiveFreshness, string> = {
  fresh: copy.metrics.fresh,
  delayed: copy.metrics.delayed,
  stale: copy.metrics.stale,
  unavailable: copy.metrics.unavailable,
};
const unitLabels: Record<string, string> = {
  percent: '%',
  percentage: '%',
  seconds: 's',
  milliseconds: 'ms',
  bytes: 'bytes',
  bytesPerSecond: 'bytes/s',
  count: '',
};

function numberSetting(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function booleanSetting(value: unknown, fallback: boolean): boolean { return typeof value === 'boolean' ? value : fallback; }
function decimalsSetting(value: unknown): number { const decimals = numberSetting(value); return decimals === undefined ? 2 : Math.min(6, Math.max(0, Math.trunc(decimals))); }
const valueFormatters = Array.from({ length: 7 }, (_, decimals) =>
  new Intl.NumberFormat('nl-BE', { maximumFractionDigits: decimals, minimumFractionDigits: decimals }));
function formatNumber(value: number, decimals: number): string { return valueFormatters[decimals].format(value); }
function unitText(value: unknown): string { const unit = typeof value === 'string' ? value : ''; return unitLabels[unit] ?? unit; }
function formatValue(value: number, visualization: Record<string, unknown>): string {
  const decimals = decimalsSetting(visualization.decimals);
  const unit = unitText(visualization.unit);
  const formatted = formatNumber(value, decimals);
  return unit ? formatted + ' ' + unit : formatted;
}
function openMetricInExplore(metricName: string): void {
  const params = new URLSearchParams(window.location.search);
  params.set('metric', metricName);
  params.delete('metrics');
  params.set('mode', 'explore');
  const query = params.toString();
  const path = '/explore' + (query ? '?' + query : '');
  window.history.pushState({ pulseFrom: window.location.pathname + window.location.search }, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function validPoints(series: readonly LimitedSeries[]): NumericPoint[] { return series.flatMap((item) => item.points).filter((point): point is NumericPoint => point.value !== null && Number.isFinite(point.value)); }
function latestPoint(series: readonly LimitedSeries[]): BufferedPoint | null {
  return validPoints(series).sort((a, b) => b.timestamp - a.timestamp || String(a.labels?.__name__ ?? '').localeCompare(String(b.labels?.__name__ ?? '')))[0] ?? null;
}
function summaryFor(points: readonly BufferedPoint[]): Summary | null {
  const values = points.map((point) => point.value).filter((value): value is number => value !== null && Number.isFinite(value));
  if (values.length === 0) return null;
  return { min: Math.min(...values), max: Math.max(...values), average: values.reduce((sum, value) => sum + value, 0) / values.length, count: values.length };
}
function seriesSummary(series: LimitedSeries): Summary | null { return summaryFor(series.points); }

/**
 * UX_SPEC section 8 asks for "readable charts with reduced series" on mobile.
 * Narrow viewports get a smaller series/point budget than the documented
 * desktop bounds; desktop keeps 20 series x 4000 points unchanged.
 */
export function reducedMetricLimits(width = typeof window === 'undefined' ? 1280 : window.innerWidth): { maxSeries: number; maxPoints: number } | null {
  if (width <= 700) return { maxSeries: 4, maxPoints: 600 };
  if (width <= 900) return { maxSeries: 8, maxPoints: 1500 };
  return null;
}

export function limitMetricSeries(series: readonly ChartSeries[], maxSeries = 20, maxPoints = 4000): LimitedSeries[] {
  const safeSeries = Math.max(1, Math.min(100, Math.trunc(maxSeries)));
  const safePoints = Math.max(1, Math.min(10000, Math.trunc(maxPoints)));
  const selected = [...series].sort((a, b) => a.key.localeCompare(b.key)).slice(0, safeSeries);
  if (selected.length === 0) return [];
  const perSeries = Math.max(1, Math.floor(safePoints / selected.length));
  let remainder = safePoints - perSeries * selected.length;
  return selected.map((item) => {
    const allowance = perSeries + (remainder > 0 ? 1 : 0);
    remainder = Math.max(0, remainder - 1);
    return { key: item.key, points: [...item.points].sort((a, b) => a.timestamp - b.timestamp).slice(-allowance) };
  });
}

function freshnessFor(props: MetricWidgetProps, point: BufferedPoint | null): LiveFreshness {
  if (props.freshness === 'stale' || props.freshness === 'unavailable') return props.freshness;
  return point?.freshness ?? props.freshness;
}
function freshnessLabel(freshness: LiveFreshness): string { return freshnessLabels[freshness]; }
function availabilityText(props: MetricWidgetProps): string {
  if (props.availability === 'loading') return copy.metrics.loading;
  if (props.availability === 'connecting') return copy.metrics.connecting;
  if (props.availability === 'error') return props.error || 'De metric is niet beschikbaar.';
  if (props.availability === 'idle') return copy.metrics.noMetric;
  return copy.metrics.noReliableData;
}
function hasDataGap(series: readonly LimitedSeries[], expectedStepSeconds: number): boolean {
  const threshold = Math.max(1, expectedStepSeconds) * 2000;
  return series.some((item) => item.points.some((point, index) => point.value === null || (index > 0 && point.timestamp - item.points[index - 1].timestamp > threshold)));
}
function MetricNotice({ children, tone = 'unknown' }: { children: ReactNode; tone?: 'unknown' | 'warning' }) { return <p className={'metric-notice metric-notice--' + tone} role="status">{children}</p>; }
function FreshnessPill({ freshness }: { freshness: LiveFreshness }) { return <span className={'metric-freshness metric-freshness--' + freshness}>{freshnessLabel(freshness)}</span>; }
function Sparkline({ points, label }: { points: BufferedPoint[]; label: string }) {
  const values = points.filter((point): point is BufferedPoint & { value: number } => point.value !== null && Number.isFinite(point.value));
  if (values.length < 2) return null;
  const min = Math.min(...values.map((point) => point.value));
  const max = Math.max(...values.map((point) => point.value));
  const spread = max - min || 1;
  const path = values.map((point, index) => `${index === 0 ? 'M' : 'L'} ${(index / (values.length - 1)) * 100} ${100 - ((point.value - min) / spread) * 100}`).join(' ');
  return <svg className="metric-sparkline" viewBox="0 0 100 100" role="img" aria-label={label} preserveAspectRatio="none"><path d={path} vectorEffect="non-scaling-stroke" /></svg>;
}

function sourceAgeText(iso?: string): string {
  if (!iso) return '';
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return copy.metrics.sourceAge + ': ' + seconds + ' ' + copy.metrics.secondsAgo;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return copy.metrics.sourceAge + ': ' + minutes + ' ' + copy.metrics.minutesAgo;
  return copy.metrics.sourceAge + ': ' + Math.floor(minutes / 60) + ' ' + copy.metrics.hoursAgo;
}
function SourceMetadata({ freshness, sourceObservedAt }: { freshness: LiveFreshness; sourceObservedAt?: string }) {
  const age = sourceAgeText(sourceObservedAt);
  return <div className="metric-value-meta"><FreshnessPill freshness={freshness} />{age && <time dateTime={sourceObservedAt}>{age}</time>}</div>;
}
function safeInspectorQuery(value: string): string {
  let safe = value;
  ['authorization', 'cookie', 'password', 'passwd', 'secret', 'token', 'api_key', 'client_secret'].forEach((key) => {
    safe = safe.replace(new RegExp(key + '[^,; ]*', 'gi'), key + '=<redacted>');
  });
  return safe;
}
function QueryInspectorWidget({ props }: { props: MetricWidgetProps }) {
  const inspector = props.inspector;
  if (!inspector) return <MetricNotice>{copy.metrics.inspectorForbidden}</MetricNotice>;
  return <section className="metric-inspector" aria-label={copy.metrics.inspectorTitle}><h4>{copy.metrics.inspectorTitle}</h4><dl><div><dt>{copy.metrics.semanticMetric}</dt><dd>{inspector.semanticMetric}</dd></div><div><dt>{copy.metrics.estimatedSamples}</dt><dd>{inspector.cost.estimatedSamples.toLocaleString('nl-BE')}</dd></div><div><dt>{copy.metrics.seriesLimit}</dt><dd>{inspector.cost.series} / {inspector.limits.maxSeries}</dd></div><div><dt>{copy.metrics.pointLimit}</dt><dd>{inspector.cost.points} / {inspector.limits.maxPoints}</dd></div></dl><p className="metric-inspector-label">{copy.metrics.generatedQuery}</p><pre className="metric-inspector-query"><code>{safeInspectorQuery(inspector.generatedQuery)}</code></pre></section>;
}
function StatWidget({ props, series }: { props: MetricWidgetProps; series: LimitedSeries[] }) {
  const point = latestPoint(series);
  const freshness = freshnessFor(props, point);
  if (!point || point.value === null || props.availability === 'error' || props.availability === 'idle') return <MetricNotice>{availabilityText(props)}</MetricNotice>;
  const visualization = props.visualization ?? {};
  const primary = series[0];
  return <div className="metric-stat" data-freshness={freshness}><div className="metric-value" title={new Date(point.timestamp).toISOString()}>{formatValue(point.value, visualization)}</div><SourceMetadata freshness={freshness} sourceObservedAt={props.sourceObservedAt} /><div className="metric-value-meta"><time dateTime={new Date(point.timestamp).toISOString()}>{new Date(point.timestamp).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })}</time></div>{booleanSetting(visualization.showSparkline, false) && primary && <Sparkline points={primary.points} label={copy.metrics.trend} />}</div>;
}

function GaugeWidget({ props, series }: { props: MetricWidgetProps; series: LimitedSeries[] }) {
  const point = latestPoint(series);
  const visualization = props.visualization ?? {};
  const freshness = freshnessFor(props, point);
  if (!point || point.value === null || props.availability === 'error' || props.availability === 'idle') return <MetricNotice>{availabilityText(props)}</MetricNotice>;
  const values = validPoints(series).map((item) => item.value);
  const configuredMin = numberSetting(visualization.min);
  const configuredMax = numberSetting(visualization.max);
  const min = configuredMin ?? Math.min(0, ...values);
  const max = configuredMax ?? Math.max(min + 1, ...values);
  const ratio = Math.min(1, Math.max(0, (point.value - min) / (max - min || 1)));
  const style = { '--gauge-ratio': `${ratio * 100}%` } as CSSProperties;
  return <div className="metric-gauge" data-freshness={freshness}><div className="metric-gauge-visual" style={style} aria-hidden="true"><meter min={min} max={max} value={Math.min(max, Math.max(min, point.value))} /></div><div className="metric-gauge-value">{formatValue(point.value, visualization)}</div><div className="metric-gauge-range"><span>{formatValue(min, visualization)}</span><span>{formatValue(max, visualization)}</span></div><SourceMetadata freshness={freshness} sourceObservedAt={props.sourceObservedAt} /><div className="metric-value-meta"><span>{configuredMin !== undefined && configuredMax !== undefined ? copy.metrics.fixedRange : copy.metrics.derivedRange}</span></div></div>;
}

function chartPaths(
  points: readonly BufferedPoint[], xPosition: (time: number) => number,
  yPosition: (value: number) => number, gapThreshold: number, fill: boolean,
): { line: string; area: string } {
  const segments: { first: string; last: string; path: string }[] = [];
  let previous: BufferedPoint | undefined;
  for (const point of points) {
    if (point.value === null || !Number.isFinite(point.value)) {
      previous = undefined;
      continue;
    }
    const x = xPosition(point.timestamp).toFixed(3);
    const y = yPosition(point.value).toFixed(3);
    if (!previous || point.timestamp - previous.timestamp > gapThreshold) {
      segments.push({ first: x, last: x, path: `M ${x} ${y}` });
    } else {
      const current = segments[segments.length - 1];
      current.path += ` L ${x} ${y}`;
      current.last = x;
    }
    previous = point;
  }
  return {
    line: segments.map(({ path }) => path).join(' '),
    area: fill ? segments.filter(({ first, last }) => first !== last)
      .map(({ first, last, path }) => `${path} L ${last} 192 L ${first} 192 Z`).join(' ') : '',
  };
}

function chartThresholds(value: unknown): Array<{ value: number; color: string; label: string }> {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const amount = numberSetting(item.value);
    if (amount === undefined || typeof item.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(item.color)) return [];
    return [{ value: amount, color: item.color, label: typeof item.label === 'string' ? item.label.slice(0, 80).trim() : '' }];
  });
}

function exportCsv(series: readonly LimitedSeries[], visualization: Record<string, unknown>, metricName?: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const timestamps = series.flatMap((item) => item.points.map((point) => point.timestamp));
  const rangeFrom = timestamps.length ? new Date(Math.min(...timestamps)).toISOString() : '';
  const rangeTo = timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : '';
  const rows = [['metric', 'series', 'timestamp', 'value', 'freshness', 'range_from', 'range_to']];
  series.forEach((item) => item.points.forEach((point) => rows.push([metricName || '', item.key, new Date(point.timestamp).toISOString(), point.value === null ? '' : String(point.value), point.freshness, rangeFrom, rangeTo])));
  const csv = rows.map((row) => row.map((cell) => '"' + cell.replaceAll('"', '""') + '"').join(',')).join('\n');
  const link = document.createElement('a');
  const objectURL = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.href = objectURL;
  link.download = (metricName || 'metric').replace(/[^a-z0-9_-]+/gi, '-') + '.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(objectURL), 0);
  void visualization;
}

const chartTime = new Intl.DateTimeFormat('nl-BE', { hour: '2-digit', minute: '2-digit' });
const chartDateTime = new Intl.DateTimeFormat('nl-BE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function TimeSeriesWidget({ props, series, onZoom }: {
  props: MetricWidgetProps; series: CursorSeries[]; onZoom: (start: number, end: number) => void;
}) {
  const chartId = useId();
  const visualization = props.visualization ?? {};
  const points = validPoints(series);
  const point = latestPoint(series);
  const freshness = freshnessFor(props, point);
  if (props.availability === 'error' || props.availability === 'idle' || points.length === 0) {
    return <MetricNotice>{availabilityText(props)}</MetricNotice>;
  }
  const minValue = numberSetting(visualization.min) ?? Math.min(...points.map((item) => item.value));
  const configuredMax = numberSetting(visualization.max);
  const maxValue = configuredMax ?? Math.max(...points.map((item) => item.value));
  const valueSpread = maxValue > minValue ? maxValue - minValue : 1;
  const timestamps = [...new Set(series.flatMap((item) => item.points.map((sample) => sample.timestamp)))].sort((a, b) => a - b);
  const minTime = timestamps[0];
  const maxTime = timestamps[timestamps.length - 1];
  const step = Math.max(1, props.expectedStepSeconds) * 1000;
  const gap = hasDataGap(series, props.expectedStepSeconds);
  const metricLabel = props.metricName ? presentMetric(props.metricName) : copy.metrics.metric;
  const format = (value: number) => formatValue(value, visualization);
  const position = (value: number) => Math.min(1, Math.max(0, 1 - (value - minValue) / valueSpread));
  const chartX = (time: number) => 28 + (time - minTime) / Math.max(1, maxTime - minTime) * 600;
  const chartY = (value: number) => 12 + position(value) * 180;
  const timeFormatter = new Date(minTime).toDateString() === new Date(maxTime).toDateString() ? chartTime : chartDateTime;
  const area = props.chartStyle === 'area' || (props.chartStyle === undefined && series.length === 1);
  const ticks = [1, .75, .5, .25, 0];
  const thresholds = chartThresholds(visualization.thresholds);
  const annotations = props.annotations?.slice(0, 40).filter((item) => item.timestamp >= minTime && item.timestamp <= maxTime) ?? [];
  const summaryText = `${series.length} ${copy.metrics.seriesCount} · ${points.length} ${copy.metrics.pointCount}`;

  return <div className="metric-timeseries">
    <div className="metric-chart-toolbar"><button className="button button--secondary metric-export" type="button" onClick={() => exportCsv(series, visualization, props.metricName)}>{copy.metrics.exportCsv}</button></div>
    <figure className="metric-chart-figure">
      <div className="metric-reading-header">
        {series.length === 1 && point?.value != null && <div className="metric-reading"><span>{copy.metrics.latest}</span><strong>{format(point.value)}</strong></div>}
        <div className="metric-toolbar-status"><FreshnessPill freshness={freshness} />{gap && <span className="metric-gap-label">{copy.metrics.dataGap}</span>}</div>
      </div>
      <div className="metric-plot">
        <div className="metric-value-axis" aria-hidden="true">{ticks.map((tick) => <span key={tick}>{format(minValue + tick * valueSpread)}</span>)}</div>
        <div className="metric-canvas">
          <svg className="metric-chart" viewBox="0 0 640 220" preserveAspectRatio="none" role="img" aria-labelledby={chartId + '-title ' + chartId + '-description'}>
            <title id={chartId + '-title'}>{copy.metrics.chartTitle} {metricLabel}</title>
            <desc id={chartId + '-description'}>{summaryText}. {copy.metrics.range} {format(minValue)} – {format(minValue + valueSpread)}.{gap ? ' ' + copy.metrics.gapDescription : ''}</desc>
            <g className="metric-chart-grid" aria-hidden="true">
              {ticks.map((tick) => <line key={tick} x1="28" x2="628" y1={192 - tick * 180} y2={192 - tick * 180} />)}
              {ticks.map((tick) => <line key={tick} x1={28 + tick * 600} x2={28 + tick * 600} y1="12" y2="192" />)}
            </g>
            {series.map((item) => {
              const paths = chartPaths(item.points, chartX, chartY, step * 2, area);
              const last = item.points.at(-1);
              return <g key={item.key} className={'metric-series-color--' + item.colorIndex}>
                {paths.area && <path className="metric-series-area" d={paths.area} aria-hidden="true" />}
                <path className="metric-chart-line" d={paths.line}><title>{item.label}</title></path>
                {last?.value != null && Number.isFinite(last.value) && <circle className="metric-series-end" cx={chartX(last.timestamp)} cy={chartY(last.value)} r="2.5" />}
              </g>;
            })}
            {thresholds.filter(({ value }) => value >= minValue && value <= minValue + valueSpread).map(({ value, color, label }, index) =>
              <line key={index} className="metric-threshold-line" x1="28" x2="628" y1={chartY(value)} y2={chartY(value)} stroke={color}>
                <title>{label ? label + ' · ' : ''}{format(value)}</title>
              </line>)}
            {annotations.map((item) => <line key={item.id} className="metric-annotation-line" data-tone={item.tone}
              x1={chartX(item.timestamp)} x2={chartX(item.timestamp)} y1="12" y2="192"><title>{item.label}</title></line>)}
          </svg>
          <TimeSeriesCursor series={series} timestamps={timestamps} start={minTime} end={maxTime}
            sampleTolerance={step / 2} valuePosition={position} formatValue={format} onZoom={onZoom} />
        </div>
        <div className="metric-time-axis">
          {(minTime === maxTime ? [minTime] : [minTime, (minTime + maxTime) / 2, maxTime]).map((time, index) =>
            <time key={time} data-middle={index === 1} dateTime={new Date(time).toISOString()}>{timeFormatter.format(time)}</time>)}
        </div>
      </div>
      <figcaption className="metric-chart-caption">{summaryText}</figcaption>
    </figure>
    {thresholds.length > 0 && <ul className="metric-thresholds" aria-label={copy.metrics.thresholds}>
      {thresholds.map(({ value, color, label }, index) => <li key={index}>
        <span aria-hidden="true" style={{ backgroundColor: color }} />{label && <strong>{label}</strong>}{format(value)}
      </li>)}
    </ul>}
  </div>;
}

function SeriesLegend({ series, hidden, toggle, props }: {
  series: CursorSeries[]; hidden: Set<string>; toggle: (key: string) => void; props: MetricWidgetProps;
}) {
  const visualization = props.visualization ?? {};
  const legend = booleanSetting(visualization.legend, true);
  if (!legend && series.length <= 1) return null;
  if (!legend) return <div className="metric-series-toggles" aria-label={copy.metrics.seriesVisibility}>
    {series.map((item) => <button type="button" key={item.key} aria-pressed={!hidden.has(item.key)} onClick={() => toggle(item.key)}>{item.label}</button>)}
  </div>;
  const columns = [copy.metrics.latest, copy.metrics.minimum, copy.metrics.average, copy.metrics.maximum];
  return <div className="metric-legend-panel">
    <div className="metric-legend-head" aria-hidden="true"><span>{copy.metrics.series}</span>{columns.map((label) => <span key={label}>{label}</span>)}</div>
    <ul className="metric-legend" aria-label={copy.metrics.legend}>
      {series.map((item) => {
        const summary = seriesSummary(item);
        const latest = item.points.at(-1)?.value;
        const values = [latest, summary?.min, summary?.average, summary?.max];
        return <li key={item.key} data-visible={!hidden.has(item.key)}>
          {series.length > 1
            ? <button type="button" aria-pressed={!hidden.has(item.key)} onClick={() => toggle(item.key)}><span className={'metric-legend-swatch metric-legend-swatch--' + item.colorIndex} aria-hidden="true" />{item.label}</button>
            : <span className="metric-legend-name"><span className={'metric-legend-swatch metric-legend-swatch--' + item.colorIndex} aria-hidden="true" />{item.label}</span>}
          {values.map((value, index) => <span className="metric-legend-value" key={columns[index]}><span className="metric-legend-value-label">{columns[index]} </span>{value == null || !Number.isFinite(value) ? '—' : formatValue(value, visualization)}</span>)}
        </li>;
      })}
    </ul>
  </div>;
}

export function metricStatus(props: MetricWidgetProps): { label: string; tone: 'unknown' | 'ready' } {
  if (props.availability === 'loading' || props.availability === 'connecting') return { label: copy.metrics.connecting, tone: 'unknown' };
  if (props.availability === 'error' || props.availability === 'idle' || props.series.length === 0) return { label: copy.dashboards.unknown, tone: 'unknown' };
  const freshness = freshnessFor(props, latestPoint(limitMetricSeries(props.series)));
  return { label: freshnessLabel(freshness), tone: freshness === 'fresh' ? 'ready' : 'unknown' };
}

export function MetricWidget(props: MetricWidgetProps) {
  const reduced = reducedMetricLimits();
  const series = useMemo(() => limitMetricSeries(props.series, reduced?.maxSeries, reduced?.maxPoints), [props.series, reduced?.maxSeries, reduced?.maxPoints]);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [zoom, setZoom] = useState<'recent' | { start: number; end: number } | null>(null);
  const rangeSeries = useMemo(() => {
    const timestamps = series.flatMap((item) => item.points.map((point) => point.timestamp));
    const minimum = timestamps.length ? Math.min(...timestamps) : 0;
    const maximum = timestamps.length ? Math.max(...timestamps) : 0;
    const start = zoom === 'recent' ? minimum + (maximum - minimum) / 2 : zoom?.start ?? minimum;
    const end = zoom === 'recent' ? maximum : zoom?.end ?? maximum;
    return series.map((item, index) => ({
      ...item, colorIndex: index % 6, label: seriesDisplayName(item, props.metricName),
      points: zoom ? item.points.filter((point) => point.timestamp >= start && point.timestamp <= end) : item.points,
    }));
  }, [series, zoom, props.metricName]);
  const visible = rangeSeries.filter((item) => !hidden.has(item.key));
  const displaySeries = visible.length ? visible : rangeSeries;
  const isChart = props.kind === 'timeseries';
  const displayKeys = new Set(displaySeries.map((item) => item.key));
  const effectiveHidden = new Set(rangeSeries.filter((item) => !displayKeys.has(item.key)).map((item) => item.key));
  const toggle = (key: string) => {
    const next = new Set(effectiveHidden);
    if (!next.delete(key) && displaySeries.length > 1) next.add(key);
    setHidden(next);
  };
  const gap = !isChart && hasDataGap(displaySeries, props.expectedStepSeconds);
  const content = props.kind === 'stat' ? <StatWidget props={props} series={displaySeries} />
    : props.kind === 'gauge' ? <GaugeWidget props={props} series={displaySeries} />
    : props.kind === 'query-inspector' ? <QueryInspectorWidget props={props} />
    : <TimeSeriesWidget props={props} series={displaySeries} onZoom={(start, end) => setZoom({ start, end })} />;

  return <div className="metric-widget" data-widget-kind={props.kind}>
    {props.warnings?.slice(0, 10).map((warning) => <p className="metric-notice metric-notice--warning" role="status" key={warning}>{copy.metrics.sourceWarning}: {warning.slice(0, 240)}</p>)}
    {(props.exploreLink !== false && props.metricName || isChart && series.length > 0) && <div className="metric-interaction-toolbar">
      <div className="metric-toolbar-actions">
        {isChart && series.length > 0 && <button className="button button--secondary" type="button" aria-pressed={zoom !== null} onClick={() => setZoom((value) => value ? null : 'recent')}>{zoom ? copy.metrics.resetZoom : copy.metrics.zoomRecent}</button>}
        {props.exploreLink !== false && props.metricName && <button className="button button--secondary" type="button" onClick={() => openMetricInExplore(props.metricName!)}>Open in Explore</button>}
      </div>
    </div>}
    {content}
    {isChart && rangeSeries.length > 0 && <SeriesLegend series={rangeSeries} hidden={effectiveHidden} toggle={toggle} props={props} />}
    {isChart && props.annotations && props.annotations.length > 0 && <ol className="metric-annotations" aria-label={copy.metrics.annotations}>
      {props.annotations.slice(0, 40).filter((item) => Number.isFinite(item.timestamp)).map((annotation) => <li key={annotation.id} data-tone={annotation.tone}><time dateTime={new Date(annotation.timestamp).toISOString()}>{new Date(annotation.timestamp).toLocaleString('nl-BE')}</time><span>{annotation.label.slice(0, 160)}</span></li>)}
    </ol>}
    {gap && <MetricNotice tone="warning">{copy.metrics.gapNotice}</MetricNotice>}
    {(props.freshness === 'stale' || props.freshness === 'unavailable') && <MetricNotice tone="warning">{copy.metrics.sourceStatus}: {freshnessLabel(props.freshness)}. {copy.metrics.notHealthy}</MetricNotice>}
  </div>;
}
export type RankedListItem = { id: string; label: string; value: string; detail?: string };
export type StatusGridItem = { id: string; label: string; status: string; reason?: string };

export function RankedListWidget({ items, onSelect }: { items: RankedListItem[]; onSelect: (id: string) => void }) {
  return <ol className="ranked-list" aria-label={copy.widgets.rankedList}>{items.slice(0, 100).map((item, index) => <li key={item.id}><button type="button" className="ranked-list-item" onClick={() => onSelect(item.id)}><span className="ranked-list-rank">{index + 1}</span><span><strong>{item.label}</strong><small>{item.detail || item.id}</small></span><span className="ranked-list-value">{item.value}</span></button></li>)}</ol>;
}

export function StatusGridWidget({ items, onSelect }: { items: StatusGridItem[]; onSelect: (id: string) => void }) {
  return <ul className="status-grid-widget" aria-label={copy.widgets.statusGrid}>{items.slice(0, 100).map((item) => <li key={item.id}><button type="button" className="status-grid-item" onClick={() => onSelect(item.id)}><span className={'status-dot status-dot--' + item.status} aria-hidden="true" /><span><strong>{item.label}</strong><small>{item.reason || presentStatus(item.status)}</small></span></button></li>)}</ul>;
}
