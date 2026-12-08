import { useEffect, useState } from 'react';
import { copy } from './copy';

type Matcher = { ruleIds?: string[]; entityIds?: string[]; entityTypes?: string[]; severities?: string[]; labels?: Record<string, string> };
type Silence = { id: string; name: string; reason: string; owner: string; matchers: Matcher; startsAt: string; expiresAt: string; state: string; revision: number };
type Maintenance = { id: string; name: string; reason: string; selector: Matcher; startsAt: string; endsAt: string; state: string; revision: number };
type ControlForm = { name: string; reason: string; matcher: string; startsAt: string; expiresAt: string };

function localDate(offsetHours: number) { const date = new Date(Date.now() + offsetHours * 3600000); const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return local.toISOString().slice(0, 16); }
function toUTC(value: string) { return new Date(value).toISOString(); }
function matcherFor(value: string, key: 'severity' | 'entityType'): Matcher { const values = value.split(',').map((item) => item.trim()).filter(Boolean); return key === 'severity' ? { severities: values } : { entityTypes: values }; }
function stateLabel(value: string) { return value === 'active' ? copy.alerts.controlActive : value === 'scheduled' ? copy.alerts.controlScheduled : value === 'expired' ? copy.alerts.controlExpired : copy.alerts.controlRevoked; }

