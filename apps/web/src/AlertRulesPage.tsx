import { useEffect, useMemo, useState } from 'react';
import { copy } from './copy';
import { AlertControlsPanel } from './AlertControlsPanel';
import { AlertOperationsPanel } from './AlertOperationsPanel';
import { queryValue, replaceListQuery } from './listQuery';
import { presentMetric, presentReason, presentStatus, presentUnit } from './presentation';

type InputType = 'metric' | 'entity-status' | 'event' | 'datasource-health';
type Condition = { inputType: InputType; metric?: string; operator: string; threshold: number | string | null; recoveryThreshold?: number | null; aggregation?: string; windowSeconds?: number };
type Rule = {
  id: string; schemaVersion: number; name: string; enabled: boolean; severity: string; scope: Record<string, unknown>;
  condition: Condition; evaluationIntervalSeconds: number; pendingSeconds: number; resolveSeconds: number; cooldownSeconds?: number;
  unknownBehavior: string; groupBy: string[]; suppressWhen: string[]; message: { titleKey: string; bodyKey: string };
  revision: number; currentVersion: number; updatedAt?: string;
};
type DraftRule = Omit<Rule, 'revision' | 'currentVersion' | 'updatedAt'>;
type Preview = { wouldFire: boolean; state: string; reason: string };
type MetricDefinition = { semanticName: string; unit: string; defaultAggregation?: string };

const causes = [
  { value: 'host.unreachable', label: copy.alerts.causeHost },
  { value: 'dns.failure', label: copy.alerts.causeDns },
  { value: 'source.unavailable', label: copy.alerts.causeSource },
];
const orderedOperators = new Set(['>', '>=', '<', '<=']);
const supportedOperators = new Set(['>', '>=', '<', '<=', '==', '!=', 'matches', 'absent']);
const alertSections = ['operations', 'rules', 'controls'] as const;
type AlertSection = typeof alertSections[number];

function newRule(): DraftRule {
  return {
    id: globalThis.crypto?.randomUUID?.() ?? '00000000-0000-4000-8000-000000000000',
    schemaVersion: 1, name: '', enabled: false, severity: 'attention', scope: {},
    condition: { inputType: 'metric', metric: '', operator: '>', threshold: 80, aggregation: 'avg', windowSeconds: 60 },
    evaluationIntervalSeconds: 30, pendingSeconds: 60, resolveSeconds: 120, cooldownSeconds: 300,
    unknownBehavior: 'retain-firing-as-unknown', groupBy: [], suppressWhen: [],
    message: { titleKey: 'alerts.rule.title', bodyKey: 'alerts.rule.body' },
  };
}

