import { useEffect, useMemo, useRef, useState } from 'react';
import { copy } from './copy';
import { formatDateTime } from './locale';
import { SignInButton } from './SignIn';
import {
  operatorCustomRangeValid,
  refreshOperatorData,
  setOperatorCustomRange,
  setOperatorPaused,
  setOperatorRangePreset,
  useOperatorContext,
  type OperatorRangePreset,
} from './operatorContext';
import { readSessionCapabilities } from './sessionClient';
import { aggregateStatus, refreshSystemStatus, useSystemStatus } from './systemStatus';
import { WORKSPACE_EVENT, readWorkspaceState, type WorkspaceItem } from './operatorWorkspace';

type NavigationEntry = { path: string; label: string };
type HostSnapshot = { identity?: { name?: string } };
type AlertSummary = { state?: string };
type IncidentSummary = { id?: string; title?: string; summary?: string; severity?: string; status?: string };
type AlertSearchItem = { id: string; ruleName?: string; entityName?: string; reason?: string; state?: string; severity?: string };
type OperationalSearchItem = { id: string; label: string; detail: string; kind: 'incident' | 'alert'; path: string };
type EntitySearchItem = { id: string; name?: string; displayName?: string; canonicalName?: string; entityType?: string; status?: string };
type ShellData = { hostName?: string; subject?: string; role?: string; environment?: string; alerts: number; incidents: number; loading: boolean; unavailable: boolean; updatedAt?: string };

const rangeOptions: Array<{ value: OperatorRangePreset; label: string }> = [
  { value: 'live', label: copy.operator.rangeLive },
  { value: '15m', label: copy.operator.range15m },
  { value: '1h', label: copy.operator.range1h },
  { value: '6h', label: copy.operator.range6h },
  { value: '24h', label: copy.operator.range24h },
  { value: '7d', label: copy.operator.range7d },
  { value: '30d', label: copy.operator.range30d },
  { value: 'custom', label: copy.operator.rangeCustom },
];

function boundedCount(value: number): string { return value >= 100 ? copy.operator.countCapped : String(value); }

function entityRoute(item: EntitySearchItem): string {
  const kind = (item.entityType ?? '').toLocaleLowerCase('en-US');
  const id = encodeURIComponent(item.id);
  if (kind.includes('container')) return '/containers/' + id;
  if (kind.includes('application') || kind === 'app') return '/applications/' + id;
  if (kind.includes('service')) return '/services/' + id;
  if (kind.includes('disk')) return '/disks/' + id;
  if (kind.includes('pool')) return '/pools/' + id;
  if (kind.includes('share')) return '/shares/' + id;
  return '/inventory/' + id;
}

function entityLabel(item: EntitySearchItem): string {
  return item.displayName?.trim() || item.name?.trim() || item.canonicalName?.trim() || item.id;
}

function useWorkspaceItems(): { favorites: WorkspaceItem[]; views: WorkspaceItem[]; recent: WorkspaceItem[] } {
  const [state, setState] = useState(() => readWorkspaceState());
  useEffect(() => {
    const refresh = () => setState(readWorkspaceState());
    window.addEventListener(WORKSPACE_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => { window.removeEventListener(WORKSPACE_EVENT, refresh); window.removeEventListener('storage', refresh); };
  }, []);
  return state;
}

function useShellData(refreshVersion: number): ShellData {
  const [data, setData] = useState<ShellData>({ alerts: 0, incidents: 0, loading: true, unavailable: false });
  useEffect(() => {
    const controller = new AbortController();
    setData((current) => ({ ...current, loading: true }));
    const read = async <T,>(url: string): Promise<T> => {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      return response.json() as Promise<T>;
    };
    Promise.all([
      read<HostSnapshot>('/api/v1/host'),
      read<{ items?: AlertSummary[] }>('/api/v1/alerts?limit=100'),
      read<{ items?: IncidentSummary[] }>('/api/v1/incidents?limit=100&status=open'),
      readSessionCapabilities(controller.signal),
    ]).then(([host, alerts, incidents, session]) => {
      const activeAlerts = (alerts.items ?? []).filter((item) => !['resolved', 'silenced', 'suppressed'].includes((item.state ?? '').toLowerCase())).length;
      setData({ hostName: host.identity?.name?.trim() || undefined, subject: session.subject || undefined, role: session.role || undefined, environment: session.environment || undefined, alerts: activeAlerts, incidents: (incidents.items ?? []).length, loading: false, unavailable: false, updatedAt: new Date().toISOString() });
    }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setData((current) => ({ ...current, loading: false, unavailable: true }));
    });
    return () => controller.abort();
  }, [refreshVersion]);
  return data;
}

