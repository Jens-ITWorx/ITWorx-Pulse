import { useEffect, useMemo, useState } from 'react';
import { copy } from './copy';

type TopologyNode = { id: string; label: string; state: string; reason?: string; known: boolean; kind?: string; sourceId?: string };
type TopologyEdge = { id: string; from: string; to: string; relationType: string; sourceId?: string; confidence: number; confirmed: boolean; inferred: boolean };
export type TopologyData = { contractVersion: string; observedAt: string; capabilityState?: string; configurationState?: string; reason?: string; nodes: TopologyNode[]; edges: TopologyEdge[]; totalNodes: number; totalEdges: number; truncated: boolean };

type ViewState = 'loading' | 'error' | 'unauthorized' | 'ready';

function statusLabel(state: string): string {
  if (state === 'up') return copy.services.up;
  if (state === 'degraded') return copy.services.degraded;
  if (state === 'down') return copy.services.down;
  return copy.services.unknown;
}

function relationLabel(relation: string): string {
  if (relation === 'backs') return copy.services.backs;
  if (relation === 'exposes') return copy.services.exposes;
  return copy.services.dependsOn;
}

function edgeClass(edge: TopologyEdge): string {
  return edge.confirmed ? 'topology-edge topology-edge--confirmed' : 'topology-edge topology-edge--inferred';
}

function nodeClass(node: TopologyNode): string {
  return node.known ? 'topology-node topology-node--known' : 'topology-node topology-node--unknown';
}

function ServiceLink({ node }: { node: TopologyNode }) {
  if (!node.known) return <span className={nodeClass(node)}><strong>{node.label}</strong><small>{copy.topology.nodeUnknown}</small></span>;
  if (node.kind === 'reverse_proxy') return <span className={nodeClass(node)}><strong>{node.label}</strong><small>{copy.topology.reverseProxy} · {node.sourceId || copy.topology.sourceUnknown}</small></span>;
  return <a className={nodeClass(node)} href={'/services/' + encodeURIComponent(node.id)}><strong>{node.label}</strong><small>{statusLabel(node.state)} · {node.id}</small></a>;
}

