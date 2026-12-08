import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';

import { copy } from './copy';
import { formatDateTime } from './locale';
import { queryValue, replaceListQuery } from './listQuery';
import { presentEntityType, presentInventoryField, presentRelationType, presentStatus } from './presentation';

type Entity = {
  id: string; entityType: string; canonicalName: string; displayName: string; status: string;
  firstSeenAt?: string; lastSeenAt?: string; factCount: number; overrideCount: number;
  relationCount: number; sourceCount: number; staleFactCount: number;
};
type Fact = { fieldName: string; sourceId: string; sourceName: string; value: unknown; observedAt: string; confidence: number; validUntil?: string; stale: boolean };
type Override = { fieldName: string; value: unknown; updatedAt: string };
type Effective = { fieldName: string; value: unknown; origin: 'override' | 'discovered'; sourceName?: string; observedAt?: string; confidence?: number; stale: boolean; overriddenAt?: string };
type Alias = { sourceName: string; externalType: string; externalId: string };
type Relation = { id: string; direction: 'incoming' | 'outgoing'; relationType: string; peerId: string; peerType: string; peerName: string; peerStatus: string; peerTombstonedAt?: string; sourceName: string; confidence: number; confirmed: boolean; tombstonedAt?: string };
type Detail = { entity: Entity; aliases: Alias[]; facts: Fact[]; overrides: Override[]; effectiveValues: Effective[]; relations: Relation[] };
type Page = { items: Entity[]; nextCursor: string; hasMore: boolean };
type LoadState = 'loading' | 'ready' | 'error';

function valueText(value: unknown): string {
  if (value == null) return copy.inventory.missingValue;
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? copy.inventory.yes : copy.inventory.no;
  if (typeof value === 'number') return value.toLocaleString('nl-BE');
  return JSON.stringify(value);
}

function effectiveValueText(fieldName: string, value: unknown): string {
  return /(?:status|state|health)$/i.test(fieldName) && typeof value === 'string' ? presentStatus(value) : valueText(value);
}

function statusTone(status: string, stale = false): string {
  if (stale || !status || status.toLowerCase() === 'unknown') return 'unknown';
  if (['healthy', 'operational', 'running', 'up', 'online', 'ready', 'gereed'].includes(status.toLowerCase())) return 'ready';
  return 'attention';
}

function Badge({ label, stale = false }: { label: string; stale?: boolean }) {
  const tone = statusTone(label, stale);
  const rawStatus = /^(healthy|operational|running|up|online|ready|degraded|attention|critical|down|offline|missing|faulted|unknown)$/i.test(label);
  return <span className={'status-badge status-badge--' + tone}><span className="status-icon" aria-hidden="true">{tone === 'ready' ? '✓' : tone === 'attention' ? '!' : '?'}</span>{stale ? copy.inventory.stale : rawStatus ? presentStatus(label) : label || copy.inventory.unknown}</span>;
}

function ErrorState({ retry }: { retry: () => void }) {
  return <div role="alert"><p className="card-copy">{copy.inventory.error}</p><button className="button button--secondary" type="button" onClick={retry}>{copy.inventory.retry}</button></div>;
}

export function InventoryPage({ id }: { id?: string }) {
  return id ? <InventoryDetail id={id} /> : <InventoryList />;
}