function useEntitySearch(query: string): { loading: boolean; items: EntitySearchItem[] } {
  const [state, setState] = useState<{ loading: boolean; items: EntitySearchItem[] }>({ loading: false, items: [] });
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) { setState({ loading: false, items: [] }); return undefined; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setState((current) => ({ ...current, loading: true }));
      const params = new URLSearchParams({ q: term, limit: '8', order: 'asc' });
      fetch('/api/v1/entities?' + params, { signal: controller.signal, cache: 'no-store' }).then(async (response) => {
        if (!response.ok) throw new Error('search');
        return response.json() as Promise<{ items?: EntitySearchItem[] }>;
      }).then((value) => setState({ loading: false, items: (value.items ?? []).slice(0, 8) })).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({ loading: false, items: [] });
      });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);
  return state;
}

function useOperationalSearch(query: string): { loading: boolean; items: OperationalSearchItem[] } {
  const [state, setState] = useState<{ loading: boolean; items: OperationalSearchItem[] }>({ loading: false, items: [] });
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) { setState({ loading: false, items: [] }); return undefined; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setState({ loading: true, items: [] });
      Promise.all([
        fetch('/api/v1/incidents?limit=100', { signal: controller.signal, cache: 'no-store' }).then((response) => response.ok ? response.json() as Promise<{ items?: IncidentSummary[] }> : { items: [] }),
        fetch('/api/v1/alerts?limit=100', { signal: controller.signal, cache: 'no-store' }).then((response) => response.ok ? response.json() as Promise<{ items?: AlertSearchItem[] }> : { items: [] }),
      ]).then(([incidents, alerts]) => {
        const normalized = term.toLocaleLowerCase('nl-BE');
        const incidentResults = (incidents.items ?? []).filter((item) => `${item.title ?? ''} ${item.summary ?? ''} ${item.severity ?? ''} ${item.status ?? ''}`.toLocaleLowerCase('nl-BE').includes(normalized)).slice(0, 4).map((item): OperationalSearchItem => ({ id: 'incident:' + item.id, label: item.title || item.id || 'Incident', detail: `${item.severity ?? 'unknown'} · ${item.status ?? 'open'}`, kind: 'incident', path: '/incidents/' + encodeURIComponent(item.id ?? '') }));
        const alertResults = (alerts.items ?? []).filter((item) => `${item.ruleName ?? ''} ${item.entityName ?? ''} ${item.reason ?? ''} ${item.state ?? ''} ${item.severity ?? ''}`.toLocaleLowerCase('nl-BE').includes(normalized)).slice(0, 4).map((item): OperationalSearchItem => ({ id: 'alert:' + item.id, label: item.ruleName || item.entityName || item.id, detail: `${item.state ?? 'unknown'}${item.entityName ? ' · ' + item.entityName : ''}`, kind: 'alert', path: '/alerts?section=operations&alert=' + encodeURIComponent(item.id) + '&q=' + encodeURIComponent(term) }));
        setState({ loading: false, items: [...incidentResults, ...alertResults] });
      }).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({ loading: false, items: [] });
      });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);
  return state;
}

