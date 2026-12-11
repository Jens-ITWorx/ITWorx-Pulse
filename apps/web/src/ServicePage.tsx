import { useEffect, useMemo, useState } from 'react';
import { ReadingBar } from './ReadingBar';
import { copy } from './copy';
import { formatDateTime } from './locale';

type ProbeCertificate = { expiresAt?: string; issuer?: string; subject?: string; hostnameValid?: boolean; verificationState?: string };
type ProbeResult = { id?: string; probeId: string; observedAt: string; completedAt?: string; state: string; responseTimeMs?: number; statusCode?: number; errorClass?: string; errorMessage?: string; certificate?: ProbeCertificate };
 type ProbeConfig = { id: string; name: string; type: string; intervalSeconds: number; timeoutSeconds: number; enabled: boolean; followRedirects: boolean; verifyTls: boolean; revision: number };
type ServiceStatus = { id: string; entityId?: string; sourceId?: string; name: string; description?: string; state: string; reason?: string; lastResultAt?: string; lastSuccessAt?: string; lastFailureAt?: string; responseTimeMs?: number; availabilityPercent?: number; sampleCount: number; successfulSampleCount: number; history?: ProbeResult[]; probes?: ProbeConfig[]; certificate?: ProbeCertificate };
type ServiceSnapshot = { contractVersion: string; observedAt: string; capabilityState?: string; configurationState?: string; reason?: string; services: ServiceStatus[]; total: number };
type ServiceDetailResponse = { service: ServiceStatus };
type Dependency = { id: string; serviceId: string; dependsOnServiceId: string; sourceId?: string; relationType: string; confidence: number; confirmed: boolean };
type DependencyResponse = { serviceId: string; dependencies: Dependency[] };
type DependencyLoad = DependencyResponse & { available: boolean };

type ViewState = 'loading' | 'ready' | 'empty' | 'unauthorized' | 'error';

