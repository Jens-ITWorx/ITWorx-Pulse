import { useEffect, useMemo, useState } from 'react';

import { copy } from './copy';
import { plural, presentReason, presentStatus } from './presentation';

type AlertItem = { id: string; state: string; retainedState: string; ruleName: string; severity: string; entityName?: string; reason: string; revision: number; acknowledgedBy?: string; updatedAt?: string; occurrences?: Array<{ eventType: string; from: string; to: string; observedAt: string; reason: string }> };
type AlertView = 'active' | 'critical' | 'acknowledged';

const stateOrder: Record<string, number> = { firing: 0, pending: 1, acknowledged: 2, silenced: 3, suppressed: 4, resolved: 5 };
const severityOrder: Record<string, number> = { critical: 0, degraded: 1, attention: 2, warning: 3, info: 4, unknown: 5 };

function alertTone(severity: string): 'critical' | 'attention' | 'ready' | 'unknown' {
  if (severity === 'critical') return 'critical';
  if (severity === 'degraded' || severity === 'attention' || severity === 'warning') return 'attention';
  if (severity === 'info') return 'ready';
  return 'unknown';
}

function isActive(item: AlertItem): boolean { return item.state !== 'resolved'; }

export function AlertOperationsPanel() {
  const [items, setItems] = useState<AlertItem[]>([]);
  const [selected, setSelected] = useState<AlertItem | null>(null);
  const [message, setMessage] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [view, setView] = useState<AlertView>('active');
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
  const requestedAlert = new URLSearchParams(window.location.search).get('alert') ?? '';

  async function load(signal?: AbortSignal) {
    try {
      const response = await fetch('/api/v1/alerts?limit=100', { signal });
      if (!response.ok) throw new Error('alerts');
      setItems(((await response.json()) as { items?: AlertItem[] }).items ?? []);
      setState('ready');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setState('error');
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!requestedAlert || state !== 'ready') return;
    const controller = new AbortController();
    fetch('/api/v1/alerts/' + encodeURIComponent(requestedAlert) + '?occurrenceLimit=50', { signal: controller.signal }).then(async (response) => {
      if (!response.ok) return;
      const value = await response.json() as { alert?: AlertItem };
      if (value.alert) setSelected(value.alert);
    }).catch((error: unknown) => { if (!(error instanceof DOMException && error.name === 'AbortError')) setMessage(copy.alerts.operationsError); });
    return () => controller.abort();
  }, [requestedAlert, state]);

  const ordered = useMemo(() => items.slice().sort((left, right) =>
    (severityOrder[left.severity] ?? 9) - (severityOrder[right.severity] ?? 9)
      || (stateOrder[left.state] ?? 9) - (stateOrder[right.state] ?? 9)
      || (right.updatedAt ?? '').localeCompare(left.updatedAt ?? '')
      || left.ruleName.localeCompare(right.ruleName, 'nl-BE')
      || left.id.localeCompare(right.id)), [items]);
  const activeCount = items.filter(isActive).length;
  const criticalCount = items.filter((item) => isActive(item) && item.severity === 'critical').length;
  const acknowledgedCount = items.filter((item) => item.state === 'acknowledged').length;
  const normalizedQuery = query.trim().toLocaleLowerCase('nl-BE');
  const filtered = ordered.filter((item) => {
    const inView = view === 'critical' ? isActive(item) && item.severity === 'critical' : view === 'acknowledged' ? item.state === 'acknowledged' : isActive(item);
    const matches = !normalizedQuery || `${item.ruleName} ${item.entityName ?? ''} ${item.reason} ${item.state} ${item.severity}`.toLocaleLowerCase('nl-BE').includes(normalizedQuery);
    return inView && matches;
  });
  const visible = filtered.slice(0, 20);

  async function choose(item: AlertItem) {
    const response = await fetch('/api/v1/alerts/' + encodeURIComponent(item.id) + '?occurrenceLimit=50');
    if (response.ok) {
      const next = ((await response.json()) as { alert: AlertItem }).alert;
      setSelected(next);
      const params = new URLSearchParams(window.location.search);
      params.set('section', 'operations');
      params.set('alert', item.id);
      if (query.trim()) params.set('q', query.trim()); else params.delete('q');
      window.history.replaceState(window.history.state, '', window.location.pathname + '?' + params.toString());
    }
  }

  async function operate(item: AlertItem, acknowledge: boolean) {
    if (!window.confirm(acknowledge ? copy.alerts.confirmAcknowledge : copy.alerts.confirmUnacknowledge)) return;
    setMessage('');
    const response = await fetch('/api/v1/alerts/' + encodeURIComponent(item.id) + '/' + (acknowledge ? 'acknowledge' : 'unacknowledge'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': String(item.revision), 'Idempotency-Key': (globalThis.crypto?.randomUUID?.() ?? String(Date.now())) },
      body: '{}',
    });
    if (!response.ok) { setMessage(copy.alerts.operationError); return; }
    setMessage(copy.alerts.operationSaved);
    await load();
    if (selected?.id === item.id) await choose(item);
  }

  return <section className="alert-operations" aria-labelledby="alert-operations-title">
    <div className="alert-operation-summary" aria-label={copy.alerts.operationSummary}>
      <button type="button" aria-pressed={view === 'active'} onClick={() => setView('active')}><span>{copy.alerts.activeAlerts}</span><strong>{activeCount}</strong><small>{copy.alerts.activeAlertsDetail}</small></button>
      <button className="alert-summary-critical" type="button" aria-pressed={view === 'critical'} onClick={() => setView('critical')}><span>{copy.alerts.criticalAlerts}</span><strong>{criticalCount}</strong><small>{copy.alerts.criticalAlertsDetail}</small></button>
      <button type="button" aria-pressed={view === 'acknowledged'} onClick={() => setView('acknowledged')}><span>{copy.alerts.acknowledgedAlerts}</span><strong>{acknowledgedCount}</strong><small>{copy.alerts.acknowledgedAlertsDetail}</small></button>
    </div>
    <div className="card alert-operation-list">
      <div className="card-heading"><div><p className="card-kicker">{copy.alerts.operations}</p><h2 id="alert-operations-title">{copy.alerts.alertList}</h2></div><span className="status-badge status-badge--unknown">{copy.alerts.historyPreserved}</span></div>
      <p className="card-copy">{copy.alerts.operationsIntro}</p>
      <label className="alert-operation-search">Zoek in meldingen<input type="search" value={query} placeholder="Regel, entiteit, reden of status" onChange={(event) => { const value = event.target.value; setQuery(value); const params = new URLSearchParams(window.location.search); if (value.trim()) params.set('q', value.trim()); else params.delete('q'); window.history.replaceState(window.history.state, '', window.location.pathname + (params.toString() ? '?' + params.toString() : '')); }} /></label>
      {state === 'loading' ? <p className="card-copy" role="status">{copy.alerts.operationsLoading}</p> : state === 'error' ? <p className="card-copy" role="alert">{copy.alerts.operationsError}</p> : visible.length === 0 ? <p className="card-copy">{copy.alerts.noActiveAlerts}</p> : <ul className="alert-operation-list-items">{visible.map((item) => <li key={item.id}>
        <span className={'status-badge status-badge--' + alertTone(item.severity)}><span className="status-icon" aria-hidden="true">{item.severity === 'critical' ? '!' : '•'}</span>{presentStatus(item.severity)}</span>
        <button className="alert-operation-button" type="button" onClick={() => void choose(item)}><strong>{item.ruleName || copy.alerts.unnamed}</strong><small>{presentStatus(item.state)}{item.entityName ? ' · ' + item.entityName : ''}</small></button>
        <button className="button button--secondary alert-operation-action" type="button" onClick={() => void operate(item, item.state !== 'acknowledged')}>{item.state === 'acknowledged' ? copy.alerts.unacknowledge : copy.alerts.acknowledge}</button>
      </li>)}</ul>}
      {filtered.length > visible.length && <p className="card-copy">{copy.alerts.resultLimit.replace('{count}', String(visible.length)).replace('{total}', String(filtered.length))}</p>}
      {selected && <div className="alert-detail" aria-live="polite"><h3>{selected.ruleName}</h3><p>{presentStatus(selected.state)} · {presentReason(selected.reason)}</p><small>{selected.occurrences?.length ?? 0} {plural(selected.occurrences?.length ?? 0, copy.alerts.occurrence, copy.alerts.occurrences)} · {copy.alerts.revision}: {selected.revision}</small></div>}
      {message && <p className="form-message" role="status">{message}</p>}
    </div>
  </section>;
}
