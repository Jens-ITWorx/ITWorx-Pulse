import { useEffect, useMemo, useState } from 'react';
import { LiveChartAdapter, historicalSamplesFromData, type ChartSeries } from './liveBuffer';
import { MetricApiError, MetricClient, rangeForSelection, type MetricFreshness, type MetricQueryResponse } from './metricClient';
import { MetricWidget } from './MetricWidgets';
import { presentMetric } from './presentation';
import { copy } from './copy';
import { operatorCustomRangeValid, operatorRangeSelection, setOperatorCustomRange, setOperatorRangePreset, useOperatorContext, type OperatorRangePreset } from './operatorContext';

type Limits = { maxRangeSeconds: number; maxSeries: number; maxPoints: number; timeoutSeconds: number };
type MetricDefinition = { semanticName: string; description: string; unit: string; valueKind: string; defaultAggregation?: string; allowedVisualizations: string[]; limits: Limits };
type ScopeOptions = { key: string; values: string[] };
type Binding = { semanticName: string; state: string; missingCapabilities?: string[]; unavailableCapabilities?: string[]; unsupportedCapabilities?: string[]; scope?: ScopeOptions };
type CatalogResponse = { version: string; metrics: MetricDefinition[]; bindings: Binding[] };
type Result = { metric: MetricDefinition; status: 'loading' | 'success' | 'error'; series: ChartSeries[]; freshness: MetricFreshness; response?: MetricQueryResponse; error?: string };
type Annotation = { id: string; label: string; timestamp: number; tone: 'warning' | 'critical' | 'info' };

const client = new MetricClient();
const modes = ['explore', 'compare', 'history'] as const;
const scopeKeys = new Set(['serverId', 'containerId', 'diskId', 'poolId', 'probeId']);

function readScope(scope?: ScopeOptions): ScopeOptions | undefined {
  if (!scope || !scopeKeys.has(scope.key) || !Array.isArray(scope.values)) return undefined;
  const values = scope.values.slice(0, 20).filter((value) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value));
  return values.length ? { key: scope.key, values } : undefined;
}

const ranges: Array<{ value: OperatorRangePreset; label: string }> = [
  { value: '15m', label: '15 min' }, { value: '1h', label: '1 uur' }, { value: '6h', label: '6 uur' },
  { value: '24h', label: '24 uur' }, { value: '7d', label: '7 dagen' }, { value: '30d', label: '30 dagen' }, { value: 'custom', label: 'Aangepast' },
];

function boundedCatalog(value: CatalogResponse): CatalogResponse {
  const metrics = Array.isArray(value.metrics) ? value.metrics.filter((metric) => typeof metric?.semanticName === 'string' && metric.semanticName.length <= 160 && typeof metric.description === 'string' && metric.description.length <= 1000 && metric.limits && Number.isFinite(metric.limits.maxRangeSeconds) && Number.isFinite(metric.limits.maxSeries) && Number.isFinite(metric.limits.maxPoints)).slice(0, 500).map((metric) => ({ ...metric, description: metric.description.slice(0, 1000), unit: String(metric.unit ?? '').slice(0, 40), allowedVisualizations: Array.isArray(metric.allowedVisualizations) ? metric.allowedVisualizations.filter((item) => typeof item === 'string').slice(0, 30) : [], limits: { maxRangeSeconds: Math.max(60, Math.min(31_536_000, Math.trunc(metric.limits.maxRangeSeconds))), maxSeries: Math.max(1, Math.min(10_000, Math.trunc(metric.limits.maxSeries))), maxPoints: Math.max(10, Math.min(1_000_000, Math.trunc(metric.limits.maxPoints))), timeoutSeconds: Math.max(1, Math.min(120, Math.trunc(metric.limits.timeoutSeconds || 5))) } })) : [];
  const bindings = Array.isArray(value.bindings) ? value.bindings.filter((binding) => typeof binding?.semanticName === 'string' && typeof binding.state === 'string').slice(0, 500).map((binding) => {
    const scope = readScope(binding.scope);
    return { ...binding, scope, state: binding.scope && !scope ? 'unavailable' : binding.state };
  }) : [];
  return { version: String(value.version ?? '').slice(0, 128), metrics, bindings };
}
function seriesFrom(response: MetricQueryResponse): ChartSeries[] {
  const samples = historicalSamplesFromData(response.data);
  const adapter = new LiveChartAdapter(4000);
  adapter.append(samples.map((sample) => ({ ...sample, freshness: response.freshness })));
  return adapter.snapshot();
}
function unitLabel(unit: string): string {
  const labels: Record<string, string> = { percent: '%', bytes: 'B', seconds: 's', celsius: '°C' };
  return labels[unit] ?? unit;
}
function rangeSeconds(from: string, to: string): number { return Math.max(0, (Date.parse(to) - Date.parse(from)) / 1000); }