function InventoryList() {
  const [state, setState] = useState<LoadState>('loading');
  const [items, setItems] = useState<Entity[]>([]);
  const [cursor, setCursor] = useState(() => queryValue('after'));
  const [nextCursor, setNextCursor] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const pageStatus = useRef<HTMLSpanElement>(null);
  const [hasMore, setHasMore] = useState(false);
  const [query, setQuery] = useState(() => queryValue('q'));
  const deferredQuery = useDeferredValue(query);
  const [type, setType] = useState(() => queryValue('type'));
  const [status, setStatus] = useState(() => queryValue('status'));
  const [order, setOrder] = useState(() => queryValue('order', ['asc', 'desc'], 'asc'));
  const [revision, setRevision] = useState(0);
  const request = useMemo(() => {
    const params = new URLSearchParams({ limit: '25', order });
    if (deferredQuery.trim()) params.set('q', deferredQuery.trim());
    if (type) params.set('type', type);
    if (status) params.set('status', status);
    if (cursor) params.set('after', cursor);
    return params;
  }, [deferredQuery, type, status, order, cursor]);

  useEffect(() => {
    const controller = new AbortController();
    setState((current) => current === 'ready' ? 'ready' : 'loading');
    replaceListQuery({ q: deferredQuery.trim(), type, status, order: order === 'asc' ? '' : order, after: cursor });
    fetch('/api/v1/entities?' + request, { signal: controller.signal })
      .then((response) => { if (!response.ok) throw new Error('inventory'); return response.json() as Promise<Page>; })
      .then((page) => { setItems(page.items ?? []); setNextCursor(page.nextCursor ?? ''); setHasMore(Boolean(page.hasMore)); setState('ready'); if (cursor) requestAnimationFrame(() => pageStatus.current?.focus()); })
      .catch((error: unknown) => { if (!(error instanceof DOMException && error.name === 'AbortError')) setState('error'); });
    return () => controller.abort();
  }, [request, deferredQuery, type, status, order, cursor, revision]);

  const resetPage = () => { setCursor(''); setHistory([]); };
  const previous = () => { const prior = [...history]; setCursor(prior.pop() ?? ''); setHistory(prior); };
  const next = () => { if (!nextCursor) return; setHistory((values) => [...values, cursor]); setCursor(nextCursor); };

  const sourceTotal = items.filter((item) => item.sourceCount > 0).length;
  return <>
    <header className="page-intro"><p className="eyebrow">{copy.inventory.eyebrow}</p><h1>{copy.inventory.title}</h1><p className="intro">{copy.inventory.intro}</p></header>
    <section className="inventory-summary" aria-label={copy.inventory.summary}>
      <article className="card"><p className="card-kicker">{copy.inventory.entities}</p><h2>{state === 'ready' ? items.length + (hasMore ? '+' : '') : '—'}</h2><p className="card-copy">{copy.inventory.visibleEntities}</p></article>
      <article className="card"><p className="card-kicker">{copy.inventory.provenance}</p><h2>{state === 'ready' ? sourceTotal : '—'}</h2><p className="card-copy">{copy.inventory.sourceCoverage}</p></article>
      <article className="card"><p className="card-kicker">{copy.inventory.manualCorrections}</p><h2>{state === 'ready' ? items.reduce((sum, item) => sum + item.overrideCount, 0) : '—'}</h2><p className="card-copy">{copy.inventory.overrideProtection}</p></article>
    </section>
    <section className="inventory-panel card" aria-labelledby="inventory-list-title">
      <div className="card-heading"><div><p className="card-kicker">{copy.inventory.entities}</p><h2 id="inventory-list-title">{copy.inventory.searchTitle}</h2></div>{state === 'ready' && <Badge label={copy.inventory.ready} />}</div>
      <form className="inventory-filters" onSubmit={(event) => event.preventDefault()}>
        <label>{copy.inventory.search}<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); resetPage(); }} placeholder={copy.inventory.searchPlaceholder} /></label>
        <label>{copy.inventory.type}<input value={type} onChange={(event) => { setType(event.target.value); resetPage(); }} placeholder={copy.inventory.allTypes} /></label>
        <label>{copy.inventory.status}<input value={status} onChange={(event) => { setStatus(event.target.value); resetPage(); }} placeholder={copy.inventory.allStatuses} /></label>
        <label>{copy.inventory.sort}<select value={order} onChange={(event) => { setOrder(event.target.value); resetPage(); }}><option value="asc">A–Z</option><option value="desc">Z–A</option></select></label>
      </form>
      {state === 'error' ? <ErrorState retry={() => setRevision((value) => value + 1)} /> : state === 'loading' ? <p className="card-copy" role="status">{copy.inventory.loading}</p> : items.length === 0 ? <p className="card-copy">{copy.inventory.empty}</p> : <ul className="inventory-list inventory-entity-list">{items.map((entity) => <li key={entity.id}><a className="entity-link" href={'/inventory/' + encodeURIComponent(entity.id)}><strong>{entity.displayName}</strong><small>{presentEntityType(entity.entityType)} · {entity.canonicalName}</small><span className="inventory-row-meta">{entity.sourceCount} {copy.inventory.sourcesShort} · {entity.factCount} {copy.inventory.factsShort} · {entity.relationCount} {copy.inventory.relationsShort}{entity.overrideCount > 0 ? ' · ' + entity.overrideCount + ' ' + copy.inventory.overridesShort : ''}</span></a><Badge label={entity.status} stale={entity.staleFactCount > 0 && entity.staleFactCount === entity.factCount} /></li>)}</ul>}
      {state === 'ready' && <nav className="list-pager" aria-label={copy.inventory.page}><button className="button button--secondary" type="button" disabled={!cursor} onClick={previous}>{copy.inventory.previous}</button><span ref={pageStatus} role="status" tabIndex={-1}>{copy.inventory.page} {history.length + 1}</span><button className="button button--secondary" type="button" disabled={!hasMore} onClick={next}>{copy.inventory.next}</button></nav>}
    </section>
  </>;
}

