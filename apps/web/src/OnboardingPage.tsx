import { useEffect, useState } from 'react';
import { copy } from './copy';
import { componentStatus, useSystemStatus } from './systemStatus';

type Capability = { id: string; state: string; detail: string };
type OnboardingStatus = { state: { completed: boolean; step: string; dashboardChoice?: string; rulesChoice?: string; dashboardId?: string; rulesReady: boolean }; capabilities: Capability[]; resume: boolean };

function capabilityLabel(state: string): string {
  if (state === 'ready' || state === 'configured' || state === 'development') return copy.onboarding.ready;
  if (state === 'incomplete' || state === 'not-ready') return copy.onboarding.action;
  return copy.onboarding.unknown;
}

export function OnboardingPage() {
  const runtime = useSystemStatus();
  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [dashboard, setDashboard] = useState('default');
  const [rules, setRules] = useState('default');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [reconfigure, setReconfigure] = useState(false);

  const load = (signal?: AbortSignal) => {
    setState('loading');
    fetch('/api/v1/onboarding', { signal }).then((response) => { if (!response.ok) throw new Error('onboarding'); return response.json() as Promise<OnboardingStatus>; }).then((data) => {
      setStatus(data); setDashboard(data.state.dashboardChoice || 'default'); setRules(data.state.rulesChoice || 'default'); setState('ready');
    }).catch((error: unknown) => { if (error instanceof DOMException && error.name === 'AbortError') return; setState('error'); });
  };
  useEffect(() => { const controller = new AbortController(); load(controller.signal); return () => controller.abort(); }, []);

  const complete = async () => {
    if (status?.state.completed && !window.confirm(copy.onboarding.confirmReconfigure)) return;
    setSaving(true); setMessage('');
    try {
      const response = await fetch('/api/v1/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dashboard, rules }) });
      if (!response.ok) throw new Error(response.status === 403 ? 'admin' : 'save');
      setStatus(await response.json() as OnboardingStatus);
      setReconfigure(false);
      setMessage(copy.onboarding.saved);
    } catch (error) { setMessage(error instanceof Error && error.message === 'admin' ? copy.onboarding.adminRequired : copy.onboarding.saveError); } finally { setSaving(false); }
  };

  if (state === 'loading') return <section className="state-page" role="status"><span className="loader" aria-hidden="true" /><h1>{copy.onboarding.loading}</h1></section>;
  if (state === 'error' || !status) return <section className="state-page" role="alert"><span className="state-icon" aria-hidden="true">×</span><h1>{copy.onboarding.errorTitle}</h1><p>{copy.onboarding.errorDetail}</p><button className="button" type="button" onClick={() => load()}>{copy.onboarding.retry}</button></section>;

  const capabilities = status.capabilities.map((capability) => {
    if (capability.id !== 'prometheus' && capability.id !== 'unraid') return capability;
    const observed = componentStatus(runtime.status, capability.id);
    if (!observed || observed.state !== 'healthy') return capability;
    return { ...capability, state: 'ready', detail: copy.onboarding.runtimeReady };
  });
  return <><header className="page-intro"><p className="eyebrow">{copy.onboarding.eyebrow}</p><h1>{copy.onboarding.title}</h1><p className="intro">{status.state.completed ? copy.onboarding.completedIntro : status.resume ? copy.onboarding.resumeIntro : copy.onboarding.intro}</p></header><section className="onboarding-grid" aria-label={copy.onboarding.capabilities}>
    <article className="card onboarding-card"><div className="card-heading"><div><p className="card-kicker">{copy.onboarding.capabilities}</p><h2>{copy.onboarding.readiness}</h2></div><span className="status-badge status-badge--unknown"><span className="status-icon" aria-hidden="true">?</span>{status.state.completed ? copy.onboarding.completed : copy.onboarding.inProgress}</span></div><ul className="onboarding-capabilities">{capabilities.map((capability) => <li key={capability.id}><span><strong>{copy.onboarding.capabilityNames[capability.id as keyof typeof copy.onboarding.capabilityNames] ?? capability.id}</strong><small>{capability.detail}</small></span><span className={'onboarding-state onboarding-state--' + capability.state}>{capabilityLabel(capability.state)}</span></li>)}</ul></article>
    {status.state.completed && !reconfigure ? <article className="card onboarding-card onboarding-complete"><p className="card-kicker">{copy.onboarding.completedSummary}</p><h2>{copy.onboarding.configurationActive}</h2><p className="card-copy">{copy.onboarding.configurationActiveDetail}</p><dl className="onboarding-summary"><div><dt>{copy.onboarding.dashboardChoice}</dt><dd>{dashboard === 'default' ? copy.onboarding.dashboardInstalled : copy.onboarding.skipped}</dd></div><div><dt>{copy.onboarding.rulesChoice}</dt><dd>{rules === 'default' ? copy.onboarding.rulesInstalled : copy.onboarding.skipped}</dd></div></dl><p className="onboarding-safe-note">{copy.onboarding.reconfigureNote}</p><button className="button button--secondary" type="button" onClick={() => { setMessage(''); setReconfigure(true); }}>{copy.onboarding.reconfigure}</button>{message && <p className="form-message" role="status">{message}</p>}</article> : <article className="card onboarding-card"><p className="card-kicker">{status.state.completed ? copy.onboarding.reconfigure : copy.onboarding.choices}</p><h2>{copy.onboarding.defaultsTitle}</h2><p className="card-copy">{copy.onboarding.defaultsIntro}</p><fieldset className="onboarding-choice"><legend>{copy.onboarding.dashboardChoice}</legend><label><input type="radio" name="dashboard" value="default" checked={dashboard === 'default'} onChange={() => setDashboard('default')} /> {copy.onboarding.installDefault}</label><label><input type="radio" name="dashboard" value="skip" checked={dashboard === 'skip'} onChange={() => setDashboard('skip')} /> {copy.onboarding.skip}</label></fieldset><fieldset className="onboarding-choice"><legend>{copy.onboarding.rulesChoice}</legend><label><input type="radio" name="rules" value="default" checked={rules === 'default'} onChange={() => setRules('default')} /> {copy.onboarding.keepDefaults}</label><label><input type="radio" name="rules" value="skip" checked={rules === 'skip'} onChange={() => setRules('skip')} /> {copy.onboarding.skip}</label></fieldset><p className="onboarding-safe-note">{copy.onboarding.safeNote}</p><div className="detail-actions"><button className="button" type="button" disabled={saving} onClick={() => void complete()}>{saving ? copy.onboarding.saving : status.state.completed ? copy.onboarding.saveReconfiguration : copy.onboarding.complete}</button>{status.state.completed && <button className="button button--secondary" type="button" disabled={saving} onClick={() => setReconfigure(false)}>{copy.onboarding.cancel}</button>}</div>{message && <p className="form-message" role="status">{message}</p>}</article>}
  </section></>;
}
