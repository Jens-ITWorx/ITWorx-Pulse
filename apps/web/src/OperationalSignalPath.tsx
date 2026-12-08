import { useEffect, useMemo, useState } from 'react';

import { copy } from './copy';
import { signalToneRank, type SignalTone } from './overviewSignals';

export type OperationalSignalStage = {
  id: string;
  label: string;
  icon: string;
  tone: SignalTone;
  statusLabel: string;
  primaryLabel: string;
  primaryValue: string;
  secondaryLabel: string;
  secondaryValue: string;
  detail: string;
  route: string;
};

const toneIcon: Record<SignalTone, string> = {
  healthy: '✓',
  attention: '!',
  critical: '×',
  stale: '◷',
  unknown: '?',
};

function initialStage(stages: OperationalSignalStage[]): string {
  return [...stages].sort((left, right) => signalToneRank[left.tone] - signalToneRank[right.tone])[0]?.id ?? '';
}

export function OperationalSignalPath({ stages, onNavigate }: { stages: OperationalSignalStage[]; onNavigate: (route: string) => void }) {
  const preferredStage = useMemo(() => initialStage(stages), [stages]);
  const [selectedID, setSelectedID] = useState(preferredStage);
  const [userSelected, setUserSelected] = useState(false);
  useEffect(() => {
    if (!stages.some((stage) => stage.id === selectedID)) {
      setSelectedID(preferredStage);
      setUserSelected(false);
      return;
    }
    if (!userSelected && selectedID !== preferredStage) setSelectedID(preferredStage);
  }, [preferredStage, selectedID, stages, userSelected]);
  const selected = stages.find((stage) => stage.id === selectedID) ?? stages[0];
  const overall = [...stages].sort((left, right) => signalToneRank[left.tone] - signalToneRank[right.tone])[0];

  return <article className="card data-plane signal-path-panel" aria-labelledby="signal-path-title">
    <div className="card-heading signal-path-heading">
      <div><p className="card-kicker">{copy.overview.signalPathKicker}</p><h2 id="signal-path-title">{copy.overview.signalPathTitle}</h2></div>
      {overall && <span className={'signal-path-overall signal-tone--' + overall.tone}><span aria-hidden="true">{toneIcon[overall.tone]}</span>{overall.statusLabel}</span>}
    </div>
    <p className="signal-path-intro">{copy.overview.signalPathIntro}</p>
    <ol className="signal-path" aria-label={copy.overview.signalPathStages}>
      {stages.map((stage, index) => <li className={'signal-path-stage signal-path-stage--' + stage.tone + (selected?.id === stage.id ? ' signal-path-stage--selected' : '')} data-tone={stage.tone} key={stage.id}>
        <button type="button" aria-pressed={selected?.id === stage.id} aria-label={`${stage.label}: ${stage.statusLabel}. ${stage.primaryLabel}: ${stage.primaryValue}. ${stage.secondaryLabel}: ${stage.secondaryValue}.`} onClick={() => { setSelectedID(stage.id); setUserSelected(true); }}>
          <span className="signal-stage-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
          <span className="signal-stage-icon" aria-hidden="true">{stage.icon}</span>
          <span className="signal-stage-copy"><strong>{stage.label}</strong><small><span aria-hidden="true">{toneIcon[stage.tone]}</span>{stage.statusLabel}</small></span>
          <span className="signal-stage-metric"><small>{stage.primaryLabel}</small><strong>{stage.primaryValue}</strong></span>
        </button>
      </li>)}
    </ol>
    {selected && <section className={'signal-path-inspector signal-path-inspector--' + selected.tone} aria-labelledby="signal-path-selection" aria-live="polite">
      <div className="signal-inspector-state"><span className="signal-inspector-icon" aria-hidden="true">{selected.icon}</span><span><small>{copy.overview.signalPathSelected}</small><strong id="signal-path-selection">{selected.label}</strong></span></div>
      <dl>
        <div><dt>{selected.primaryLabel}</dt><dd>{selected.primaryValue}</dd></div>
        <div><dt>{selected.secondaryLabel}</dt><dd>{selected.secondaryValue}</dd></div>
        <div><dt>{copy.overview.signalPathState}</dt><dd><span className={'signal-state-text signal-tone--' + selected.tone}><span aria-hidden="true">{toneIcon[selected.tone]}</span>{selected.statusLabel}</span></dd></div>
      </dl>
      <p>{selected.detail}</p>
      <button className="button button--secondary signal-path-open" type="button" onClick={() => onNavigate(selected.route)}>{copy.overview.signalPathOpen} {selected.label.toLowerCase()}</button>
    </section>}
    <p className="signal-path-disclaimer">{copy.overview.signalPathDisclaimer}</p>
  </article>;
}