export function AlertControlsPanel() {
  const [silences, setSilences] = useState<Silence[]>([]);
  const [maintenance, setMaintenance] = useState<Maintenance[]>([]);
  const [silenceForm, setSilenceForm] = useState<ControlForm>({ name: '', reason: '', matcher: 'critical', startsAt: localDate(0), expiresAt: localDate(1) });
  const [maintenanceForm, setMaintenanceForm] = useState<ControlForm>({ name: '', reason: '', matcher: 'host', startsAt: localDate(0), expiresAt: localDate(1) });
  const [preview, setPreview] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    const [silenceResponse, maintenanceResponse] = await Promise.all([fetch('/api/v1/alert-silences?limit=100'), fetch('/api/v1/maintenance-windows?limit=100')]);
    if (silenceResponse.ok) setSilences(((await silenceResponse.json()) as { items?: Silence[] }).items ?? []);
    if (maintenanceResponse.ok) setMaintenance(((await maintenanceResponse.json()) as { items?: Maintenance[] }).items ?? []);
  }
  useEffect(() => { void load(); }, []);

  async function createSilence() {
    setMessage('');
    const response = await fetch('/api/v1/alert-silences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: silenceForm.name, reason: silenceForm.reason, owner: 'current-user', matchers: matcherFor(silenceForm.matcher, 'severity'), startsAt: toUTC(silenceForm.startsAt), expiresAt: toUTC(silenceForm.expiresAt) }) });
    if (!response.ok) { setMessage(copy.alerts.controlSaveError); return; }
    setSilenceForm({ ...silenceForm, name: '', reason: '' }); setMessage(copy.alerts.controlSaved); await load();
  }
  async function createMaintenance() {
    setMessage('');
    const response = await fetch('/api/v1/maintenance-windows', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: maintenanceForm.name, reason: maintenanceForm.reason, selector: matcherFor(maintenanceForm.matcher, 'entityType'), startsAt: toUTC(maintenanceForm.startsAt), endsAt: toUTC(maintenanceForm.expiresAt) }) });
    if (!response.ok) { setMessage(copy.alerts.controlSaveError); return; }
    setMaintenanceForm({ ...maintenanceForm, name: '', reason: '' }); setMessage(copy.alerts.controlSaved); await load();
  }
  async function revoke(kind: 'silence' | 'maintenance', id: string, revision: number) {
    if (!window.confirm(copy.alerts.confirmRevoke)) return;
    const endpoint = kind === 'silence' ? '/api/v1/alert-silences/' : '/api/v1/maintenance-windows/';
    const response = await fetch(endpoint + encodeURIComponent(id) + '/revoke?revision=' + revision, { method: 'POST' });
    if (!response.ok) { setMessage(copy.alerts.controlSaveError); return; }
    await load();
  }
  async function previewMatcher() {
    const response = await fetch('/api/v1/alert-silences/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ matcher: matcherFor(silenceForm.matcher, 'severity'), signals: [{ instanceId: 'preview-signal', severity: silenceForm.matcher.split(',')[0].trim() }] }) });
    if (!response.ok) { setPreview(copy.alerts.controlPreviewError); return; }
    const data = await response.json() as { preview?: { matchedCount?: number } };
    setPreview(copy.alerts.controlPreview + ': ' + String(data.preview?.matchedCount ?? 0));
  }

  return <section className="card alert-controls" aria-labelledby="alert-controls-title">
    <div className="card-heading"><div><p className="card-kicker">{copy.alerts.controls}</p><h2 id="alert-controls-title">{copy.alerts.controlsTitle}</h2></div><span className="status-badge status-badge--unknown">{copy.alerts.controlHistory}</span></div>
    <p className="card-copy">{copy.alerts.controlsIntro}</p>
    <div className="alert-control-grid">
      <form className="control-form" onSubmit={(event) => { event.preventDefault(); void createSilence(); }}><h3>{copy.alerts.silenceTitle}</h3><label>{copy.alerts.controlName}<input required id="silence-name" name="silenceName" maxLength={160} value={silenceForm.name} onChange={(event) => setSilenceForm({ ...silenceForm, name: event.target.value })} /></label><label>{copy.alerts.controlReason}<input required id="silence-reason" name="silenceReason" maxLength={500} value={silenceForm.reason} onChange={(event) => setSilenceForm({ ...silenceForm, reason: event.target.value })} /></label><label>{copy.alerts.silenceSeverity}<select required id="silence-matcher" name="silenceMatcher" value={silenceForm.matcher} onChange={(event) => setSilenceForm({ ...silenceForm, matcher: event.target.value })}><option value="attention">{copy.presentation.status.attention}</option><option value="degraded">{copy.presentation.status.degraded}</option><option value="critical">{copy.presentation.status.critical}</option></select><small>{copy.alerts.matcherHelp}</small></label><label>{copy.alerts.startsAt}<input required id="silence-starts-at" name="silenceStartsAt" type="datetime-local" value={silenceForm.startsAt} onChange={(event) => setSilenceForm({ ...silenceForm, startsAt: event.target.value })} /></label><label>{copy.alerts.expiresAt}<input required id="silence-expires-at" name="silenceExpiresAt" type="datetime-local" value={silenceForm.expiresAt} onChange={(event) => setSilenceForm({ ...silenceForm, expiresAt: event.target.value })} /></label><div className="detail-actions"><button className="button" type="submit">{copy.alerts.createControl}</button><button className="button button--secondary" type="button" onClick={() => void previewMatcher()}>{copy.alerts.previewMatcher}</button></div>{preview && <small role="status">{preview}</small>}</form>
      <form className="control-form" onSubmit={(event) => { event.preventDefault(); void createMaintenance(); }}><h3>{copy.alerts.maintenanceTitle}</h3><label>{copy.alerts.controlName}<input required id="maintenance-name" name="maintenanceName" maxLength={160} value={maintenanceForm.name} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, name: event.target.value })} /></label><label>{copy.alerts.controlReason}<input required id="maintenance-reason" name="maintenanceReason" maxLength={500} value={maintenanceForm.reason} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, reason: event.target.value })} /></label><label>{copy.alerts.entityType}<select required id="maintenance-selector" name="maintenanceSelector" value={maintenanceForm.matcher} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, matcher: event.target.value })}><option value="host">{copy.alerts.entityHost}</option><option value="container">{copy.alerts.entityContainer}</option><option value="service">{copy.alerts.entityService}</option><option value="disk">{copy.alerts.entityDisk}</option><option value="pool">{copy.alerts.entityPool}</option></select><small>{copy.alerts.selectorHelp}</small></label><label>{copy.alerts.startsAt}<input required id="maintenance-starts-at" name="maintenanceStartsAt" type="datetime-local" value={maintenanceForm.startsAt} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, startsAt: event.target.value })} /></label><label>{copy.alerts.endsAt}<input required id="maintenance-ends-at" name="maintenanceEndsAt" type="datetime-local" value={maintenanceForm.expiresAt} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, expiresAt: event.target.value })} /></label><button className="button" type="submit">{copy.alerts.createControl}</button></form>
    </div>
    {message && <p className="form-message" role="status">{message}</p>}
    <div className="alert-control-lists"><div><h3>{copy.alerts.silenceHistory}</h3>{silences.length === 0 ? <p className="card-copy">{copy.alerts.noControls}</p> : <ul className="inventory-list">{silences.map((item) => <li key={item.id}><span><strong>{item.name}</strong><small>{stateLabel(item.state)} · {item.reason}</small></span>{item.state === 'active' && <button className="button button--secondary" type="button" onClick={() => void revoke('silence', item.id, item.revision)}>{copy.alerts.revoke}</button>}</li>)}</ul>}</div><div><h3>{copy.alerts.maintenanceHistory}</h3>{maintenance.length === 0 ? <p className="card-copy">{copy.alerts.noControls}</p> : <ul className="inventory-list">{maintenance.map((item) => <li key={item.id}><span><strong>{item.name}</strong><small>{stateLabel(item.state)} · {item.reason}</small></span>{item.state === 'active' && <button className="button button--secondary" type="button" onClick={() => void revoke('maintenance', item.id, item.revision)}>{copy.alerts.revoke}</button>}</li>)}</ul>}</div></div>
  </section>;
}
