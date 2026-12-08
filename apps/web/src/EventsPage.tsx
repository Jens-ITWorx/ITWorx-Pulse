import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';

import { copy } from './copy';
import { formatDateTime, hasReceivedTimestamp } from './locale';
import { queryValue, replaceListQuery } from './listQuery';
import { presentEventSummary, presentEventType, presentStatus } from './presentation';

type EventItem = { id: string; type: string; severity: string; entityId?: string; sourceId?: string; occurredAt: string; receivedAt: string; summary: string };
type EventResponse = { items?: EventItem[] };
type LoadState = 'loading' | 'ready' | 'error';

const pageSize = 20;
const severities = ['critical', 'warning', 'attention', 'info', 'unknown'] as const;

function severityTone(value: string): 'ready' | 'attention' | 'critical' | 'unknown' {
  if (value === 'critical') return 'critical';
  if (value === 'warning' || value === 'attention' || value === 'error') return 'attention';
  if (value === 'info') return 'ready';
  return 'unknown';
}

function initialPage(): number {
  const value = Number.parseInt(queryValue('page'), 10);
  return Number.isFinite(value) && value > 1 ? value - 1 : 0;
}

function searchableText(item: EventItem): string {
  return [item.summary, presentEventSummary(item.type, item.summary), item.type, presentEventType(item.type), item.entityId, item.sourceId]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('nl-BE');
}