function nodeRoute(node: TopologyNode): string {
  const kind = (node.kind ?? '').toLowerCase();
  const id = encodeURIComponent(node.id);
  if (kind.includes('container')) return '/containers/' + id;
  if (kind.includes('application') || kind === 'app') return '/applications/' + id;
  if (kind.includes('disk')) return '/disks/' + id;
  if (kind.includes('pool')) return '/pools/' + id;
  if (kind.includes('share')) return '/shares/' + id;
  if (kind.includes('service') || node.known) return '/services/' + id;
  return '/inventory/' + id;
}
function navigate(path: string): void {
  window.history.pushState({ pulseFrom: window.location.pathname + window.location.search }, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function TopologyWidget({ topology, compact = false, selectedId, onSelectNode }: { topology: TopologyData; compact?: boolean; selectedId?: string; onSelectNode?: (node: TopologyNode) => void }) {
  const nodes = [...topology.nodes].sort((left, right) => left.id.localeCompare(right.id));
  const edges = [...topology.edges].sort((left, right) => left.id.localeCompare(right.id));
  const nodeByID = new Map(nodes.map((node) => [node.id, node]));
  return <section className={'topology-widget' + (compact ? ' topology-widget--compact' : '')} aria-labelledby={compact ? undefined : 'topology-widget-title'}>
    {!compact && <div className="card-heading"><div><p className="card-kicker">{copy.topology.widgetKicker}</p><h2 id="topology-widget-title">{copy.topology.widgetTitle}</h2></div><span className="topology-count">{nodes.length} {copy.topology.nodes} · {edges.length} {copy.topology.edges}</span></div>}
    {!compact && <p className="topology-disclaimer">{copy.topology.noCausality}</p>}
    <div className="topology-layout">
      <section aria-labelledby={compact ? 'topology-widget-nodes-compact' : 'topology-widget-nodes'}>
        <h3 id={compact ? 'topology-widget-nodes-compact' : 'topology-widget-nodes'}>{copy.topology.nodesTitle}</h3>
        {nodes.length === 0 ? <p className="card-copy">{copy.topology.noNodes}</p> : <ul className="topology-node-list">{nodes.map((node) => <li key={node.id}>{onSelectNode ? <button type="button" className={nodeClass(node) + (selectedId === node.id ? ' topology-node--selected' : '')} aria-pressed={selectedId === node.id} onClick={() => onSelectNode(node)}><strong>{node.label}</strong><small>{node.known ? statusLabel(node.state) + ' · ' + node.id : copy.topology.nodeUnknown}</small></button> : <ServiceLink node={node} />}</li>)}</ul>}
      </section>
      <section aria-labelledby={compact ? 'topology-widget-edges-compact' : 'topology-widget-edges'}>
        <h3 id={compact ? 'topology-widget-edges-compact' : 'topology-widget-edges'}>{copy.topology.edgesTitle}</h3>
        {edges.length === 0 ? <p className="card-copy">{copy.topology.noEdges}</p> : <ol className="topology-edge-list">{edges.map((edge) => {
          const from = nodeByID.get(edge.from);
          const to = nodeByID.get(edge.to);
          return <li key={edge.id} className={edgeClass(edge)}><div className="topology-edge-route"><span>{from?.label ?? edge.from}</span><span aria-hidden="true">→</span><span>{to?.label ?? edge.to}</span></div><div className="topology-edge-meta"><span>{relationLabel(edge.relationType)}</span><span>{Math.round(edge.confidence * 100)}% {edge.confirmed ? copy.services.confirmed : copy.services.inferred}</span><span>{edge.sourceId || copy.services.manual}</span></div></li>;
        })}</ol>}
      </section>
    </div>
  </section>;
}

export function TopologyPage() {
  const [state, setState] = useState<ViewState>('loading');
  const [topology, setTopology] = useState<TopologyData | null>(null);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState('all');
  const [relationFilter, setRelationFilter] = useState('all');
  const [selectedId, setSelectedId] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    fetch('/api/v1/topology?limit=100', { signal: controller.signal }).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json() as Promise<TopologyData>;
    }).then((data) => { setTopology({ ...data, nodes: data.nodes ?? [], edges: data.edges ?? [] }); setState('ready'); }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      const status = error instanceof Error ? Number(error.message) : 0;
      setState(status === 401 ? 'unauthorized' : 'error');
    });
    return () => controller.abort();
  }, [reload]);
  const filtered = useMemo(() => {
    if (!topology) return null;
    const normalized = query.trim().toLowerCase();
    const nodes = topology.nodes.filter((node) => {
      const textMatch = !normalized || (node.label + ' ' + node.id).toLowerCase().includes(normalized);
      return textMatch && (stateFilter === 'all' || node.state === stateFilter);
    });
    const nodeIDs = new Set(nodes.map((node) => node.id));
    const edges = topology.edges.filter((edge) => nodeIDs.has(edge.from) && nodeIDs.has(edge.to) && (relationFilter === 'all' || edge.relationType === relationFilter));
    return { ...topology, nodes, edges };
  }, [topology, query, stateFilter, relationFilter]);
  const selected = topology?.nodes.find((node) => node.id === selectedId) ?? null;
  const selectedDependencies = selected && topology ? topology.edges.filter((edge) => edge.from === selected.id).map((edge) => ({ edge, node: topology.nodes.find((node) => node.id === edge.to) })).filter((item): item is { edge: TopologyEdge; node: TopologyNode } => Boolean(item.node)).slice(0, 20) : [];
  const selectedImpacted = selected && topology ? topology.edges.filter((edge) => edge.to === selected.id).map((edge) => ({ edge, node: topology.nodes.find((node) => node.id === edge.from) })).filter((item): item is { edge: TopologyEdge; node: TopologyNode } => Boolean(item.node)).slice(0, 20) : [];
  if (state === 'loading') return <section className="state-page" role="status"><span className="loader" aria-hidden="true" /><h1>{copy.topology.loading}</h1></section>;
  if (state === 'unauthorized') return <section className="state-page" role="alert"><span className="state-icon" aria-hidden="true">!</span><h1>{copy.topology.unauthorizedTitle}</h1><p>{copy.topology.unauthorizedDetail}</p></section>;
  if (state === 'error' || !topology || !filtered) return <section className="state-page" role="alert"><span className="state-icon" aria-hidden="true">×</span><h1>{copy.topology.errorTitle}</h1><p>{copy.topology.errorDetail}</p><button className="button" type="button" onClick={() => setReload((value) => value + 1)}>{copy.topology.retry}</button></section>;
  if (topology.nodes.length === 0) {
    const unavailable = topology.capabilityState === 'unavailable';
    return <><header className="page-intro"><p className="eyebrow">{copy.topology.eyebrow}</p><h1>{copy.topology.title}</h1><p className="intro">{copy.topology.intro}</p></header><section className="card empty-state" aria-labelledby="topology-empty-title"><h2 id="topology-empty-title">{unavailable ? copy.topology.unavailable : copy.topology.notConfigured}</h2><p className="card-copy">{unavailable ? copy.topology.unavailableDetail : copy.topology.notConfiguredDetail}</p>{unavailable ? <button className="button button--secondary" type="button" onClick={() => setReload((value) => value + 1)}>{copy.topology.retry}</button> : <a className="button" href="/onboarding">{copy.topology.configure}</a>}</section></>;
  }
  return <><header className="page-intro"><p className="eyebrow">{copy.topology.eyebrow}</p><h1>{copy.topology.title}</h1><p className="intro">{copy.topology.intro}</p></header><section className="card topology-controls" aria-label={copy.topology.filters}><label>{copy.topology.search}<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={copy.topology.searchPlaceholder} /></label><label>{copy.topology.stateFilter}<select value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}><option value="all">{copy.topology.allStates}</option><option value="up">{copy.services.up}</option><option value="degraded">{copy.services.degraded}</option><option value="down">{copy.services.down}</option><option value="unknown">{copy.services.unknown}</option></select></label><label>{copy.topology.relationFilter}<select value={relationFilter} onChange={(event) => setRelationFilter(event.target.value)}><option value="all">{copy.topology.allRelations}</option><option value="depends_on">{copy.services.dependsOn}</option><option value="backs">{copy.services.backs}</option><option value="exposes">{copy.services.exposes}</option></select></label><span className="topology-filter-count" role="status">{filtered.nodes.length} {copy.topology.nodes} · {filtered.edges.length} {copy.topology.edges}</span></section><div className="topology-investigation-layout"><TopologyWidget topology={filtered} selectedId={selectedId} onSelectNode={(node) => setSelectedId((current) => current === node.id ? '' : node.id)} />{selected && <aside className="card topology-inspector" aria-labelledby="topology-inspector-title"><div className="card-heading"><div><p className="card-kicker">Context inspector</p><h2 id="topology-inspector-title">{selected.label}</h2></div><span className={'status-badge status-badge--' + (selected.state === 'up' ? 'ready' : 'unknown')}>{statusLabel(selected.state)}</span></div><dl className="incident-facts"><div><dt>Type</dt><dd>{selected.kind || 'Onbekend'}</dd></div><div><dt>Bron</dt><dd>{selected.sourceId || copy.topology.sourceUnknown}</dd></div><div><dt>Identiteit</dt><dd>{selected.id}</dd></div><div><dt>Statusreden</dt><dd>{selected.reason || 'Geen extra reden aangeleverd'}</dd></div></dl><div className="topology-inspector-actions"><button className="button" type="button" onClick={() => navigate(nodeRoute(selected))}>Open detail</button><button className="button button--secondary" type="button" onClick={() => navigate('/inventory/' + encodeURIComponent(selected.id))}>Open inventory</button></div><section><p className="card-kicker">Dependencies</p><h3>Deze node gebruikt</h3>{selectedDependencies.length ? <ul className="topology-inspector-list">{selectedDependencies.map(({ edge, node }) => <li key={edge.id}><button type="button" onClick={() => setSelectedId(node.id)}><span><strong>{node.label}</strong><small>{relationLabel(edge.relationType)} · {Math.round(edge.confidence * 100)}%</small></span><span aria-hidden="true">→</span></button></li>)}</ul> : <p className="card-copy">Geen uitgaande dependencyrelaties in de huidige dataset.</p>}</section><section><p className="card-kicker">Impact context</p><h3>Mogelijk geraakt</h3><p className="card-copy">Dit is relationele context uit de topologie en bewijst geen causaliteit.</p>{selectedImpacted.length ? <ul className="topology-inspector-list">{selectedImpacted.map(({ edge, node }) => <li key={edge.id}><button type="button" onClick={() => setSelectedId(node.id)}><span><strong>{node.label}</strong><small>{relationLabel(edge.relationType)} · {Math.round(edge.confidence * 100)}%</small></span><span aria-hidden="true">→</span></button></li>)}</ul> : <p className="card-copy">Geen inkomende relaties gevonden.</p>}</section></aside>}</div>{topology.truncated && <p className="topology-limit-note" role="status">{copy.topology.truncated}</p>}</>;
}