export function OperatorCommandBar({ routeLabel, navigation, onNavigate }: { routeLabel: string; navigation: readonly NavigationEntry[]; onNavigate: (path: string) => void }) {
  const operator = useOperatorContext();
  const snapshot = useSystemStatus();
  const aggregate = aggregateStatus(snapshot);
  const shell = useShellData(operator.refreshVersion);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const search = useEntitySearch(query);
  const operationalSearch = useOperationalSearch(query);
  const workspace = useWorkspaceItems();
  const currentParams = new URLSearchParams(window.location.search);
  const activeFilters = [...currentParams.keys()].filter((key) => !['range', 'from', 'to', 'interval', 'refresh'].includes(key)).length;
  const sourceTotal = snapshot.status?.sourceLag.length ?? 0;
  const healthySources = snapshot.status?.sourceLag.filter((source) => source.state === 'healthy').length ?? 0;
  const transportConnected = snapshot.state === 'ready' && !aggregate.stale;
  const transportReachable = snapshot.state === 'unauthorized' || snapshot.state === 'forbidden';
  const transportLabel = aggregate.stale ? copy.operator.stale : transportConnected ? copy.operator.connected : transportReachable ? copy.operator.reachable : snapshot.state === 'loading' ? copy.operator.connecting : copy.operator.unavailable;
  const sessionLabel = snapshot.state === 'ready' || snapshot.state === 'forbidden' ? copy.operator.sessionActive : snapshot.state === 'unauthorized' ? copy.operator.sessionRequired : copy.operator.sessionUnknown;
  const serverName = shell.hostName || copy.operator.serverUnknown;
  const staticResults = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('nl-BE');
    if (!term) return [];
    return navigation.filter((item) => item.label.toLocaleLowerCase('nl-BE').includes(term)).slice(0, 6);
  }, [navigation, query]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchInput.current?.focus(), 0);
      }
      if (event.key === 'Escape') { setSearchOpen(false); setCustomOpen(false); }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const selectRange = (value: OperatorRangePreset) => {
    if (value === 'custom') {
      const now = new Date();
      const to = operator.customTo || new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      const fromDate = new Date(now.getTime() - 60 * 60 * 1000);
      const from = operator.customFrom || new Date(fromDate.getTime() - fromDate.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      setOperatorCustomRange(from, to);
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    setOperatorRangePreset(value);
  };
  const refreshAll = () => { refreshOperatorData(); refreshSystemStatus(); };
  const openResult = (path: string) => { setSearchOpen(false); setQuery(''); onNavigate(path); };
  const release = snapshot.status?.release?.version || snapshot.status?.version;

  return <header className="operator-command-bar" aria-label={copy.operator.commandBar}>
    <div className="operator-identity"><span className="operator-server-mark" aria-hidden="true">P</span><span className="operator-server-copy"><small>{copy.operator.server}{shell.environment ? ` · ${shell.environment}` : ''}</small><strong>{serverName}</strong></span><span className="operator-divider" aria-hidden="true" /><span className="operator-route"><small>{copy.operator.currentPage}</small><strong>{routeLabel}</strong></span></div>
    <div className="operator-truth" aria-label={copy.operator.operationalTruth}><span className={'operator-truth-item ' + (transportConnected ? 'operator-truth-item--ready' : '')}><span aria-hidden="true">●</span><span><small>{copy.operator.transport}</small><strong>{transportLabel}</strong></span></span><span className="operator-truth-item"><span aria-hidden="true">◉</span><span><small>{copy.operator.sources}</small><strong>{snapshot.state === 'ready' && sourceTotal > 0 ? `${healthySources}/${sourceTotal} ${copy.operator.sourcesCurrent}` : copy.operator.sourcesUnknown}</strong></span></span></div>
    <div className="operator-controls">
      <label className="operator-range"><span>{copy.operator.range}</span><select value={operator.range} onChange={(event) => selectRange(event.target.value as OperatorRangePreset)}>{rangeOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      {operator.range === 'custom' && customOpen && <div className="operator-custom-range" role="group" aria-label={copy.operator.rangeCustom}><label><span>{copy.operator.customFrom}</span><input type="datetime-local" value={operator.customFrom} onChange={(event) => setOperatorCustomRange(event.target.value, operator.customTo)} /></label><label><span>{copy.operator.customTo}</span><input type="datetime-local" value={operator.customTo} onChange={(event) => setOperatorCustomRange(operator.customFrom, event.target.value)} /></label>{!operatorCustomRangeValid(operator) && <p role="alert">{copy.operator.customInvalid}</p>}<button type="button" className="operator-icon-button" onClick={() => setCustomOpen(false)} aria-label={copy.operator.close}>×</button></div>}
      <button type="button" className={'operator-icon-button' + (operator.paused ? ' operator-icon-button--active' : '')} onClick={() => setOperatorPaused(!operator.paused)} disabled={operator.range !== 'live'} aria-label={operator.paused ? copy.operator.resume : copy.operator.pause} title={operator.paused ? copy.operator.resume : copy.operator.pause}><span aria-hidden="true">{operator.paused ? '▶' : 'Ⅱ'}</span></button>
      <button type="button" className="operator-icon-button" onClick={refreshAll} aria-label={copy.operator.refresh} title={copy.operator.refresh}>↻</button>
      <button type="button" className="operator-search-trigger" onClick={() => { setSearchOpen(true); window.setTimeout(() => searchInput.current?.focus(), 0); }} aria-label={copy.operator.search}><span aria-hidden="true">⌕</span><span>{copy.operator.search}</span><kbd>{copy.operator.searchHint}</kbd></button>
      <button type="button" className="operator-counter" onClick={() => onNavigate('/alerts')} aria-label={`${copy.operator.alerts}: ${shell.unavailable ? copy.systemStatus.unknown : shell.alerts}`}><small>{copy.operator.alerts}</small><strong>{shell.unavailable ? '—' : boundedCount(shell.alerts)}</strong></button>
      <button type="button" className="operator-counter" onClick={() => onNavigate('/incidents')} aria-label={`${copy.operator.incidents}: ${shell.unavailable ? copy.systemStatus.unknown : shell.incidents}`}><small>{copy.operator.incidents}</small><strong>{shell.unavailable ? '—' : boundedCount(shell.incidents)}</strong></button>
      <span className="operator-filter-state" title={activeFilters ? `${activeFilters} ${copy.operator.filters.toLocaleLowerCase('nl-BE')}` : copy.operator.noFilters}><small>{copy.operator.filters}</small><strong>{activeFilters || '—'}</strong></span>
      <details className="operator-session"><summary><span aria-hidden="true">◎</span><span className="sr-only">{copy.operator.session}</span></summary><div className="operator-session-popover"><strong>{sessionLabel}</strong>{shell.subject && <small>{copy.operator.user}: {shell.subject}</small>}{shell.role && <small>{copy.operator.role}: {shell.role}</small>}{shell.environment && <small>{copy.operator.environment}: {shell.environment}</small>}{release && <small>{copy.operator.release} {release}</small>}{shell.updatedAt && <small>{copy.overview.generated}: {formatDateTime(shell.updatedAt)}</small>}<button type="button" onClick={() => onNavigate('/settings')}>{copy.operator.openSettings}</button>{snapshot.state === 'unauthorized' && <SignInButton />}</div></details>
      <span className="sr-only" aria-live="polite">{aggregate.label}</span>
    </div>
    {searchOpen && <div className="operator-search-panel" role="dialog" aria-modal="false" aria-label={copy.operator.search}>
      <div className="operator-search-input"><span aria-hidden="true">⌕</span><input ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={copy.operator.searchPlaceholder} aria-label={copy.operator.search} /><button type="button" onClick={() => { setSearchOpen(false); setQuery(''); }} aria-label={copy.operator.close}>×</button></div>
      <div className="operator-search-results" role="listbox" aria-label={copy.operator.searchResults}>
        {!query.trim() && workspace.favorites.length > 0 && <><p className="operator-search-section-title">Favorieten</p>{workspace.favorites.map((item) => <button className="operator-workspace-row" type="button" role="option" aria-selected="false" key={item.id} onClick={() => openResult(item.path)}><span><small className="operator-workspace-kind">Favoriet</small><strong>{item.label}</strong></span><span aria-hidden="true">→</span></button>)}</>}
        {!query.trim() && workspace.views.length > 0 && <><p className="operator-search-section-title">Opgeslagen views</p>{workspace.views.map((item) => <button className="operator-workspace-row" type="button" role="option" aria-selected="false" key={item.id} onClick={() => openResult(item.path)}><span><small className="operator-workspace-kind">View</small><strong>{item.label}</strong></span><span aria-hidden="true">→</span></button>)}</>}
        {!query.trim() && workspace.recent.length > 0 && <><p className="operator-search-section-title">Recent</p>{workspace.recent.slice(0, 8).map((item) => <button className="operator-workspace-row" type="button" role="option" aria-selected="false" key={item.id} onClick={() => openResult(item.path)}><span><small className="operator-workspace-kind">Recent</small><strong>{item.label}</strong></span><span aria-hidden="true">→</span></button>)}</>}
        {staticResults.map((item) => <button type="button" role="option" aria-selected="false" key={'route-' + item.path} onClick={() => openResult(item.path)}><span><small>{copy.operator.navigationResult}</small><strong>{item.label}</strong></span><span aria-hidden="true">→</span></button>)}
        {search.items.map((item) => <button type="button" role="option" aria-selected="false" key={'entity-' + item.id} onClick={() => openResult(entityRoute(item))}><span><small>{copy.operator.entityResult}{item.entityType ? ` · ${item.entityType}` : ''}</small><strong>{entityLabel(item)}</strong></span><span aria-hidden="true">→</span></button>)}
        {operationalSearch.items.map((item) => <button type="button" role="option" aria-selected="false" key={item.id} onClick={() => openResult(item.path)}><span><small>{item.kind === 'incident' ? 'Incident' : 'Melding'} · {item.detail}</small><strong>{item.label}</strong></span><span aria-hidden="true">→</span></button>)}
        {(search.loading || operationalSearch.loading) && <p role="status">{copy.operator.searchLoading}</p>}
        {!search.loading && !operationalSearch.loading && query.trim().length >= 2 && staticResults.length === 0 && search.items.length === 0 && operationalSearch.items.length === 0 && <p>{copy.operator.noSearchResults}</p>}
        {!query.trim() && workspace.favorites.length === 0 && workspace.views.length === 0 && workspace.recent.length === 0 && <p>Open een pagina om recente context op te bouwen, of bewaar een favoriete view vanuit de contextbalk.</p>}
      </div>
    </div>}
  </header>;
}