export function EventsPage() {
  const [state, setState] = useState<LoadState>('loading');
  const [items, setItems] = useState<EventItem[]>([]);
  const [search, setSearch] = useState(() => queryValue('q'));
  const deferredSearch = useDeferredValue(search);
  const [severity, setSeverity] = useState(() => queryValue('severity', severities));
  const [type, setType] = useState(() => queryValue('type'));
  const [entity, setEntity] = useState(() => queryValue('entity'));
  const [page, setPage] = useState(initialPage);
  const [revision, setRevision] = useState(0);
  const pageStatus = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    fetch('/api/v1/events?limit=100', { signal: controller.signal })
      .then((response) => { if (!response.ok) throw new Error('events'); return response.json() as Promise<EventResponse>; })
      .then((value) => { setItems((value.items ?? []).slice(0, 100)); setState('ready'); })
      .catch((error: unknown) => { if (!(error instanceof DOMException && error.name === 'AbortError')) setState('error'); });
    return () => controller.abort();
  }, [revision]);

  const types = useMemo(() => [...new Set(items.map((item) => item.type))].sort((a, b) => presentEventType(a).localeCompare(presentEventType(b), 'nl-BE')), [items]);
  const entities = useMemo(() => [...new Set(items.map((item) => item.entityId).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b)), [items]);
  const normalizedSearch = deferredSearch.trim().toLocaleLowerCase('nl-BE');
  const shown = useMemo(() => items.filter((item) => (!severity || item.severity === severity)
    && (!type || item.type === type)
    && (!entity || item.entityId === entity)
    && (!normalizedSearch || searchableText(item).includes(normalizedSearch))), [entity, items, normalizedSearch, severity, type]);
  const criticalCount = items.filter((item) => item.severity === 'critical').length;
  const pageCount = Math.max(1, Math.ceil(shown.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageItems = shown.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const firstResult = shown.length === 0 ? 0 : currentPage * pageSize + 1;
  const lastResult = Math.min((currentPage + 1) * pageSize, shown.length);

  useEffect(() => {
    if (page !== currentPage) setPage(currentPage);
  }, [currentPage, page]);
  useEffect(() => {
    replaceListQuery({ q: search.trim(), severity, type, entity, page: currentPage > 0 ? String(currentPage + 1) : '' });
  }, [currentPage, entity, search, severity, type]);

  const resetPage = () => setPage(0);
  const movePage = (next: number) => {
    setPage(next);
    pageStatus.current?.focus();
  };
  const clearFilters = () => { setSearch(''); setSeverity(''); setType(''); setEntity(''); setPage(0); };

  return <>
    <header className="page-intro"><p className="eyebrow">{copy.events.eyebrow}</p><h1>{copy.events.title}</h1><p className="intro">{copy.events.intro}</p></header>
    <section className="event-summary" aria-label={copy.events.summary}>
      <article className="card"><p className="card-kicker">{copy.events.loaded}</p><h2>{items.length}</h2><p className="card-copy">{copy.events.loadedDetail}</p></article>
      <button className="card event-summary-action" type="button" onClick={() => { setSeverity('critical'); setPage(0); }}><span className="card-kicker">{copy.events.criticalSummary}</span><strong>{criticalCount}</strong><small>{criticalCount ? copy.events.showCritical : copy.events.noCritical}</small></button>
      <article className="card"><p className="card-kicker">{copy.events.results}</p><h2>{shown.length}</h2><p className="card-copy">{firstResult}–{lastResult} {copy.events.of} {shown.length}</p></article>
    </section>
    <section className="card event-timeline" aria-labelledby="event-timeline-title">
      <div className="card-heading"><div><p className="card-kicker">{copy.events.timeline}</p><h2 id="event-timeline-title">{copy.events.latest}</h2></div><button className="button button--secondary" type="button" onClick={() => setRevision((value) => value + 1)}>{copy.events.refresh}</button></div>
      <form className="list-filters event-filters" onSubmit={(event) => event.preventDefault()}>
        <label>{copy.events.search}<input type="search" value={search} placeholder={copy.events.searchPlaceholder} onChange={(event) => { setSearch(event.target.value); resetPage(); }} /></label>
        <label>{copy.events.severity}<select value={severity} onChange={(event) => { setSeverity(event.target.value); resetPage(); }}><option value="">{copy.events.allSeverities}</option><option value="critical">{copy.events.critical}</option><option value="warning">{copy.events.warning}</option><option value="attention">{copy.events.attention}</option><option value="info">{copy.events.info}</option><option value="unknown">{copy.events.unknown}</option></select></label>
        <label>{copy.events.type}<select value={type} onChange={(event) => { setType(event.target.value); resetPage(); }}><option value="">{copy.events.allTypes}</option>{types.map((value) => <option key={value} value={value}>{presentEventType(value)}</option>)}</select></label>
        <label>{copy.events.entity}<select value={entity} onChange={(event) => { setEntity(event.target.value); resetPage(); }}><option value="">{copy.events.allEntities}</option>{entities.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <button className="button button--secondary" type="button" onClick={clearFilters} disabled={!search && !severity && !type && !entity}>{copy.events.clearFilters}</button>
      </form>
      {state === 'loading' ? <p className="card-copy" role="status">{copy.events.loading}</p> : state === 'error' ? <div role="alert"><h3>{copy.events.errorTitle}</h3><p className="card-copy">{copy.events.errorDetail}</p></div> : shown.length === 0 ? <div className="event-empty"><p className="card-copy">{copy.events.empty}</p><button className="button button--secondary" type="button" onClick={clearFilters}>{copy.events.clearEmpty}</button></div> : <ol className="event-list" aria-label={copy.events.results}>{pageItems.map((item) => <li key={item.id}>
        <span className={'status-badge status-badge--' + severityTone(item.severity)}><span className="status-icon" aria-hidden="true">{item.severity === 'critical' ? '!' : '•'}</span>{presentStatus(item.severity)}</span>
        <div className="event-row-content"><div className="event-row-heading"><h3>{presentEventType(item.type)}</h3>{hasReceivedTimestamp(item.occurredAt) ? <time dateTime={item.occurredAt}>{formatDateTime(item.occurredAt)}</time> : <span>{formatDateTime(item.occurredAt)}</span>}</div><p>{presentEventSummary(item.type, item.summary)}</p><small>{item.entityId ? `${copy.events.entity}: ${item.entityId}` : copy.events.noEntity}</small>
          <details className="inline-technical"><summary>{copy.events.technical}</summary><dl className="technical-grid"><dt>ID</dt><dd>{item.id}</dd><dt>{copy.events.type}</dt><dd>{item.type}</dd><dt>{copy.events.source}</dt><dd>{item.sourceId || copy.events.noSource}</dd><dt>{copy.events.entity}</dt><dd>{item.entityId || copy.events.noEntity}</dd><dt>{copy.events.received}</dt><dd>{formatDateTime(item.receivedAt)}</dd></dl></details>
        </div>
      </li>)}</ol>}
      {state === 'ready' && shown.length > 0 && <nav className="list-pager" aria-label={copy.events.pagination}><button className="button button--secondary" type="button" disabled={currentPage === 0} onClick={() => movePage(currentPage - 1)}>{copy.events.previous}</button><span ref={pageStatus} role="status" tabIndex={-1}>{copy.events.page} {currentPage + 1} {copy.events.of} {pageCount} · {firstResult}–{lastResult}</span><button className="button button--secondary" type="button" disabled={currentPage + 1 >= pageCount} onClick={() => movePage(currentPage + 1)}>{copy.events.next}</button></nav>}
      <p className="card-copy event-limit-note">{items.length} {copy.events.rows}</p>
    </section>
  </>;
}
