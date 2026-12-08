import { useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { copy } from './copy';
import { WidgetConfigDrawer, type PreviewResult, type ValidationErrors } from './WidgetConfigDrawer';
import { DashboardVariablesEditor, validateVariables, type DashboardVariable } from './DashboardVariablesEditor';
import { DashboardTransfer } from './DashboardTransfer';
import { movePlacement, normalizePlacement, overlaps, resizePlacement, resolvePlacement, spatialColumns, spatialStyle, type SpatialPlacement, type SpatialViewport } from './dashboardSpatial';
import { isWidgetType, widgetLabel, widgetTypes } from './widgetCatalog';

export type RecordValue = Record<string, unknown>;
export type EditorWidget = { id: string; type: string; title: string; description?: string; data?: RecordValue; visualization?: RecordValue; behavior?: RecordValue; layouts?: RecordValue };
type EditorProps = { dashboardId: string; revision: number; document: RecordValue; onExit: () => void; onSaved: (revision: number, document: RecordValue) => void };

const shell = copy.editor.shell;
const cardCopy = copy.editor.card;
const messages = copy.editor.messages;
const validation = copy.editor.validation;
const widgetTypeCopy = copy.editor.widgetTypes;

export const types: string[] = [...widgetTypes];
export const labels: Record<string, string> = Object.fromEntries(widgetTypes.map((type) => [type, widgetLabel(type)]));

const widgetGroups = [
  { id: 'metrics', label: 'Metrics', types: ['stat', 'gauge', 'timeseries', 'query-inspector'] },
  { id: 'operations', label: 'Operations', types: ['status-grid', 'ranked-list', 'table', 'alert-summary', 'event-timeline'] },
  { id: 'infrastructure', label: 'Infrastructure', types: ['storage-map', 'service-matrix', 'topology', 'heatmap'] },
  { id: 'content', label: 'Content', types: ['text'] },
] as const;
const widgetGlyphs: Record<string, string> = {
  stat: '12', gauge: '◔', timeseries: '⌁', 'query-inspector': '⌕', 'status-grid': '▦',
  'ranked-list': '≣', table: '▤', 'alert-summary': '!', 'event-timeline': '⋮',
  'storage-map': '◫', 'service-matrix': '◇', topology: '⌬', heatmap: '▦', text: 'T',
};
const sourceTypes = ['semantic-metric', 'inventory', 'events', 'alerts', 'incidents', 'text'];
const ranges = ['live', '15m', '1h', '6h', '24h', '7d', '30d'];
const aggregations = ['avg', 'min', 'max', 'sum', 'last'];
type Viewport = SpatialViewport;
const viewports: Viewport[] = ['desktop', 'tablet', 'mobile', 'wallboard'];
const viewportLabels: Record<Viewport, string> = { desktop: copy.editor.viewports.desktop, tablet: copy.editor.viewports.tablet, mobile: copy.editor.viewports.mobile, wallboard: copy.editor.viewports.wallboard };

function read<T>(value: RecordValue | undefined, name: string): T | undefined {
  if (!value) return undefined;
  const upper = name.charAt(0).toUpperCase() + name.slice(1);
  return (value[name] ?? value[upper] ?? value[name.toUpperCase()]) as T | undefined;
}
function copyWidget(value: EditorWidget): EditorWidget { return JSON.parse(JSON.stringify(value)) as EditorWidget; }
function widgetId(): string { return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'widget-' + Date.now().toString(36); }
function layout(widget: EditorWidget, viewport: Viewport = 'desktop'): SpatialPlacement {
  const layouts = widget.layouts ?? {};
  const fallback = read<RecordValue>(layouts, 'desktop') ?? {};
  return normalizePlacement({ ...fallback, ...(read<RecordValue>(layouts, viewport) ?? {}) }, viewport);
}
function withLayout(widget: EditorWidget, viewport: Viewport, nextLayout: SpatialPlacement): EditorWidget {
  return { ...widget, layouts: { ...(widget.layouts ?? {}), [viewport]: normalizePlacement(nextLayout as unknown as RecordValue, viewport) } };
}
function layoutWidth(widget: EditorWidget, viewport: Viewport): number {
  return layout(widget, viewport).w;
}
function normalizeWidget(widget: EditorWidget, index: number): EditorWidget {
  const base = { x: 0, y: index * 4, w: widget.type === 'timeseries' ? 9 : 6, h: 4, visible: true };
  const layouts = widget.layouts ?? {};
  const desktop = normalizePlacement({ ...base, ...(read<RecordValue>(layouts, 'desktop') ?? {}) }, 'desktop');
  const tablet = normalizePlacement({ ...desktop, ...(read<RecordValue>(layouts, 'tablet') ?? {}) }, 'tablet');
  const mobile = normalizePlacement({ ...desktop, ...(read<RecordValue>(layouts, 'mobile') ?? {}) }, 'mobile');
  const wallboard = normalizePlacement({ ...desktop, ...(read<RecordValue>(layouts, 'wallboard') ?? {}) }, 'wallboard');
  return { ...widget, data: { sourceType: 'inventory', limit: 100, ...(widget.data ?? {}) }, visualization: { decimals: 0, thresholds: [], ...(widget.visualization ?? {}) }, behavior: { locked: false, hidden: false, liveIntervalSeconds: 30, ...(widget.behavior ?? {}) }, layouts: { desktop, tablet, mobile, wallboard } };
}
function newWidget(type: string, index: number): EditorWidget {
  const baseLayout = { x: 0, y: index * 4, w: type === 'timeseries' ? 9 : 6, h: 4, visible: true };
  return { id: widgetId(), type, title: labels[type] ?? widgetTypeCopy.newWidget, data: { sourceType: type === 'text' ? 'text' : 'inventory', limit: 100 }, visualization: { decimals: 0, thresholds: [] }, behavior: { locked: false, hidden: false, hideWhenEmpty: false, showOnlyOnProblem: false, liveIntervalSeconds: 30 }, layouts: { desktop: baseLayout, tablet: baseLayout, mobile: { ...baseLayout, w: 1 }, wallboard: baseLayout } };
}

function normalizeWidgets(widgets: EditorWidget[]): EditorWidget[] {
  const normalized = widgets.map((widget, index) => normalizeWidget(copyWidget(widget), index));
  for (const viewport of viewports) {
    const placed: Array<{ id: string; placement: SpatialPlacement }> = [];
    for (let index = 0; index < normalized.length; index += 1) {
      const current = layout(normalized[index], viewport);
      const next = viewport === 'mobile' ? current : resolvePlacement(current, placed, viewport);
      normalized[index] = withLayout(normalized[index], viewport, next);
      placed.push({ id: normalized[index].id, placement: next });
    }
  }
  return normalized;
}

export function validateDashboardLayouts(widgets: EditorWidget[]): boolean {
  for (const viewport of viewports.filter((value) => value !== 'mobile')) {
    const visible = widgets.map((widget) => ({ id: widget.id, placement: layout(widget, viewport) })).filter((item) => item.placement.visible !== false);
    if (visible.some((item, index) => visible.slice(index + 1).some((other) => overlaps(item.placement, other.placement)))) return false;
  }
  return true;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
export function validateWidget(widget: EditorWidget): ValidationErrors {
  const errors: ValidationErrors = {};
  if (!widget.id.trim()) errors.id = validation.idRequired;
  if (!isWidgetType(widget.type)) errors.type = validation.typeUnsupported;
  if (!widget.title.trim()) errors.title = validation.titleRequired;
  if (widget.title.length > 120) errors.title = validation.titleTooLong;
  const data = widget.data ?? {};
  const source = typeof data.sourceType === 'string' ? data.sourceType : '';
  if (!sourceTypes.includes(source)) errors['data.sourceType'] = validation.sourceUnsupported;
  if (source === 'semantic-metric') {
    const metric = typeof data.metric === 'string' ? data.metric.trim() : '';
    if (!metric) errors['data.metric'] = validation.metricRequired;
    if (/promql|query=/i.test(metric)) errors['data.metric'] = validation.metricNoPromql;
  }
  if (typeof data.range === 'string' && data.range && !ranges.includes(data.range) && !data.range.startsWith('$')) errors['data.range'] = validation.rangeUnsupported;
  if (typeof data.aggregation === 'string' && data.aggregation && !aggregations.includes(data.aggregation)) errors['data.aggregation'] = validation.aggregationUnsupported;
  const limit = numberValue(data.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) errors['data.limit'] = validation.limitRange;
  const visualization = widget.visualization ?? {};
  const decimals = numberValue(visualization.decimals);
  if (decimals !== undefined && (!Number.isInteger(decimals) || decimals < 0 || decimals > 6)) errors['visualization.decimals'] = validation.decimalsRange;
  const minimum = numberValue(visualization.min);
  const maximum = numberValue(visualization.max);
  if (minimum !== undefined && maximum !== undefined && minimum > maximum) errors['visualization.max'] = validation.maxBelowMin;
  const thresholds = Array.isArray(visualization.thresholds) ? visualization.thresholds as Array<Record<string, unknown>> : [];
  if (thresholds.length > 10 || thresholds.some((threshold) => numberValue(threshold.value) === undefined || typeof threshold.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(threshold.color))) errors['visualization.thresholds'] = validation.thresholdsInvalid;
  const behavior = widget.behavior ?? {};
  const link = behavior.link;
  if (typeof link === 'string' && link !== '' && (link.length > 1000 || !link.startsWith('/') || link.startsWith('//') || /[\u0000-\u001f]/.test(link))) errors['behavior.link'] = validation.linkInvalid;
  const interval = numberValue(behavior.liveIntervalSeconds);
  if (interval !== undefined && (!Number.isInteger(interval) || interval < 1 || interval > 300)) errors['behavior.liveIntervalSeconds'] = validation.intervalRange;
  return errors;
}

export function DashboardEditor({ dashboardId, revision, document, onExit, onSaved }: EditorProps) {
  const initial = (read<unknown[]>(document, 'widgets') ?? []) as EditorWidget[];
  const initialVariables = (read<unknown[]>(document, 'variables') ?? []) as DashboardVariable[];
  const normalizedInitial = normalizeWidgets(initial);
  const [draft, setDraft] = useState<EditorWidget[]>(normalizedInitial);
  const [variables, setVariables] = useState<DashboardVariable[]>(initialVariables.map((variable) => ({ ...variable, options: variable.options ? [...variable.options] : undefined })));
  const [history, setHistory] = useState<EditorWidget[][]>([]);
  const [future, setFuture] = useState<EditorWidget[][]>([]);
  const [savedSnapshot, setSavedSnapshot] = useState(() => JSON.stringify({ widgets: normalizedInitial, variables: initialVariables }));
  const [confirmExit, setConfirmExit] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [selected, setSelected] = useState<string | null>(initial[0]?.id ?? null);
  const [activeViewport, setActiveViewport] = useState<Viewport>(() => window.innerWidth <= 700 ? 'mobile' : 'desktop');
  const [dragged, setDragged] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewFor, setPreviewFor] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState('loading');
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const resize = useRef<{ id: string; x: number; y: number; placement: SpatialPlacement } | null>(null);
  const drag = useRef<{ id: string; x: number; y: number; placement: SpatialPlacement } | null>(null);

  const update = (id: string, change: (widget: EditorWidget) => EditorWidget) => applyDraft((items) => items.map((item) => item.id === id ? change(item) : item));
  const selectedWidget = draft.find((item) => item.id === selected);
  const dirty = JSON.stringify({ widgets: draft, variables }) !== savedSnapshot;
  const applyDraft = (change: (items: EditorWidget[]) => EditorWidget[]): void => setDraft((items) => {
    const next = change(items);
    if (next === items) return items;
    setHistory((entries) => [...entries, items.map(copyWidget)].slice(-50));
    setFuture([]);
    return next;
  });
  const mutateWidgetPlacement = (id: string, change: (current: SpatialPlacement, others: Array<{ id: string; placement: SpatialPlacement }>) => SpatialPlacement) => applyDraft((items) => {
    const target = items.find((item) => item.id === id);
    if (!target || read<boolean>(target.behavior, 'locked')) return items;
    const others = items.filter((item) => item.id !== id).map((item) => ({ id: item.id, placement: layout(item, activeViewport) }));
    const next = change(layout(target, activeViewport), others);
    return items.map((item) => item.id === id ? withLayout(item, activeViewport, next) : item);
  });
  const selectedErrors = selectedWidget ? validateWidget(selectedWidget) : {};
  const updateSelected = (next: EditorWidget) => { setPreview(null); setPreviewFor(null); setPreviewError(''); if (selected) update(selected, () => next); };
  const move = (id: string, direction: -1 | 1) => applyDraft((items) => {
    const index = items.findIndex((item) => item.id === id);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= items.length || read<boolean>(items[index].behavior, 'locked')) return items;
    const copy = [...items]; const [item] = copy.splice(index, 1); copy.splice(next, 0, item); return copy;
  });
  const onWidgetPointerDown = (event: ReactPointerEvent<HTMLElement>, id: string, locked: boolean) => {
    if (locked || (event.target as HTMLElement).closest('button, input, select, textarea')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const widget = draft.find((item) => item.id === id);
    if (!widget) return;
    drag.current = { id, x: event.clientX, y: event.clientY, placement: layout(widget, activeViewport) };
    setDragged(id);
  };
  const onWidgetPointerMove = (event: ReactPointerEvent<HTMLElement>, id: string) => {
    const active = drag.current;
    if (!active || active.id !== id) return;
    const deltaY = event.clientY - active.y;
    if (activeViewport === 'mobile') {
      if (Math.abs(deltaY) < 28) return;
      move(id, deltaY > 0 ? 1 : -1);
      drag.current = { ...active, x: event.clientX, y: event.clientY };
      return;
    }
    const grid = event.currentTarget.parentElement?.getBoundingClientRect();
    const columnWidth = grid ? grid.width / spatialColumns[activeViewport] : 48;
    const dx = Math.round((event.clientX - active.x) / Math.max(24, columnWidth));
    const dy = Math.round(deltaY / 48);
    if (dx === 0 && dy === 0) return;
    mutateWidgetPlacement(id, (current, others) => movePlacement(current, dx, dy, others, activeViewport));
    drag.current = { id, x: event.clientX, y: event.clientY, placement: { ...active.placement, x: active.placement.x + dx, y: Math.max(0, active.placement.y + dy) } };
  };
  const onWidgetPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    drag.current = null;
    setDragged(null);
    if (typeof event.currentTarget.hasPointerCapture === 'function' && event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const duplicate = (id: string) => applyDraft((items) => {
    const source = items.find((item) => item.id === id); if (!source) return items;
    const copy = copyWidget(source); copy.id = widgetId(); copy.title = copy.title + widgetTypeCopy.copySuffix; copy.behavior = { ...(copy.behavior ?? {}), locked: false, hidden: false }; return [...items, copy];
  });
  const remove = (id: string) => { applyDraft((items) => items.filter((item) => item.id !== id)); setSelected((value) => value === id ? null : value); };
  const add = (type: string) => { const item = newWidget(type, draft.length); applyDraft((items) => [...items, item]); setSelected(item.id); };
  // Single width mutation used by the pointer handle, the arrow keys and the
  // width field in the configuration drawer, so all three stay in step.
  const setWidgetWidth = (id: string, next: number) => {
    if (!Number.isFinite(next)) return;
    const width = Math.min(spatialColumns[activeViewport], Math.max(1, Math.round(next)));
    mutateWidgetPlacement(id, (current, others) => resolvePlacement({ ...current, w: width }, others, activeViewport));
  };
  const setWidgetLayoutField = (id: string, field: 'x' | 'y' | 'w' | 'h', value: number) => {
    if (!Number.isFinite(value)) return;
    mutateWidgetPlacement(id, (current, others) => resolvePlacement({ ...current, [field]: Math.round(value) }, others, activeViewport));
  };
  const onResizeMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const active = resize.current; if (!active) return;
    const dw = Math.round((event.clientX - active.x) / 48);
    const dh = Math.round((event.clientY - active.y) / 48);
    mutateWidgetPlacement(active.id, (_current, others) => resizePlacement(active.placement, dw, dh, others, activeViewport));
  };
  // Keyboard alternative for the pointer-only resize handle (UX_SPEC 5 and 12).
  const onResizeKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, id: string, current: number) => {
    const max = spatialColumns[activeViewport];
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0 && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    event.stopPropagation();
    setWidgetWidth(id, event.key === 'Home' ? 1 : event.key === 'End' ? max : current + step);
  };
  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory((entries) => entries.slice(0, -1));
    setFuture((entries) => [draft.map(copyWidget), ...entries].slice(0, 50));
    setDraft(previous.map(copyWidget));
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture((entries) => entries.slice(1));
    setHistory((entries) => [...entries, draft.map(copyWidget)].slice(-50));
    setDraft(next.map(copyWidget));
  };
  const requestExit = () => { if (dirty) setConfirmExit(true); else onExit(); };
  const importDocument = (nextDocument: RecordValue) => {
    const importedWidgets = (read<unknown[]>(nextDocument, 'widgets') ?? []) as EditorWidget[];
    const importedVariables = (read<unknown[]>(nextDocument, 'variables') ?? []) as DashboardVariable[];
    setDraft(normalizeWidgets(importedWidgets));
    setVariables(importedVariables);
    setHistory([]); setFuture([]); setMessage(messages.importLoaded);
  };
  const reloadServer = async () => {
    try {
      const response = await fetch('/api/v1/dashboards/' + encodeURIComponent(dashboardId));
      if (!response.ok) throw new Error('reload');
      const data = await response.json() as { version?: RecordValue };
      const serverDocument = read<RecordValue>(data.version, 'document') ?? {};
      const serverWidgets = (read<unknown[]>(serverDocument, 'widgets') ?? []) as EditorWidget[];
      const next = normalizeWidgets(serverWidgets);
      const nextVariables = (read<unknown[]>(serverDocument, 'variables') ?? []) as DashboardVariable[];
      setDraft(next); setVariables(nextVariables); setSavedSnapshot(JSON.stringify({ widgets: next, variables: nextVariables })); setHistory([]); setFuture([]); setConflict(false); setMessage(messages.serverLoaded);
    } catch { setMessage(messages.serverLoadFailed); }
  };
  const previewSelected = async () => {
    if (!selectedWidget || Object.keys(selectedErrors).length > 0) { setPreviewError(messages.previewBlocked); return; }
    setPreviewing(true); setPreviewError('');
    try {
      const response = await fetch('/api/v1/dashboards/' + encodeURIComponent(dashboardId) + '/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ widget: selectedWidget, state: previewState }) });
      const data = await response.json() as { preview?: PreviewResult; detail?: string };
      if (!response.ok || !data.preview) { setPreviewError(data.detail ?? messages.previewFailed); return; }
      setPreview(data.preview); setPreviewFor(selectedWidget.id);
    } catch { setPreviewError(messages.previewFailedConnection); } finally { setPreviewing(false); }
  };
  const save = async () => {
    const invalid = draft.map((widget) => ({ widget, errors: validateWidget(widget) })).find((item) => Object.keys(item.errors).length > 0);
    if (invalid) { setSelected(invalid.widget.id); setMessage(messages.saveBlockedWidgets); return; }
    if (!validateDashboardLayouts(draft)) { setMessage(messages.saveBlockedLayouts); return; }
    if (Object.keys(validateVariables(variables)).length > 0) { setMessage(messages.saveBlockedVariables); return; }
    setSaving(true); setMessage('');
    const body = { ...document, widgets: draft, variables };
    try {
      const response = await fetch('/api/v1/dashboards/' + encodeURIComponent(dashboardId) + '/document', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': String(revision) }, body: JSON.stringify(body) });
      if (!response.ok) { if (response.status === 409) { setConflict(true); setMessage(messages.saveConflict); } else setMessage(messages.saveFailed); return; }
      const data = await response.json() as RecordValue;
      const summary = read<RecordValue>(data, 'dashboard') ?? {};
      setSavedSnapshot(JSON.stringify({ widgets: body.widgets, variables: body.variables })); setConflict(false); onSaved(Number(read(summary, 'revision') ?? revision + 1), body);
    } catch { setMessage(messages.saveFailedConnection); } finally { setSaving(false); }
  };

  return <section className="dashboard-editor" aria-labelledby="dashboard-editor-title">
    <header className="editor-header"><div><p className="eyebrow">{shell.eyebrow}</p><h1 id="dashboard-editor-title">{shell.title}</h1><p className="intro">{shell.intro}</p>{dirty && <p className="editor-dirty" role="status">{shell.dirty}</p>}</div><div className="editor-actions"><button className="button button--secondary" type="button" onClick={undo} disabled={!history.length} aria-label={shell.undo}>{shell.undo}</button><button className="button button--secondary" type="button" onClick={redo} disabled={!future.length} aria-label={shell.redoLabel}>{shell.redo}</button><button className="button button--secondary" type="button" onClick={requestExit}>{shell.cancel}</button><button className="button" type="button" onClick={save} disabled={saving}>{saving ? shell.saving : shell.save}</button></div></header>
    {conflict && <div className="editor-banner editor-banner--conflict" role="alert"><strong>{shell.conflictTitle}</strong><span>{shell.conflictDetail}</span><button className="button button--secondary" type="button" onClick={reloadServer}>{shell.reloadServer}</button></div>}{confirmExit && <div className="editor-banner" role="alert"><strong>{shell.confirmExitTitle}</strong><span>{shell.confirmExitDetail}</span><button className="button button--secondary" type="button" onClick={() => setConfirmExit(false)}>{shell.keepEditing}</button><button className="button button--danger" type="button" onClick={onExit}>{shell.leaveWithoutSaving}</button></div>}<details className="editor-advanced"><summary>{shell.advanced}</summary><DashboardTransfer document={{ ...document, widgets: draft, variables }} onImport={importDocument} /><DashboardVariablesEditor variables={variables} onChange={setVariables} /></details><div className="editor-toolbar" aria-label={shell.library}><label>{shell.layout}<select value={activeViewport} onChange={(event) => setActiveViewport(event.target.value as Viewport)}>{viewports.map((viewport) => <option key={viewport} value={viewport}>{viewportLabels[viewport]}</option>)}</select></label><details className="widget-picker"><summary className="button button--secondary">{shell.addWidget}</summary><div className="widget-picker-panel" aria-label="Widgetbibliotheek">{widgetGroups.map((group) => <section key={group.id}><p className="card-kicker">{group.label}</p><div className="widget-picker-grid">{group.types.map((type) => <button type="button" key={type} onClick={(event) => { add(type); const details = event.currentTarget.closest('details'); if (details) details.open = false; }}><span className="widget-picker-glyph" aria-hidden="true">{widgetGlyphs[type] ?? '□'}</span><span><strong>{labels[type]}</strong><small>{type === 'timeseries' ? 'Trend en historische vergelijking' : type === 'stat' ? 'Eén dominante waarde' : type === 'gauge' ? 'Waarde tegen bereik en drempels' : type === 'status-grid' ? 'Veel statussen in één scan' : type === 'ranked-list' ? 'Gesorteerde operationele lijst' : type === 'alert-summary' ? 'Actieve meldingen op prioriteit' : type === 'event-timeline' ? 'Gebeurtenissen in tijd' : type === 'storage-map' ? 'Array, pools en disks' : type === 'service-matrix' ? 'Servicebeschikbaarheid' : type === 'topology' ? 'Dependencyrelaties' : type === 'text' ? 'Context en toelichting' : 'Geavanceerde visualisatie'}</small></span></button>)}</div></section>)}</div></details>{message && <p className="editor-message" role="alert">{message}</p>}</div>
    <h2 className="sr-only" id="editor-canvas-title">{shell.canvas}</h2><div className="editor-layout"><div className="dashboard-grid dashboard-grid--edit" data-viewport={activeViewport} aria-labelledby="editor-canvas-title">
      {draft.map((widget) => { const activeLayout = layout(widget, activeViewport); const locked = read<boolean>(widget.behavior, 'locked') === true; const viewportHidden = activeLayout.visible === false; const hidden = read<boolean>(widget.behavior, 'hidden') === true || viewportHidden; const errors = validateWidget(widget); const width = layoutWidth(widget, activeViewport); return <article key={widget.id} className={'widget-card editor-widget' + (selected === widget.id ? ' editor-widget--selected' : '') + (locked ? ' editor-widget--locked' : '') + (hidden ? ' editor-widget--hidden' : '')} style={spatialStyle(activeLayout as unknown as RecordValue, activeViewport) as CSSProperties} data-dragging={dragged === widget.id ? 'true' : undefined} onPointerDown={(event) => onWidgetPointerDown(event, widget.id, locked)} onPointerMove={(event) => onWidgetPointerMove(event, widget.id)} onPointerUp={onWidgetPointerUp} onPointerCancel={onWidgetPointerUp} onClick={() => { setSelected(widget.id); setPreview(null); setPreviewFor(null); }}><div className="widget-card-heading"><div><p className="card-kicker">{labels[widget.type] ?? widgetTypeCopy.fallback}</p><h3>{widget.title || widgetTypeCopy.untitled}</h3></div><span className="editor-lock-state">{locked ? cardCopy.locked : cardCopy.movable}</span></div><div className="editor-widget-actions"><button type="button" disabled={locked} aria-label={cardCopy.moveUp + widget.title} onClick={(event) => { event.stopPropagation(); if (activeViewport === 'mobile') move(widget.id, -1); else mutateWidgetPlacement(widget.id, (current, others) => movePlacement(current, 0, -1, others, activeViewport)); }}>{cardCopy.moveUpVisible}</button><button type="button" disabled={locked} aria-label={cardCopy.moveDown + widget.title} onClick={(event) => { event.stopPropagation(); if (activeViewport === 'mobile') move(widget.id, 1); else mutateWidgetPlacement(widget.id, (current, others) => movePlacement(current, 0, 1, others, activeViewport)); }}>{cardCopy.moveDownVisible}</button>{activeViewport !== 'mobile' && <><button type="button" disabled={locked} aria-label={cardCopy.moveLeft + widget.title} onClick={(event) => { event.stopPropagation(); mutateWidgetPlacement(widget.id, (current, others) => movePlacement(current, -1, 0, others, activeViewport)); }}>{cardCopy.moveLeftVisible}</button><button type="button" disabled={locked} aria-label={cardCopy.moveRight + widget.title} onClick={(event) => { event.stopPropagation(); mutateWidgetPlacement(widget.id, (current, others) => movePlacement(current, 1, 0, others, activeViewport)); }}>{cardCopy.moveRightVisible}</button></>}<button type="button" aria-label={(locked ? cardCopy.unlockLabel : cardCopy.lockLabel) + widget.title} onClick={(event) => { event.stopPropagation(); update(widget.id, (item) => ({ ...item, behavior: { ...(item.behavior ?? {}), locked: !locked } })); }}>{locked ? cardCopy.unlock : cardCopy.lock}</button><button type="button" aria-label={(viewportHidden ? cardCopy.show : cardCopy.hide) + cardCopy.inViewport + viewportLabels[activeViewport]} onClick={(event) => { event.stopPropagation(); update(widget.id, (item) => withLayout(item, activeViewport, { ...layout(item, activeViewport), visible: viewportHidden })); }}>{viewportHidden ? cardCopy.show : cardCopy.hide}</button><button type="button" onClick={(event) => { event.stopPropagation(); duplicate(widget.id); }}>{cardCopy.duplicate}</button><button type="button" onClick={(event) => { event.stopPropagation(); remove(widget.id); }}>{cardCopy.remove}</button><button className="editor-resize-handle" type="button" role="slider" tabIndex={0} disabled={locked} aria-label={cardCopy.resizeLabel + widget.title} aria-orientation="horizontal" aria-valuemin={1} aria-valuemax={spatialColumns[activeViewport]} aria-valuenow={width} aria-valuetext={`${width} × ${activeLayout.h} ${cardCopy.columns}`} aria-describedby={'resize-hint-' + widget.id} onKeyDown={(event) => onResizeKeyDown(event, widget.id, width)} onPointerDown={(event) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); resize.current = { id: widget.id, x: event.clientX, y: event.clientY, placement: activeLayout }; }} onPointerMove={onResizeMove} onPointerUp={() => { resize.current = null; }}>{cardCopy.resizeVisible}</button></div><p className="sr-only" id={'resize-hint-' + widget.id}>{cardCopy.resizeHint}</p>{Object.keys(errors).length > 0 && <p className="editor-drag-hint editor-widget-warning" role="status">{cardCopy.incompleteConfig}</p>}<p className="editor-drag-hint">{locked ? cardCopy.lockedHint : cardCopy.dragHint}</p></article>; })}
    </div><div className="editor-inspector">{selectedWidget ? <WidgetConfigDrawer widget={selectedWidget} errors={selectedErrors} preview={previewFor === selected ? preview : null} previewState={previewState} previewing={previewing} previewError={previewError} viewportLabel={viewportLabels[activeViewport]} placement={layout(selectedWidget, activeViewport)} maxWidth={spatialColumns[activeViewport]} locked={read<boolean>(selectedWidget.behavior, 'locked') === true} onChange={updateSelected} onPlacementChange={(field, value) => setWidgetLayoutField(selectedWidget.id, field, value)} onPreviewStateChange={setPreviewState} onPreview={previewSelected} /> : <aside className="editor-inspector card" aria-label={shell.selectedWidget}><p className="card-copy">{shell.selectWidgetHint}</p></aside>}</div></div>
  </section>;
}
