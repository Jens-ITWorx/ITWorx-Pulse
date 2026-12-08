import { formatDateTime } from './locale';
import { useEffect, useState } from 'react';
import { copy } from './copy';
import { presentArrayRole, presentStatus } from './presentation';
import { SourceStatusDetails } from './SourceStatusDetails';

type Member = { id: string; name: string; role: string; state: string; capacityBytes: number; readBytes: number; writeBytes: number };
type Check = { id: string; state: string; progressPercent: number; speedBytesPerSecond: number; errors: number; startedAt?: string; completedAt?: string };
type ArraySnapshot = { contractVersion: string; source: { id: string; state: string; freshness: string; observedAt?: string; receivedAt?: string; reason?: string }; state: string; parity: { present: boolean; state: string; errors: number }; members?: Member[] | null; currentCheck?: Check; history?: Check[] | null };

function bytes(value: number): string { if (!Number.isFinite(value) || value < 0) return '—'; const units = ['B', 'KB', 'MB', 'GB', 'TB']; let scaled = value; let index = 0; while (scaled >= 1024 && index < units.length - 1) { scaled /= 1024; index += 1; } return scaled.toLocaleString('nl-BE', { maximumFractionDigits: 1 }) + ' ' + units[index]; }
function date(value?: string): string { return formatDateTime(value); }
function Badge({ label, ready }: { label: string; ready: boolean }) { return <span className={'status-badge status-badge--' + (ready ? 'ready' : 'unknown')}><span className="status-icon" aria-hidden="true">{ready ? '✓' : '?'}</span>{label}</span>; }

export function ArrayPage() {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [snapshot, setSnapshot] = useState<ArraySnapshot | null>(null);
  useEffect(() => { const controller = new AbortController(); fetch('/api/v1/array', { signal: controller.signal }).then((response) => { if (!response.ok) throw new Error('array'); return response.json() as Promise<ArraySnapshot>; }).then((data) => { setSnapshot(data); setState('ready'); }).catch((error: unknown) => { if (error instanceof DOMException && error.name === 'AbortError') return; setState('error'); }); return () => controller.abort(); }, []);
  if (state === 'loading') return <section className="state-page" role="status"><span className="loader" aria-hidden="true" /><h1>{copy.array.loading}</h1></section>;
  if (state === 'error' || !snapshot) return <section className="state-page" role="alert"><span className="state-icon" aria-hidden="true">×</span><h1>{copy.array.errorTitle}</h1><p>{copy.array.errorDetail}</p></section>;
  const available = snapshot.source?.state !== 'unknown' && snapshot.source?.freshness === 'fresh';
  const stateLabel = snapshot.state === 'operational' ? copy.array.operational : snapshot.state === 'degraded' ? copy.array.degraded : snapshot.state === 'missing' ? copy.array.missing : copy.array.unknown;
  const members = Array.isArray(snapshot.members) ? snapshot.members : [];
  const history = Array.isArray(snapshot.history) ? snapshot.history : [];
  return <>
    <header className="page-intro"><p className="eyebrow">{copy.array.eyebrow}</p><h1>{copy.array.title}</h1><p className="intro">{copy.array.intro}</p></header>
    <section className="card container-summary" aria-labelledby="array-summary-title"><div className="card-heading"><div><p className="card-kicker">{copy.array.source}</p><h2 id="array-summary-title">{snapshot.source?.id || copy.array.unknown}</h2></div><Badge label={stateLabel} ready={snapshot.state === 'operational'} /></div><SourceStatusDetails source={snapshot.source ?? {}} fallbackReason={available ? copy.array.fresh : copy.array.stale} /><p className="card-copy">{copy.array.readOnly}</p></section>
    <section className="card-grid" aria-label={copy.array.metrics}><article className="card"><p className="card-kicker">{copy.array.parity}</p><h2>{snapshot.parity.present ? copy.array.present : copy.array.notPresent}</h2><p className="card-copy">{presentStatus(snapshot.parity.state)} · {copy.array.errors}: {snapshot.parity.errors}</p></article><article className="card"><p className="card-kicker">{copy.array.members}</p><h2>{members.length}</h2><p className="card-copy">{members.filter((member) => member.state !== 'online').length} {copy.array.notOperational}</p></article>{snapshot.currentCheck && <article className="card"><p className="card-kicker">{copy.array.currentCheck}</p><h2>{snapshot.currentCheck.progressPercent.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%</h2><p className="card-copy">{presentStatus(snapshot.currentCheck.state)} · {bytes(snapshot.currentCheck.speedBytesPerSecond)}/s · {copy.array.errors}: {snapshot.currentCheck.errors}</p></article>}</section>
    <section className="card container-panel" aria-labelledby="array-members-title"><div className="card-heading"><div><p className="card-kicker">{copy.array.members}</p><h2 id="array-members-title">{copy.array.membersTitle}</h2></div></div>{members.length === 0 ? <p className="card-copy">{copy.array.noMembers}</p> : <div className="host-table-wrap"><table className="host-table"><thead><tr><th>{copy.array.name}</th><th>{copy.array.role}</th><th>{copy.array.state}</th><th>{copy.array.capacity}</th><th>{copy.array.io}</th></tr></thead><tbody>{members.map((member) => <tr key={member.id}><th scope="row">{member.name}</th><td>{presentArrayRole(member.role)}</td><td><Badge label={presentStatus(member.state)} ready={member.state === 'online'} /></td><td>{bytes(member.capacityBytes)}</td><td>{bytes(member.readBytes)} gelezen / {bytes(member.writeBytes)} geschreven</td></tr>)}</tbody></table></div>}</section>
    <details className="card technical-details"><summary>{copy.array.history}</summary>{history.length === 0 ? <p className="card-copy">{copy.array.noHistory}</p> : <div className="host-table-wrap"><table className="host-table"><thead><tr><th>ID</th><th>{copy.array.state}</th><th>{copy.array.progress}</th><th>{copy.array.speed}</th><th>{copy.array.completed}</th></tr></thead><tbody>{history.map((check) => <tr key={check.id}><th scope="row">{check.id}</th><td>{presentStatus(check.state)}</td><td>{check.progressPercent.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%</td><td>{bytes(check.speedBytesPerSecond)}/s</td><td>{date(check.completedAt)}</td></tr>)}</tbody></table></div>}</details>
  </>;
}