export function AlertRulesPage() {
  const [section, setSection] = useState<AlertSection>(() => queryValue('section', alertSections, 'operations') as AlertSection);
  const [rules, setRules] = useState<Rule[]>([]);
  const [draft, setDraft] = useState<DraftRule>(newRule);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'unauthorized'>('loading');
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewValue, setPreviewValue] = useState('90');
  const [busy, setBusy] = useState(false);
  const [metrics, setMetrics] = useState<MetricDefinition[]>([]);
  const [metricState, setMetricState] = useState<'loading' | 'ready' | 'error'>('loading');

  const selected = useMemo(() => rules.find((rule) => rule.id === selectedId), [rules, selectedId]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/alert-rules?limit=100', { signal: controller.signal })
      .then((response) => {
        if (response.status === 401 || response.status === 403) { setState('unauthorized'); throw new Error('unauthorized'); }
        if (!response.ok) throw new Error('alert-rules');
        return response.json() as Promise<{ items?: Rule[] }>;
      })
      .then((data) => {
        const items = data.items ?? [];
        setRules(items);
        if (items[0]) { setSelectedId(items[0].id); setDraft(toDraft(items[0])); }
        setState('ready');
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (error instanceof Error && error.message === 'unauthorized') return;
        setState('error');
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    replaceListQuery({ section: section === 'operations' ? '' : section });
  }, [section]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/metrics/catalog', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('metric-catalog');
        return response.json() as Promise<{ metrics?: MetricDefinition[] }>;
      })
      .then((data) => {
        setMetrics((data.metrics ?? []).slice().sort((a, b) => presentMetric(a.semanticName).localeCompare(presentMetric(b.semanticName), 'nl-BE')));
        setMetricState('ready');
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setMetricState('error');
      });
    return () => controller.abort();
  }, []);

  function chooseRule(rule: Rule) {
    setSelectedId(rule.id);
    setDraft(toDraft(rule));
    setPreview(null);
    setMessage('');
  }

  function updateField<K extends keyof DraftRule>(key: K, value: DraftRule[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function updateCondition<K extends keyof Condition>(key: K, value: Condition[K]) {
    setDraft((current) => ({ ...current, condition: { ...current.condition, [key]: value } }));
  }

  function chooseInputType(inputType: InputType) {
    const presets: Record<InputType, Condition> = {
      metric: { inputType, metric: '', operator: '>', threshold: 80, recoveryThreshold: null, aggregation: 'avg', windowSeconds: 60 },
      event: { inputType, operator: '>=', threshold: 3, recoveryThreshold: null, aggregation: 'count', windowSeconds: 900 },
      'entity-status': { inputType, operator: '==', threshold: 'degraded', recoveryThreshold: null, aggregation: 'none', windowSeconds: 60 },
      'datasource-health': { inputType, operator: '==', threshold: 'stale', recoveryThreshold: null, aggregation: 'none', windowSeconds: 120 },
    };
    setDraft((current) => ({ ...current, condition: presets[inputType] }));
  }

  function chooseOperator(operator: string) {
    setDraft((current) => ({
      ...current,
      condition: {
        ...current.condition,
        operator,
        threshold: operator === 'absent' ? null : operator === 'matches' ? String(current.condition.threshold ?? '') : current.condition.threshold,
        recoveryThreshold: orderedOperators.has(operator) ? current.condition.recoveryThreshold : null,
      },
    }));
  }

  function metricByHints(...hints: string[]): MetricDefinition | undefined {
    return metrics.find((metric) => {
      const value = metric.semanticName.toLowerCase();
      return hints.every((hint) => value.includes(hint));
    });
  }

  function applyTemplate(template: 'cpu' | 'storage' | 'service' | 'source' | 'events') {
    setSelectedId(null); setPreview(null); setMessage('');
    const next = newRule();
    if (template === 'cpu') {
      const metric = metricByHints('cpu') ?? metrics.find((item) => item.semanticName.toLowerCase().includes('processor'));
      next.name = 'Hoge CPU-belasting'; next.severity = 'attention'; next.pendingSeconds = 300; next.resolveSeconds = 180;
      next.condition = { inputType: 'metric', metric: metric?.semanticName ?? '', operator: '>', threshold: 85, recoveryThreshold: 75, aggregation: metric?.defaultAggregation ?? 'avg', windowSeconds: 300 };
    } else if (template === 'storage') {
      const metric = metricByHints('storage') ?? metricByHints('capacity') ?? metrics.find((item) => item.semanticName.toLowerCase().includes('utilization'));
      next.name = 'Storagecapaciteit hoog'; next.severity = 'critical'; next.pendingSeconds = 600; next.resolveSeconds = 300;
      next.condition = { inputType: 'metric', metric: metric?.semanticName ?? '', operator: '>', threshold: 90, recoveryThreshold: 85, aggregation: metric?.defaultAggregation ?? 'max', windowSeconds: 600 };
    } else if (template === 'service') {
      next.name = 'Service niet beschikbaar'; next.severity = 'critical'; next.pendingSeconds = 60; next.resolveSeconds = 120;
      next.condition = { inputType: 'entity-status', operator: '==', threshold: 'down', recoveryThreshold: null, aggregation: 'none', windowSeconds: 60 };
    } else if (template === 'source') {
      next.name = 'Databron verouderd'; next.severity = 'degraded'; next.pendingSeconds = 120; next.resolveSeconds = 120;
      next.condition = { inputType: 'datasource-health', operator: '==', threshold: 'stale', recoveryThreshold: null, aggregation: 'none', windowSeconds: 120 };
    } else {
      next.name = 'Herhaalde events'; next.severity = 'attention'; next.pendingSeconds = 0; next.resolveSeconds = 300;
      next.condition = { inputType: 'event', operator: '>=', threshold: 3, recoveryThreshold: null, aggregation: 'count', windowSeconds: 900 };
    }
    setDraft(next);
  }

  async function save() {
    const validation = validateDraft(draft, metrics);
    if (validation) { setMessage(validation); return; }
    setBusy(true); setMessage('');
    try {
      const selectedRule = selectedId ? rules.find((rule) => rule.id === selectedId) : undefined;
      const response = await fetch(selectedRule ? '/api/v1/alert-rules/' + encodeURIComponent(selectedRule.id) : '/api/v1/alert-rules', {
        method: selectedRule ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...(selectedRule ? { 'If-Match': String(selectedRule.revision) } : {}) },
        body: JSON.stringify(draft),
      });
      if (!response.ok) throw new Error(response.status === 409 ? copy.alerts.conflict : copy.alerts.saveError);
      const data = await response.json() as { rule: Rule };
      setRules((current) => selectedRule ? current.map((rule) => rule.id === data.rule.id ? data.rule : rule) : [data.rule, ...current]);
      setSelectedId(data.rule.id);
      setDraft(toDraft(data.rule));
      setMessage(copy.alerts.saved);
    } catch (error) { setMessage(error instanceof Error ? error.message : copy.alerts.saveError); }
    finally { setBusy(false); }
  }

  function toggleCause(value: string, checked: boolean) {
    updateField('suppressWhen', checked
      ? [...new Set([...draft.suppressWhen, value])]
      : draft.suppressWhen.filter((cause) => cause !== value));
  }

  async function toggle(enabled: boolean) {
    if (!selected) return;
    if (!window.confirm(enabled ? copy.alerts.confirmRuleEnable : copy.alerts.confirmRuleDisable)) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/v1/alert-rules/' + encodeURIComponent(selected.id) + '/' + (enabled ? 'enable' : 'disable'), {
        method: 'POST', headers: { 'If-Match': String(selected.revision) },
      });
      if (!response.ok) throw new Error(response.status === 409 ? copy.alerts.conflict : copy.alerts.toggleError);
      const data = await response.json() as { rule: Rule };
      setRules((current) => current.map((rule) => rule.id === data.rule.id ? data.rule : rule));
      setDraft(toDraft(data.rule));
      setMessage(copy.alerts.stateSaved);
    } catch (error) { setMessage(error instanceof Error ? error.message : copy.alerts.toggleError); }
    finally { setBusy(false); }
  }

  async function testPreview() {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/v1/alert-rules/' + encodeURIComponent(draft.id) + '/test', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rule: draft, value: parsePreviewValue(previewValue) }),
      });
      if (!response.ok) throw new Error(copy.alerts.previewError);
      const data = await response.json() as { preview: Preview };
      setPreview(data.preview);
    } catch (error) { setMessage(error instanceof Error ? error.message : copy.alerts.previewError); }
    finally { setBusy(false); }
  }

  if (state === 'loading') return <section className="state-page" role="status"><span className="loader" aria-hidden="true" /><h1>{copy.alerts.loading}</h1></section>;
  if (state === 'unauthorized') return <section className="state-page" role="alert"><span className="state-icon" aria-hidden="true">!</span><h1>{copy.alerts.unauthorizedTitle}</h1><p>{copy.alerts.unauthorizedDetail}</p></section>;
  if (state === 'error') return <section className="state-page" role="alert"><span className="state-icon" aria-hidden="true">×</span><h1>{copy.alerts.errorTitle}</h1><p>{copy.alerts.errorDetail}</p></section>;

  return <><header className="page-intro"><p className="eyebrow">{copy.alerts.eyebrow}</p><h1>{copy.alerts.title}</h1><p className="intro">{copy.alerts.intro}</p></header>
    <nav className="alert-section-nav" aria-label={copy.alerts.sectionNavigation}>
      <button type="button" aria-current={section === 'operations' ? 'page' : undefined} onClick={() => setSection('operations')}><span>{copy.alerts.sectionOperations}</span><small>{copy.alerts.sectionOperationsDetail}</small></button>
      <button type="button" aria-current={section === 'rules' ? 'page' : undefined} onClick={() => setSection('rules')}><span>{copy.alerts.sectionRules}</span><small>{copy.alerts.sectionRulesDetail}</small></button>
      <button type="button" aria-current={section === 'controls' ? 'page' : undefined} onClick={() => setSection('controls')}><span>{copy.alerts.sectionControls}</span><small>{copy.alerts.sectionControlsDetail}</small></button>
    </nav>
    {section === 'operations' && <AlertOperationsPanel />}
    {section === 'rules' && <section className="alert-layout">
      <div className="card" aria-labelledby="alert-rules-title">
        <div className="card-heading"><div><p className="card-kicker">{copy.alerts.rules}</p><h2 id="alert-rules-title">{copy.alerts.ruleList}</h2></div><button className="button button--secondary" type="button" onClick={() => { setSelectedId(null); setDraft(newRule()); setPreview(null); }}>{copy.alerts.newRule}</button></div>
        {rules.length === 0 ? <p className="card-copy">{copy.alerts.noRules}</p> : <ul className="inventory-list">{rules.map((rule) => <li key={rule.id}><button className="alert-rule-button" type="button" onClick={() => chooseRule(rule)}><strong>{rule.name || copy.alerts.unnamed}</strong><small>{presentStatus(rule.severity)} · v{rule.currentVersion} · {rule.enabled ? copy.alerts.enabled : copy.alerts.disabled}</small></button><span className={rule.enabled ? 'rule-state rule-state--enabled' : 'rule-state'}>{rule.enabled ? copy.alerts.enabled : copy.alerts.disabled}</span></li>)}</ul>}
      </div>
      <div className="card" aria-labelledby="alert-editor-title">
        <div className="card-heading"><div><p className="card-kicker">{copy.alerts.editor}</p><h2 id="alert-editor-title">{selected ? copy.alerts.editRule : copy.alerts.createRule}</h2></div>{selected && <span className="status-badge status-badge--ready">v{selected.currentVersion}</span>}</div>
        {!selected && <section className="alert-template-assistant" aria-label="Regelassistent"><div><p className="card-kicker">Snel starten</p><h3>Kies een veilige basisregel</h3><p className="card-copy">De template vult alleen de regelconfiguratie in. Controleer metric, scope en drempels vóór opslaan.</p></div><div className="alert-template-grid"><button type="button" onClick={() => applyTemplate('cpu')}><strong>CPU hoog</strong><small>&gt; 85% gedurende 5 min</small></button><button type="button" onClick={() => applyTemplate('storage')}><strong>Storage bijna vol</strong><small>&gt; 90% gedurende 10 min</small></button><button type="button" onClick={() => applyTemplate('service')}><strong>Service down</strong><small>Down gedurende 1 min</small></button><button type="button" onClick={() => applyTemplate('source')}><strong>Bron stale</strong><small>Telemetrie 2 min verouderd</small></button><button type="button" onClick={() => applyTemplate('events')}><strong>Event burst</strong><small>3+ events in 15 min</small></button></div></section>}
        <ol className="alert-editor-steps" aria-label="Regelstappen"><li><strong>1</strong><span>Signaal</span></li><li><strong>2</strong><span>Voorwaarde</span></li><li><strong>3</strong><span>Timing</span></li><li><strong>4</strong><span>Veiligheid</span></li><li><strong>5</strong><span>Preview</span></li></ol>
        <div className="form-grid">
          <label>{copy.alerts.name}<input autoComplete="off" id="alert-rule-name" name="name" value={draft.name} onChange={(event) => updateField('name', event.target.value)} maxLength={160} /></label>
          <label>{copy.alerts.severity}<select id="alert-rule-severity" name="severity" value={draft.severity} onChange={(event) => updateField('severity', event.target.value)}><option value="attention">{copy.presentation.status.attention}</option><option value="degraded">{copy.presentation.status.degraded}</option><option value="critical">{copy.presentation.status.critical}</option></select></label>
          <label className="form-grid__wide">{copy.alerts.inputType}<select id="alert-rule-input-type" name="inputType" value={draft.condition.inputType} onChange={(event) => chooseInputType(event.target.value as InputType)}><option value="metric">{copy.alerts.inputMetric}</option><option value="event">{copy.alerts.inputEvent}</option><option value="entity-status">{copy.alerts.inputEntityStatus}</option><option value="datasource-health">{copy.alerts.inputDatasourceHealth}</option></select><small>{copy.alerts.inputTypeHelp}</small></label>
          {draft.condition.inputType === 'metric' && <label className="form-grid__wide">{copy.alerts.metric}<select required id="alert-rule-metric" name="metric" value={draft.condition.metric ?? ''} disabled={metricState !== 'ready'} onChange={(event) => { const metric = metrics.find((item) => item.semanticName === event.target.value); updateCondition('metric', event.target.value); if (metric?.defaultAggregation) updateCondition('aggregation', metric.defaultAggregation); }}><option value="">{metricState === 'loading' ? copy.alerts.metricLoading : metricState === 'error' ? copy.alerts.metricUnavailable : copy.alerts.chooseMetric}</option>{metrics.map((metric) => <option key={metric.semanticName} value={metric.semanticName}>{presentMetric(metric.semanticName)} ({presentUnit(metric.unit)})</option>)}</select><small>{copy.alerts.metricHelp}</small></label>}
          <label>{copy.alerts.operator}<select id="alert-rule-operator" name="operator" value={draft.condition.operator} onChange={(event) => chooseOperator(event.target.value)}><option value=">">{copy.alerts.greaterThan}</option><option value=">=">{copy.alerts.greaterThanOrEqual}</option><option value="<">{copy.alerts.lessThan}</option><option value="<=">{copy.alerts.lessThanOrEqual}</option><option value="==">{copy.alerts.equalTo}</option><option value="!=">{copy.alerts.notEqualTo}</option><option value="matches">{copy.alerts.matches}</option><option value="absent">{copy.alerts.absent}</option></select></label>
          <label>{copy.alerts.threshold}<input autoComplete="off" id="alert-rule-threshold" name="threshold" type={draft.condition.inputType === 'metric' || orderedOperators.has(draft.condition.operator) ? 'number' : 'text'} disabled={draft.condition.operator === 'absent'} value={String(draft.condition.threshold ?? '')} onChange={(event) => updateCondition('threshold', event.target.type === 'number' ? Number(event.target.value) : event.target.value)} /></label>{orderedOperators.has(draft.condition.operator) && <label>{copy.alerts.recoveryThreshold}<input autoComplete="off" id="alert-rule-recovery-threshold" name="recoveryThreshold" type="number" value={String(draft.condition.recoveryThreshold ?? '')} onChange={(event) => updateCondition('recoveryThreshold', event.target.value === '' ? null : Number(event.target.value))} /><small>{copy.alerts.recoveryThresholdHelp}</small></label>}
          <label>{copy.alerts.interval}<input autoComplete="off" id="alert-rule-interval" name="evaluationIntervalSeconds" type="number" min={5} max={3600} value={draft.evaluationIntervalSeconds} onChange={(event) => updateField('evaluationIntervalSeconds', Number(event.target.value))} /></label>
          <label>{copy.alerts.pending}<input autoComplete="off" id="alert-rule-pending" name="pendingSeconds" type="number" min={0} value={draft.pendingSeconds} onChange={(event) => updateField('pendingSeconds', Number(event.target.value))} /></label>
          <label>{copy.alerts.resolve}<input autoComplete="off" id="alert-rule-resolve" name="resolveSeconds" type="number" min={0} value={draft.resolveSeconds} onChange={(event) => updateField('resolveSeconds', Number(event.target.value))} /></label><label>{copy.alerts.cooldown}<input autoComplete="off" id="alert-rule-cooldown" name="cooldownSeconds" type="number" min={0} value={draft.cooldownSeconds ?? 0} onChange={(event) => updateField('cooldownSeconds', Number(event.target.value))} /><small>{copy.alerts.cooldownHelp}</small></label>
          <fieldset className="form-grid__wide guided-options"><legend>{copy.alerts.suppressWhen}</legend>{causes.map((cause) => <label key={cause.value}><input type="checkbox" checked={draft.suppressWhen.includes(cause.value)} onChange={(event) => toggleCause(cause.value, event.target.checked)} />{cause.label}</label>)}<small>{copy.alerts.suppressWhenHelp}</small></fieldset>
          <label>{copy.alerts.unknownBehavior}<select id="alert-rule-unknown-behavior" name="unknownBehavior" value={draft.unknownBehavior} onChange={(event) => updateField('unknownBehavior', event.target.value)}><option value="retain-firing-as-unknown">{copy.alerts.unknownRetain}</option><option value="become-unknown">{copy.alerts.unknownBecome}</option><option value="ignore-short-gap">{copy.alerts.unknownIgnore}</option></select></label>
          <details className="form-grid__wide technical-details"><summary>{copy.alerts.technicalDetails}</summary><dl><div><dt>{copy.alerts.titleKey}</dt><dd><code>{draft.message.titleKey}</code></dd></div><div><dt>{copy.alerts.bodyKey}</dt><dd><code>{draft.message.bodyKey}</code></dd></div>{draft.suppressWhen.map((cause) => <div key={cause}><dt>{copy.alerts.suppressWhen}</dt><dd><code>{cause}</code></dd></div>)}</dl></details>
        </div>
        <div className="detail-actions"><button className="button" type="button" disabled={busy || (draft.condition.inputType === 'metric' && metricState !== 'ready') || Boolean(validateDraft(draft, metrics))} onClick={() => void save()}>{copy.alerts.save}</button>{selected && <button className="button button--secondary" type="button" disabled={busy} onClick={() => void toggle(!selected.enabled)}>{selected.enabled ? copy.alerts.disable : copy.alerts.enable}</button>}</div>
        {message && <p className="form-message" role="status">{message}</p>}
        <div className="preview-panel"><div className="card-heading"><div><p className="card-kicker">{copy.alerts.preview}</p><h3>{copy.alerts.previewTitle}</h3></div></div><p className="card-copy">{copy.alerts.previewDetail}</p><label>{copy.alerts.sampleValue}<input autoComplete="off" id="alert-rule-preview-value" name="previewValue" type={draft.condition.inputType === 'metric' || orderedOperators.has(draft.condition.operator) ? 'number' : 'text'} value={previewValue} onChange={(event) => setPreviewValue(event.target.value)} /></label><button className="button button--secondary" type="button" disabled={busy || Boolean(validateDraft(draft, metrics))} onClick={() => void testPreview()}>{copy.alerts.runPreview}</button>{preview && <div className={'preview-result alert-preview-outcome' + (preview.wouldFire ? ' alert-preview-outcome--fire' : '')} role="status"><strong>{preview.wouldFire ? 'Deze voorbeeldwaarde zou de regel activeren.' : 'Deze voorbeeldwaarde activeert de regel niet.'}</strong><span>{presentStatus(preview.state)} · {presentReason(preview.reason)}</span></div>}</div>
      </div>
    </section>}
    {section === 'controls' && <AlertControlsPanel />}
  </>;
}