function initialExploreMode(): 'explore' | 'compare' | 'history' {
  const value = new URLSearchParams(window.location.search).get('mode');
  return value === 'compare' || value === 'history' ? value : 'explore';
}
function initialExploreMetrics(): string[] {
  const params = new URLSearchParams(window.location.search);
  const values = [
    ...(params.get('metrics') ?? '').split(','),
    params.get('metric') ?? '',
  ].map((value) => value.trim()).filter(Boolean);
  return [...new Set(values)].slice(0, 4);
}

export function ExploreMetricsPage() {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [search, setSearch] = useState('');
  const [catalogExpanded, setCatalogExpanded] = useState(false);
  const [mode, setMode] = useState<'explore' | 'compare' | 'history'>(() => initialExploreMode());
  const [selected, setSelected] = useState<string[]>(() => initialExploreMetrics());
  const [sources, setSources] = useState<Record<string, string>>(() => {
    const params = new URLSearchParams(window.location.search);
    return Object.fromEntries(initialExploreMetrics().map((name) => [name, params.get('source.' + name) ?? '']));
  });
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [chartStyle, setChartStyle] = useState<'line' | 'area'>('area');
  const [results, setResults] = useState<Result[]>([]);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const operator = useOperatorContext();
  const rangeSelection = operatorRangeSelection(operator);
  const range = useMemo(() => rangeForSelection(rangeSelection), [rangeSelection, operator.refreshVersion]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set('mode', mode);
    params.delete('metric');
    params.delete('metrics');
    if (selected.length === 1) params.set('metric', selected[0]);
    else if (selected.length > 1) params.set('metrics', selected.join(','));
    for (const key of Array.from(params.keys())) if (key.startsWith('source.')) params.delete(key);
    for (const name of selected) if (sources[name]) params.set('source.' + name, sources[name]);
    const query = params.toString();
    const next = window.location.pathname + (query ? '?' + query : '');
    if (next !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, '', next);
  }, [mode, selected, sources]);

  useEffect(() => {
    const controller = new AbortController();
    setCatalogState('loading');
    setCatalog(null);
    fetch('/api/v1/metrics/catalog', { signal: controller.signal, cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return boundedCatalog(await response.json() as CatalogResponse);
    }).then((value) => { setCatalog(value); setCatalogState('ready'); }).catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setCatalogState('error');
    });
    Promise.all([
      fetch('/api/v1/incidents?limit=20', { signal: controller.signal, cache: 'no-store' }).then((response) => response.ok ? response.json() : { items: [] }),
      fetch('/api/v1/alerts?limit=20', { signal: controller.signal, cache: 'no-store' }).then((response) => response.ok ? response.json() : { items: [] }),
    ]).then(([incidentData, alertData]: Array<{ items?: Array<Record<string, unknown>> }>) => {
      const mapped = [...(incidentData.items ?? []).map((item) => ({ id: String(item.id), label: String(item.title ?? 'Incident'), timestamp: Date.parse(String(item.updatedAt ?? item.startedAt ?? '')), tone: item.severity === 'critical' ? 'critical' as const : 'warning' as const })), ...(alertData.items ?? []).map((item) => ({ id: String(item.id), label: String(item.ruleName ?? 'Melding'), timestamp: Date.parse(String(item.updatedAt ?? '')), tone: item.severity === 'critical' ? 'critical' as const : 'warning' as const }))].filter((item) => Number.isFinite(item.timestamp)).slice(0, 40);
      setAnnotations(mapped);
    }).catch(() => setAnnotations([]));
    return () => controller.abort();
  }, [catalogRevision, operator.refreshVersion]);

  const bindings = useMemo(() => new Map((catalog?.bindings ?? []).map((binding) => [binding.semanticName, binding])), [catalog]);
  const normalized = search.trim().toLocaleLowerCase('nl-BE');
  const available = catalog?.bindings.filter((item) => item.state === 'supported').length ?? 0;
  const visible = (catalog?.metrics ?? []).filter((metric) => !normalized || `${presentMetric(metric.semanticName)} ${metric.semanticName} ${metric.description} ${metric.unit}`.toLocaleLowerCase('nl-BE').includes(normalized)).sort((a, b) => Number(bindings.get(b.semanticName)?.state === 'supported') - Number(bindings.get(a.semanticName)?.state === 'supported')).slice(0, 100);
  const supportedMetrics = visible.filter((metric) => bindings.get(metric.semanticName)?.state === 'supported');
  const unavailableMetrics = visible.filter((metric) => bindings.get(metric.semanticName)?.state !== 'supported');
  const selectedMetrics = useMemo(() => selected.flatMap((name) => {
    if (bindings.get(name)?.state !== 'supported') return [];
    return catalog?.metrics.find((metric) => metric.semanticName === name) ?? [];
  }), [catalog, bindings, selected]);
  const missing = catalogState === 'ready' ? selected.filter((name) => !selectedMetrics.some((metric) => metric.semanticName === name)) : [];
  const invalidCustom = operator.range === 'custom' && !operatorCustomRangeValid(operator);
  const overBudget = selectedMetrics.find((metric) => rangeSeconds(range.from, range.to) > metric.limits.maxRangeSeconds);

  useEffect(() => {
    if (selectedMetrics.length === 0 || invalidCustom || overBudget) { setResults([]); return undefined; }
    const controller = new AbortController();
    setResults(selectedMetrics.map((metric) => ({ metric, status: 'loading', series: [], freshness: 'unavailable' })));
    selectedMetrics.forEach((metric) => {
      const options = bindings.get(metric.semanticName)?.scope;
      const target = sources[metric.semanticName] || options?.values[0];
      if (options && (!target || !options.values.includes(target))) {
        setResults((current) => current.map((item) => item.metric === metric ? { ...item, status: 'error', error: copy.explore.missingSource } : item));
        return;
      }
      const scope = options && target ? { [options.key]: target } : undefined;
      client.queryRange({ scope, metric: metric.semanticName, range, aggregation: metric.defaultAggregation || 'avg', maxSeries: Math.min(20, metric.limits.maxSeries), maxPoints: Math.min(4000, metric.limits.maxPoints) }, controller.signal).then((response) => {
        if (controller.signal.aborted) return;
        setResults((current) => current.map((item) => item.metric.semanticName === metric.semanticName ? { metric, status: 'success', series: seriesFrom(response), freshness: response.freshness, response } : item));
      }).catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
        const message = error instanceof MetricApiError ? error.actionable : copy.explore.queryError;
        setResults((current) => current.map((item) => item.metric.semanticName === metric.semanticName ? { metric, status: 'error', series: [], freshness: 'unavailable', error: message } : item));
      });
    });
    return () => controller.abort();
  }, [selectedMetrics, bindings, sources, range.from, range.to, range.stepSeconds, invalidCustom, overBudget?.semanticName]);

  const choose = (metric: MetricDefinition) => {
    if (mode !== 'compare') setCatalogExpanded(false);
    if (mode !== 'compare') { setSelected([metric.semanticName]); return; }
    setSelected((current) => current.includes(metric.semanticName) ? current.filter((name) => name !== metric.semanticName) : current.length >= 4 ? current : [...current, metric.semanticName]);
  };
  const changeMode = (next: typeof mode) => { setMode(next); if (next === 'compare') setCatalogExpanded(true); if (next !== 'compare') setSelected((current) => current.slice(0, 1)); };

  return <section className="explore-page" aria-labelledby="explore-title">
    <header className="explore-page-heading"><div><h1 id="explore-title">{copy.explore.title}</h1><p className="intro">{copy.explore.intro}</p></div>
    <div className="explore-mode-tabs" role="tablist" aria-label={copy.explore.workspaces}>
      {modes.map((item, index) => <button key={item} id={'tab-' + item} aria-controls="explore-panel" type="button" role="tab" tabIndex={mode === item ? 0 : -1} aria-selected={mode === item} onClick={() => changeMode(item)} onKeyDown={(event) => {
        const keys: Record<string, number> = { ArrowRight: (index + 1) % modes.length, ArrowLeft: (index + modes.length - 1) % modes.length, Home: 0, End: modes.length - 1 };
        const target = keys[event.key];
        if (target === undefined) return;
        event.preventDefault();
        changeMode(modes[target]);
        document.getElementById('tab-' + modes[target])?.focus();
      }}>{copy.explore[item]}</button>)}
    </div>
    </header>
    <div className="explore-layout" data-compact-catalog={selected.length > 0 && !catalogExpanded} id="explore-panel" role="tabpanel" aria-labelledby={'tab-' + mode}>
      <aside className="card explore-catalog" aria-labelledby="metric-catalog-title">
        <div className="card-heading"><h2 id="metric-catalog-title">{copy.explore.findMetric}</h2>
          {catalog && <span className="explore-count">{available}/{catalog.metrics.length} {copy.explore.available}</span>}
        </div>
        {selected.length > 0 && <button className="catalog-toggle" type="button" aria-expanded={catalogExpanded} onClick={() => setCatalogExpanded(!catalogExpanded)}>{catalogExpanded ? copy.explore.closeMetric : copy.explore.findMetric}</button>}
        <label>{copy.explore.search}<input type="search" value={search} maxLength={160} placeholder={copy.explore.searchPlaceholder} onChange={(event) => setSearch(event.target.value)} /></label>
        {catalogState === 'loading' && <p role="status">{copy.explore.loading}</p>}
        {catalogState === 'error' && <div><p role="alert">{copy.explore.catalogError}</p><button type="button" onClick={() => setCatalogRevision((n) => n + 1)}>{copy.explore.retry}</button></div>}
        {catalogState === 'ready' && (visible.length === 0 ? <p>{copy.explore.empty}</p> :
          <>
            <ul className="explore-metric-list">{supportedMetrics.map((metric) => <li key={metric.semanticName}>
              <button type="button" aria-pressed={selected.includes(metric.semanticName)} onClick={() => choose(metric)}>
                <span><strong>{presentMetric(metric.semanticName)}</strong><small>{metric.semanticName}</small></span>
                <span className="explore-unit">{unitLabel(metric.unit || metric.valueKind)}</span>
              </button>
            </li>)}</ul>
            {unavailableMetrics.length > 0 && <details className="unavailable-metrics" key={normalized} open={normalized.length > 0 || supportedMetrics.length === 0}>
              <summary>{copy.explore.unavailable} ({unavailableMetrics.length})</summary>
              <ul>{unavailableMetrics.map((metric) => {
                const binding = bindings.get(metric.semanticName);
                const reason = binding?.missingCapabilities?.length ? copy.explore.sourceMissing : binding?.unsupportedCapabilities?.length ? copy.explore.sourceUnsupported : copy.explore.sourceUnavailable;
                return <li key={metric.semanticName}><strong>{presentMetric(metric.semanticName)}</strong><small>{reason}</small></li>;
              })}</ul>
              <a href="/status">{copy.overview.openStatus}</a>
            </details>}
          </>)}
      </aside>
      <div className="explore-workspace"><section className="card explore-range" aria-labelledby="explore-range-title"><div><h2 id="explore-range-title">{mode === 'history' ? copy.explore.historyRange : copy.explore.queryRange}</h2></div><label>{copy.explore.range}<select value={operator.range} onChange={(event) => setOperatorRangePreset(event.target.value as OperatorRangePreset)}>{ranges.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>{selected.length > 0 && <fieldset className="explore-chart-style"><legend>{copy.metrics.chartStyle}</legend>
          <label><input name="explore-chart-style" type="radio" checked={chartStyle === 'line'} onChange={() => setChartStyle('line')} />{copy.metrics.chartLine}</label>
          <label><input name="explore-chart-style" type="radio" checked={chartStyle === 'area'} onChange={() => setChartStyle('area')} />{copy.metrics.chartArea}</label>
        </fieldset>}
      {operator.range === 'custom' && <div className="explore-custom-range"><label>{copy.operator.customFrom}<input type="datetime-local" value={operator.customFrom} onChange={(event) => setOperatorCustomRange(event.target.value, operator.customTo)} /></label><label>{copy.operator.customTo}<input type="datetime-local" value={operator.customTo} onChange={(event) => setOperatorCustomRange(operator.customFrom, event.target.value)} /></label></div>}</section>
      {invalidCustom && <div className="editor-banner" role="alert"><strong>{copy.explore.invalidRange}</strong><span>{copy.operator.customInvalid}</span></div>}
      {overBudget && <div className="editor-banner" role="alert"><strong>{copy.explore.budgetExceeded}</strong><span>{copy.explore.budgetDetail.replace('{metric}', overBudget.semanticName).replace('{days}', Math.floor(overBudget.limits.maxRangeSeconds / 86400).toString())}</span></div>}
      {mode === 'compare' && selected.length >= 4 && <p className="metric-notice metric-notice--warning" role="status">{copy.explore.compareLimit}</p>}
      {missing.map((name) => <section className="card" key={name}><h2>{copy.explore.unavailable}</h2><p>{name}</p><button type="button" onClick={() => setSelected((current) => current.filter((metric) => metric !== name))}>{copy.explore.closeMetric}</button></section>)}
      {selected.length === 0 ? <section className="card dashboard-message"><h2>{copy.explore.selectTitle}</h2><p>{copy.explore.selectDetail}</p></section> : <div className="explore-results">
        {results.map((result) => {
        const name = result.metric.semanticName;
        const scope = bindings.get(name)?.scope;
        return <article className="card explore-result" key={result.metric.semanticName}><div className="widget-card-heading"><div><p className="card-kicker">{result.metric.semanticName}</p><h2>{presentMetric(name)}</h2></div><button type="button" className="text-action" onClick={() => setSelected((current) => current.filter((name) => name !== result.metric.semanticName))}>{copy.explore.closeMetric}</button></div>{scope && <label className="explore-source">{copy.explore.source}<select value={sources[name] || scope.values[0]} onChange={(event) => {
          const value = event.currentTarget.value;
          setSources((current) => ({ ...current, [name]: value }));
        }}>
          {sources[name] && !scope.values.includes(sources[name]) && <option disabled value={sources[name]}>{sources[name]} · {copy.explore.unavailable}</option>}
          {scope.values.map((value) => <option key={value}>{value}</option>)}
        </select></label>}<MetricWidget exploreLink={false} kind="timeseries" chartStyle={chartStyle} series={result.series} freshness={result.freshness} expectedStepSeconds={range.stepSeconds} availability={result.status} error={result.error} visualization={{ unit: result.metric.unit, legend: true }} metricName={result.metric.semanticName} sourceObservedAt={result.response?.sourceObservedAt} receivedAt={result.response?.receivedAt} warnings={result.response?.warnings} inspector={result.response?.inspector} annotations={annotations} /></article>; })}</div>}</div>
    </div>
  </section>;
}