function navigate(path: string) {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function statusLabel(state: string): string {
  switch (state) {
    case 'up': return copy.services.up;
    case 'degraded': return copy.services.degraded;
    case 'down': return copy.services.down;
    default: return copy.services.unknown;
  }
}

function statusIcon(state: string): string {
  switch (state) {
    case 'up': return '✓';
    case 'down': return '!';
    case 'degraded': return '△';
    default: return '?';
  }
}

function StatusPill({ state }: { state: string }) {
  const normalized = ['up', 'degraded', 'down', 'unknown'].includes(state) ? state : 'unknown';
  return <span className={'service-status service-status--' + normalized}><span className="status-icon" aria-hidden="true">{statusIcon(normalized)}</span>{statusLabel(normalized)}</span>;
}

function formatDate(value?: string): string {
  return formatDateTime(value);
}

function formatLatency(value?: number): string {
  return value === undefined || !Number.isFinite(value) ? copy.services.notAvailable : `${Math.max(0, Math.round(value))} ms`;
}

function formatAvailability(value?: number): string {
  return value === undefined || !Number.isFinite(value) ? copy.services.notAvailable : `${value.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%`;
}

function reasonLabel(reason?: string): string {
  switch (reason) {
    case 'stale_probe': return copy.services.reasons.stale;
    case 'no_probe_result': return copy.services.reasons.noResult;
    case 'no_probe_configured': return copy.services.reasons.noProbe;
    case 'probes_disabled': return copy.services.reasons.disabled;
    case 'no_services_configured': return copy.services.reasons.notConfigured;
    case 'source_unavailable': return copy.services.reasons.unavailable;
    case 'status_not_expected': return copy.services.reasons.status;
    case 'transport_error': return copy.services.reasons.transport;
    case 'response_too_large': return copy.services.reasons.bodyLimit;
    case 'unsupported': return copy.services.reasons.unsupported;
    case 'none': return copy.services.reasons.none;
    default: return copy.services.reasons.none;
  }
}

function errorLabel(result: ProbeResult): string {
  return result.errorClass ? reasonLabel(result.errorClass) : result.state === 'up' ? copy.services.success : copy.services.reasons.none;
}

function latestCertificate(history: ProbeResult[] = []): ProbeCertificate | undefined {
  return history.find((result) => result.certificate)?.certificate;
}

function certificateStateLabel(state?: string): string {
  switch (state) {
    case 'valid': return copy.services.certificate.valid;
    case 'attention': return copy.services.certificate.attention;
    case 'invalid': return copy.services.certificate.invalid;
    default: return copy.services.unknown;
  }
}

function daysUntil(value?: string): number | undefined {
  if (!value) return undefined;
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return undefined;
  return Math.ceil((time - Date.now()) / 86400000);
}

function ServiceLoading() { return <section className="state-page" role="status"><span className="loader" aria-hidden="true" /><h1>{copy.services.loading}</h1></section>; }
function ServiceError({ unauthorized, retry }: { unauthorized: boolean; retry: () => void }) { return <section className="state-page" role="alert"><span className="state-icon" aria-hidden="true">{unauthorized ? '!' : '×'}</span><h1>{unauthorized ? copy.services.unauthorizedTitle : copy.services.errorTitle}</h1><p>{unauthorized ? copy.services.unauthorizedDetail : copy.services.errorDetail}</p><button className="button" type="button" onClick={retry}>{copy.services.retry}</button></section>; }

function ServiceSummary({ snapshot }: { snapshot: ServiceSnapshot }) {
  const state = snapshot.capabilityState === 'unavailable' || snapshot.services.length === 0 || snapshot.services.every((item) => item.state === 'unknown') ? 'unknown' : snapshot.services.some((item) => item.state === 'down') ? 'down' : snapshot.services.some((item) => item.state === 'degraded') ? 'degraded' : snapshot.services.every((item) => item.state === 'up') ? 'up' : 'unknown';
  return <section className="card service-source" aria-labelledby="service-source-title"><div className="card-heading"><div><p className="card-kicker">{copy.services.source}</p><h2 id="service-source-title">{snapshot.contractVersion || copy.services.unknown}</h2></div><StatusPill state={state} /></div><p className="card-copy">{snapshot.reason ? reasonLabel(snapshot.reason) : copy.services.sourceDetail}</p><p className="service-provenance">{copy.services.observed}: {formatDate(snapshot.observedAt)} · {snapshot.total} {copy.services.rows}</p></section>;
}

function ServiceMatrix({ services }: { services: ServiceStatus[] }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const term = query.trim().toLocaleLowerCase('nl-BE');
  const visible = services.filter((item) => (!filter || item.state === filter) && item.name.toLocaleLowerCase('nl-BE').includes(term));
  const serviceStates = ['up', 'degraded', 'down', 'unknown'];
  return <section className="card service-panel" aria-labelledby="service-matrix-title"><div className="card-heading"><div><p className="card-kicker">{copy.services.matrix}</p><h2 id="service-matrix-title">{copy.services.matrixTitle}</h2></div><span className="service-count">{visible.length} / {services.length} {copy.services.rows}</span></div>
    <div className="service-list-filters list-filters">
      <label>{copy.visual.serviceSearch}<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={100} /></label>
      <label>{copy.services.state}<select value={filter} onChange={(event) => setFilter(event.target.value)}>
        <option value="">{copy.visual.serviceAll}</option>
        {serviceStates.map((state) => <option key={state} value={state}>{statusLabel(state)}</option>)}
      </select></label>
    </div>
    {visible.length === 0 ? <p className="card-copy" role="status">{copy.visual.serviceNoMatch}</p> : <><div className="service-table-wrap desktop-data-view"><table className="service-table"><caption className="sr-only">{copy.services.matrixCaption}</caption><thead><tr><th scope="col">{copy.services.name}</th><th scope="col">{copy.services.state}</th><th scope="col">{copy.services.latency}</th><th scope="col">{copy.services.availability}</th><th scope="col">{copy.services.lastSuccess}</th><th scope="col">{copy.services.reason}</th></tr></thead><tbody>{visible.map((item) => <tr key={item.id}><th scope="row"><a className="service-link" href={'/services/' + encodeURIComponent(item.id)} onClick={(event) => { event.preventDefault(); navigate('/services/' + encodeURIComponent(item.id)); }}>{item.name}<small>{item.id}</small></a></th><td><StatusPill state={item.state} /></td><td>{formatLatency(item.responseTimeMs)}</td><td className="service-availability">{formatAvailability(item.availabilityPercent)}<ReadingBar value={item.state !== "unknown" ? item.availabilityPercent : undefined} /></td><td>{formatDate(item.lastSuccessAt)}</td><td>{reasonLabel(item.reason)}</td></tr>)}</tbody></table></div><ul className="mobile-data-list service-mobile-list" aria-label={copy.services.matrixTitle}>
    {visible.map((service) => <li key={service.id}>
      <a className="entity-link" href={'/services/' + encodeURIComponent(service.id)}><strong>{service.name}</strong></a>
      <StatusPill state={service.state} />
      <dl><div><dt>{copy.services.latency}</dt><dd>{formatLatency(service.responseTimeMs)}</dd></div>
      <div><dt>{copy.services.availability}</dt><dd>{formatAvailability(service.availabilityPercent)}
        <ReadingBar value={service.state !== 'unknown' ? service.availabilityPercent : undefined} /></dd></div></dl>
      {service.reason && service.reason !== 'none' && <p className="card-copy">{reasonLabel(service.reason)}</p>}
    </li>)}
    </ul></>}<p className="card-copy service-read-only">{copy.services.readOnly}</p></section>;
}

function ServiceListPage({ snapshot, retry }: { snapshot: ServiceSnapshot; retry: () => void }) {
  const unavailable = snapshot.capabilityState === 'unavailable';
  return <><header className="page-intro"><p className="eyebrow">{copy.services.eyebrow}</p><h1>{copy.services.title}</h1><p className="intro">{copy.services.intro}</p></header><ServiceSummary snapshot={snapshot} />{snapshot.services.length === 0 ? <section className="card empty-state service-panel" aria-labelledby="service-empty-title"><h2 id="service-empty-title">{unavailable ? copy.services.unavailable : copy.services.empty}</h2><p className="card-copy">{unavailable ? copy.services.unavailableDetail : copy.services.emptyDetail}</p>{unavailable ? <button className="button button--secondary" type="button" onClick={retry}>{copy.services.retry}</button> : <a className="button" href="/onboarding" onClick={(event) => { event.preventDefault(); navigate('/onboarding'); }}>{copy.services.configure}</a>}</section> : <ServiceMatrix services={snapshot.services} />}</>;
}

function CertificateCard({ certificate }: { certificate?: ProbeCertificate }) {
  if (!certificate) return <section className="card service-certificate" aria-labelledby="certificate-title"><div className="card-heading"><h2 id="certificate-title">{copy.services.certificate.title}</h2><StatusPill state="unknown" /></div><p className="card-copy">{copy.services.certificate.none}</p></section>;
  const days = daysUntil(certificate.expiresAt);
  const expiry = days === undefined ? copy.services.notAvailable : days < 0 ? copy.services.certificate.expired : `${days} ${days === 1 ? copy.services.certificate.day : copy.services.certificate.days}`;
  return <section className="card service-certificate" aria-labelledby="certificate-title"><div className="card-heading"><div><p className="card-kicker">{copy.services.certificate.kicker}</p><h2 id="certificate-title">{copy.services.certificate.title}</h2></div><span className="service-certificate-state">{certificateStateLabel(certificate.verificationState)}</span></div><dl className="service-details-grid"><div><dt>{copy.services.certificate.expires}</dt><dd>{formatDate(certificate.expiresAt)}<small>{expiry}</small></dd></div><div><dt>{copy.services.certificate.hostname}</dt><dd>{certificate.hostnameValid === true ? copy.services.certificate.valid : copy.services.certificate.invalid}</dd></div><div><dt>{copy.services.certificate.issuer}</dt><dd>{certificate.issuer || copy.services.notAvailable}</dd></div><div><dt>{copy.services.certificate.subject}</dt><dd>{certificate.subject || copy.services.notAvailable}</dd></div></dl></section>;
}

function ProbeConfigCard({ probes }: { probes: ProbeConfig[] }) {
  return <section className="card service-panel" aria-labelledby="probe-config-title"><div className="card-heading"><div><p className="card-kicker">{copy.services.config}</p><h2 id="probe-config-title">{copy.services.configTitle}</h2></div><span className="service-count">{probes.length} {copy.services.probes}</span></div><p className="card-copy">{copy.services.configCaption}</p>{probes.length === 0 ? <p className="card-copy">{copy.services.noProbes}</p> : <div className="service-table-wrap"><table className="service-table"><caption className="sr-only">{copy.services.configCaption}</caption><thead><tr><th scope="col">{copy.services.probe}</th><th scope="col">{copy.services.probeType}</th><th scope="col">{copy.services.interval}</th><th scope="col">{copy.services.timeout}</th><th scope="col">{copy.services.tls}</th><th scope="col">{copy.services.redirects}</th><th scope="col">{copy.services.state}</th></tr></thead><tbody>{probes.map((probe) => <tr key={probe.id}><th scope="row">{probe.name}<small>{probe.id}</small></th><td>{copy.services.probeTypes[probe.type as keyof typeof copy.services.probeTypes] ?? probe.type}</td><td>{probe.intervalSeconds} s</td><td>{probe.timeoutSeconds} s</td><td>{probe.verifyTls ? copy.services.yes : copy.services.no}</td><td>{probe.followRedirects ? copy.services.yes : copy.services.no}</td><td>{probe.enabled ? copy.services.enabled : copy.services.disabled}</td></tr>)}</tbody></table></div>}</section>;
}
function relationLabel(value: string): string {
  switch (value) { case 'depends_on': return copy.services.dependsOn; case 'backs': return copy.services.backs; case 'exposes': return copy.services.exposes; default: return copy.services.relation; }
}
function DependencyCard({ dependencies, available }: { dependencies: Dependency[]; available: boolean }) {
  const ordered = [...dependencies].sort((left, right) => left.dependsOnServiceId.localeCompare(right.dependsOnServiceId) || left.id.localeCompare(right.id));
  return <section className="card service-panel" aria-labelledby="service-dependencies-title"><div className="card-heading"><div><p className="card-kicker">{copy.services.relations}</p><h2 id="service-dependencies-title">{copy.services.relationTitle}</h2></div><span className="service-count">{available ? ordered.length : '—'} {copy.services.relationRows}</span></div><p className="card-copy">{copy.services.relationCaption}</p>{!available ? <p className="card-copy" role="status">{copy.services.relationsUnavailable}</p> : ordered.length === 0 ? <p className="card-copy">{copy.services.noRelations}</p> : <div className="service-table-wrap"><table className="service-table"><caption className="sr-only">{copy.services.relationCaption}</caption><thead><tr><th scope="col">{copy.services.relation}</th><th scope="col">{copy.services.upstream}</th><th scope="col">{copy.services.source}</th><th scope="col">{copy.services.confidence}</th><th scope="col">{copy.services.confirmation}</th></tr></thead><tbody>{ordered.map((dependency) => <tr key={dependency.id}><th scope="row">{relationLabel(dependency.relationType)}<small>{dependency.id}</small></th><td>{dependency.dependsOnServiceId}</td><td>{dependency.sourceId || copy.services.manual}</td><td>{Math.round(Math.max(0, Math.min(1, dependency.confidence)) * 100)}%</td><td>{dependency.confirmed ? copy.services.confirmed : copy.services.inferred}</td></tr>)}</tbody></table></div>}</section>;
}
function ServiceHistory({ history }: { history: ProbeResult[] }) {
  const recent = [...history].sort((a, b) => a.observedAt.localeCompare(b.observedAt)).slice(-24);
  return <section className="card service-panel" aria-labelledby="service-history-title"><div className="card-heading"><div><p className="card-kicker">{copy.services.history}</p><h2 id="service-history-title">{copy.services.historyTitle}</h2></div><span className="service-count">{history.length} {copy.services.samples}</span></div>{history.length === 0 ? <p className="card-copy">{copy.services.noHistory}</p> : <><div className="service-checks"><h3>{copy.visual.serviceChecks}</h3>
      <ul>{recent.map((result, index) => <li key={result.id || result.probeId + index} data-state={result.state} title={formatDate(result.observedAt) + ' · ' + statusLabel(result.state)}>
        <span aria-hidden="true">{statusIcon(result.state)}</span><span className="sr-only">{formatDate(result.observedAt)} · {statusLabel(result.state)}</span>
      </li>)}</ul><div><span>{copy.visual.serviceOldest}</span><span>{copy.visual.serviceNewest}</span></div>
    </div><div className="service-table-wrap"><table className="service-table service-history-table"><caption className="sr-only">{copy.services.historyCaption}</caption><thead><tr><th scope="col">{copy.services.observed}</th><th scope="col">{copy.services.probe}</th><th scope="col">{copy.services.state}</th><th scope="col">{copy.services.latency}</th><th scope="col">{copy.services.reason}</th></tr></thead><tbody>{history.map((result, index) => <tr key={(result.id || result.probeId) + '-' + index}><th scope="row">{formatDate(result.observedAt)}</th><td>{result.probeId}</td><td><StatusPill state={result.state} /></td><td>{formatLatency(result.responseTimeMs)}</td><td>{errorLabel(result)}</td></tr>)}</tbody></table></div></>}</section>;
}

function ServiceDetailPage({ service, dependencies, dependenciesAvailable, retry }: { service: ServiceStatus; dependencies: Dependency[]; dependenciesAvailable: boolean; retry: () => void }) {
  const certificate = useMemo(() => service.certificate ?? latestCertificate(service.history), [service.certificate, service.history]);
  return <><header className="page-intro"><a className="back-link" href="/services" onClick={(event) => { event.preventDefault(); navigate('/services'); }}>← {copy.services.back}</a><p className="eyebrow">{copy.services.detailEyebrow}</p><h1>{service.name}</h1><p className="intro">{service.description || copy.services.detailIntro}</p></header><section className="card service-detail-summary" aria-labelledby="service-detail-status"><div className="card-heading"><div><p className="card-kicker">{copy.services.currentState}</p><h2 id="service-detail-status">{statusLabel(service.state)}</h2></div><StatusPill state={service.state} /></div><p className="service-reason"><strong>{copy.services.reason}:</strong> {reasonLabel(service.reason)}</p><dl className="service-details-grid"><div><dt>{copy.services.latency}</dt><dd>{formatLatency(service.responseTimeMs)}</dd></div><div><dt>{copy.services.availability}</dt><dd>{formatAvailability(service.availabilityPercent)}</dd></div><div><dt>{copy.services.lastSuccess}</dt><dd>{formatDate(service.lastSuccessAt)}</dd></div><div><dt>{copy.services.lastFailure}</dt><dd>{formatDate(service.lastFailureAt)}</dd></div></dl><button className="button button--secondary" type="button" onClick={retry}>{copy.services.retry}</button></section><ProbeConfigCard probes={service.probes ?? []} /><DependencyCard dependencies={dependencies} available={dependenciesAvailable} /><ServiceHistory history={service.history ?? []} /><CertificateCard certificate={certificate} /><details className="card technical-details"><summary>{copy.services.technical}</summary><dl className="technical-grid"><dt>{copy.services.serviceId}</dt><dd>{service.id}</dd><dt>{copy.services.entityId}</dt><dd>{service.entityId || copy.services.notAvailable}</dd><dt>{copy.services.sourceId}</dt><dd>{service.sourceId || copy.services.notAvailable}</dd><dt>{copy.services.samples}</dt><dd>{service.sampleCount} · {service.successfulSampleCount} {copy.services.successSamples}</dd></dl><p className="card-copy">{copy.services.secretSafe}</p></details></>;
}

export function ServicePage({ id }: { id?: string }) {
  const [state, setState] = useState<ViewState>('loading');
  const [snapshot, setSnapshot] = useState<ServiceSnapshot | null>(null);
  const [service, setService] = useState<ServiceStatus | null>(null);
  const [dependencies, setDependencies] = useState<Dependency[]>([]);
  const [dependenciesAvailable, setDependenciesAvailable] = useState(true);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    const endpoint = id ? '/api/v1/services/' + encodeURIComponent(id) : '/api/v1/services?limit=100';
    const serviceRequest = fetch(endpoint, { signal: controller.signal }).then((response) => {
      if (response.status === 401) throw new Error('unauthorized');
      if (!response.ok) throw new Error('services');
      return response.json() as Promise<ServiceSnapshot | ServiceDetailResponse>;
    });
    const dependencyRequest: Promise<DependencyLoad> = id ? fetch('/api/v1/services/' + encodeURIComponent(id) + '/dependencies?limit=100', { signal: controller.signal }).then(async (response) => response.ok ? { ...(await response.json() as DependencyResponse), available: true } : { serviceId: id, dependencies: [], available: false }).catch((error: unknown) => { if (error instanceof DOMException && error.name === 'AbortError') throw error; return { serviceId: id, dependencies: [], available: false }; }) : Promise.resolve({ serviceId: '', dependencies: [], available: true });
    Promise.all([serviceRequest, dependencyRequest]).then(([data, dependencyData]) => {
      if (id) {
        const detail = data as ServiceDetailResponse;
        if (!detail.service) throw new Error('services');
        setService(detail.service);
        setDependencies(dependencyData.dependencies ?? []);
        setDependenciesAvailable(dependencyData.available);
        setState('ready');
      } else {
        const list = data as ServiceSnapshot;
        const normalized = { ...list, services: list.services ?? [] };
        setSnapshot(normalized);
        setState(normalized.services.length ? 'ready' : 'empty');
      }
    }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setState(error instanceof Error && error.message === 'unauthorized' ? 'unauthorized' : 'error');
    });
    return () => controller.abort();
  }, [id, reload]);
  const retry = () => setReload((value) => value + 1);
  if (state === 'loading') return <ServiceLoading />;
  if (state === 'unauthorized' || state === 'error') return <ServiceError unauthorized={state === 'unauthorized'} retry={retry} />;
  if (id && service) return <ServiceDetailPage service={service} dependencies={dependencies} dependenciesAvailable={dependenciesAvailable} retry={retry} />;
  if (!id && snapshot) return <ServiceListPage snapshot={snapshot} retry={retry} />;
  return <ServiceError unauthorized={false} retry={retry} />;
}