function InventoryDetail({ id }: { id: string }) {
  const [state, setState] = useState<LoadState>('loading');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setState('loading');
    fetch('/api/v1/entities/' + encodeURIComponent(id), { signal: controller.signal })
      .then((response) => { if (!response.ok) throw new Error('inventory'); return response.json() as Promise<Detail>; })
      .then((value) => { setDetail(value); setState('ready'); })
      .catch((error: unknown) => { if (!(error instanceof DOMException && error.name === 'AbortError')) setState('error'); });
    return () => controller.abort();
  }, [id, revision]);
  if (state === 'loading') return <section className="state-page" role="status"><span className="loader" aria-hidden="true" /><h1>{copy.inventory.loadingDetail}</h1></section>;
  if (state === 'error' || !detail) return <section className="state-page"><h1>{copy.inventory.detailUnavailable}</h1><ErrorState retry={() => setRevision((value) => value + 1)} /></section>;
  const entity = detail.entity;
  return <>
    <a className="back-link inventory-back" href="/inventory">← {copy.inventory.back}</a>
    <header className="inventory-detail-header"><div><p className="eyebrow">{presentEntityType(entity.entityType)}</p><h1>{entity.displayName}</h1><p className="intro">{entity.canonicalName}</p></div><Badge label={entity.status} /></header>
    <section className="inventory-summary" aria-label={copy.inventory.summary}><article className="card"><p className="card-kicker">{copy.inventory.sources}</p><h2>{entity.sourceCount}</h2><p className="card-copy">{copy.inventory.firstSeen}: {entity.firstSeenAt ? formatDateTime(entity.firstSeenAt) : copy.inventory.unknown}</p></article><article className="card"><p className="card-kicker">{copy.inventory.facts}</p><h2>{entity.factCount}</h2><p className="card-copy">{entity.staleFactCount} {copy.inventory.staleFacts}</p></article><article className="card"><p className="card-kicker">{copy.inventory.relations}</p><h2>{entity.relationCount}</h2><p className="card-copy">{detail.aliases.length} {copy.inventory.aliases.toLowerCase()}</p></article></section>
    <section className="card inventory-effective" aria-labelledby="effective-title"><div className="card-heading"><div><p className="card-kicker">{copy.inventory.effective}</p><h2 id="effective-title">{copy.inventory.effectiveTitle}</h2></div></div>{detail.effectiveValues.length === 0 ? <p className="card-copy">{copy.inventory.noEffective}</p> : <dl className="inventory-value-grid">{detail.effectiveValues.map((item) => <div key={item.fieldName}><dt>{presentInventoryField(item.fieldName)}</dt><dd><strong>{effectiveValueText(item.fieldName, item.value)}</strong><span className={'provenance-chip provenance-chip--' + item.origin}>{item.origin === 'override' ? copy.inventory.manualOverride : item.sourceName || copy.inventory.discovered}</span>{item.stale && <span className="provenance-chip provenance-chip--stale">{copy.inventory.stale}</span>}<small>{item.origin === 'override' ? copy.inventory.overrideWins : `${copy.inventory.observed} ${item.observedAt ? formatDateTime(item.observedAt) : copy.inventory.unknown} · ${Math.round((item.confidence ?? 0) * 100)}%`}</small></dd></div>)}</dl>}</section>
    <div className="inventory-detail-grid">
      <section className="card" aria-labelledby="relations-title"><p className="card-kicker">{copy.inventory.topology}</p><h2 id="relations-title">{copy.inventory.relations}</h2>{detail.relations.length === 0 ? <p className="card-copy">{copy.inventory.noRelations}</p> : <ul className="inventory-list">{detail.relations.map((relation) => <li key={relation.id}><a className="entity-link" href={'/inventory/' + encodeURIComponent(relation.peerId)}><strong>{relation.peerName}</strong><small>{relation.direction === 'outgoing' ? '→' : '←'} {presentRelationType(relation.relationType)} · {presentEntityType(relation.peerType)}</small><span className="inventory-row-meta">{relation.sourceName} · {relation.confirmed ? copy.inventory.confirmed : copy.inventory.inferred}</span></a><Badge label={relation.tombstonedAt ? copy.inventory.missingRelation : relation.peerStatus} stale={Boolean(relation.tombstonedAt)} /></li>)}</ul>}</section>
      <section className="card" aria-labelledby="aliases-title"><p className="card-kicker">{copy.inventory.identity}</p><h2 id="aliases-title">{copy.inventory.aliases}</h2>{detail.aliases.length === 0 ? <p className="card-copy">{copy.inventory.noAliases}</p> : <ul className="compact-list">{detail.aliases.map((alias) => <li key={alias.sourceName + alias.externalType + alias.externalId}><strong>{alias.sourceName}</strong>: {presentEntityType(alias.externalType)}</li>)}</ul>}</section>
    </div>
    <details className="card technical-details inventory-technical"><summary>{copy.inventory.allEvidence}</summary><div className="inventory-evidence"><section><h2>{copy.inventory.facts}</h2>{detail.facts.length === 0 ? <p className="card-copy">{copy.inventory.noFacts}</p> : <ul className="compact-list">{detail.facts.map((fact) => <li key={fact.fieldName + fact.sourceId}><strong>{fact.fieldName}</strong>: {valueText(fact.value)} · {fact.sourceName} · {formatDateTime(fact.observedAt)} {fact.stale ? '· ' + copy.inventory.stale : ''}</li>)}</ul>}</section><section><h2>{copy.inventory.overrides}</h2>{detail.overrides.length === 0 ? <p className="card-copy">{copy.inventory.noOverrides}</p> : <ul className="compact-list">{detail.overrides.map((override) => <li key={override.fieldName}><strong>{override.fieldName}</strong>: {valueText(override.value)} · {formatDateTime(override.updatedAt)}</li>)}</ul>}</section></div></details>
  </>;
}