function toDraft(rule: Rule): DraftRule {
  const { revision: _revision, currentVersion: _version, updatedAt: _updatedAt, ...draft } = rule;
  return { ...draft, cooldownSeconds: rule.cooldownSeconds ?? 0, condition: { ...draft.condition, recoveryThreshold: rule.condition.recoveryThreshold ?? null } };
}

export function validateDraft(draft: DraftRule, metrics: MetricDefinition[]): string {
  if (!draft.name.trim()) return copy.alerts.invalidName;
  if (draft.condition.inputType === 'metric' && (!draft.condition.metric || !metrics.some((metric) => metric.semanticName === draft.condition.metric))) return copy.alerts.invalidMetric;
  if (draft.condition.inputType !== 'metric' && draft.condition.metric) return copy.alerts.invalidMetric;
  if (!supportedOperators.has(draft.condition.operator)) return copy.alerts.invalidThreshold;
  const threshold = draft.condition.threshold;
  if (draft.condition.operator === 'absent' ? threshold !== null : orderedOperators.has(draft.condition.operator) ? typeof threshold !== 'number' || !Number.isFinite(threshold) : (typeof threshold !== 'number' || !Number.isFinite(threshold)) && (typeof threshold !== 'string' || !threshold.trim() || threshold.length > 160)) return copy.alerts.invalidThreshold;
  if (draft.condition.operator === 'matches') {
    try { new RegExp(String(threshold)); } catch { return copy.alerts.invalidThreshold; }
  }
  const recovery = draft.condition.recoveryThreshold;
  if (recovery != null && (typeof threshold !== 'number' || !Number.isFinite(recovery) || !orderedOperators.has(draft.condition.operator) || ((draft.condition.operator === '>' || draft.condition.operator === '>=') && recovery >= threshold) || ((draft.condition.operator === '<' || draft.condition.operator === '<=') && recovery <= threshold))) return copy.alerts.invalidThreshold;
  const times = [draft.evaluationIntervalSeconds, draft.pendingSeconds, draft.resolveSeconds, draft.cooldownSeconds ?? 0];
  if (draft.evaluationIntervalSeconds < 5 || draft.evaluationIntervalSeconds > 3600 || times.some((value) => !Number.isInteger(value) || value < 0 || value > 2_592_000)) return copy.alerts.invalidTiming;
  return '';
}

function parsePreviewValue(value: string): number | string {
  const numeric = Number(value);
  return value.trim() !== '' && Number.isFinite(numeric) ? numeric : value;
}
