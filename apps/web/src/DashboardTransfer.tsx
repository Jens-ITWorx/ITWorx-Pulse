import { copy } from './copy';
import type { RecordValue } from './DashboardEditor';

export type TransferResult = { document: RecordValue; errors: string[] };

const transferCopy = copy.editor.transfer;

function hasUnsafeText(value: unknown): boolean {
  if (typeof value === 'string') return /<\s*script|<\s*iframe|javascript:/i.test(value);
  if (Array.isArray(value)) return value.some(hasUnsafeText);
  if (value && typeof value === 'object') return Object.values(value as RecordValue).some(hasUnsafeText);
  return false;
}
function depth(value: unknown, current = 0): number {
  if (!value || typeof value !== 'object') return current;
  const children = Array.isArray(value) ? value : Object.values(value as RecordValue);
  return children.reduce((max, child) => Math.max(max, depth(child, current + 1)), current);
}
export function validatePortableDashboard(value: unknown): TransferResult {
  const errors: string[] = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { document: {}, errors: [transferCopy.errors.notAnObject] };
  const document = value as RecordValue;
  const schemaVersion = document.schemaVersion;
  if (schemaVersion !== 1 && schemaVersion !== 2) errors.push(transferCopy.errors.schemaVersion);
  const widgets = Array.isArray(document.widgets) ? document.widgets : [];
  const variables = Array.isArray(document.variables) ? document.variables : [];
  if (!Array.isArray(document.widgets)) errors.push(transferCopy.errors.widgetsArray);
  if (!Array.isArray(document.variables)) errors.push(transferCopy.errors.variablesArray);
  if (widgets.length > 200) errors.push(transferCopy.errors.tooManyWidgets);
  if (variables.length > 30) errors.push(transferCopy.errors.tooManyVariables);
  if (depth(value) > 12) errors.push(transferCopy.errors.tooDeep);
  if (hasUnsafeText(value)) errors.push(transferCopy.errors.unsafeContent);
  return { document, errors };
}
export function parsePortableDashboard(text: string): TransferResult {
  if (text.length > 2 * 1024 * 1024) return { document: {}, errors: [transferCopy.errors.tooLarge] };
  try { return validatePortableDashboard(JSON.parse(text)); } catch { return { document: {}, errors: [transferCopy.errors.invalidJson] }; }
}

type Props = { document: RecordValue; onImport: (document: RecordValue) => void };
const templateLabels: Record<string, string> = { empty: transferCopy.templateEmpty, operations: transferCopy.templateOperations };
const templates: Record<string, RecordValue> = {
  empty: { schemaVersion: 2, id: '00000000-0000-0000-0000-000000000000', slug: 'nieuw-dashboard', name: transferCopy.templateEmptyName, scope: 'personal', variables: [], widgets: [], settings: { defaultTimeRange: '1h' } },
  operations: { schemaVersion: 2, id: '00000000-0000-0000-0000-000000000000', slug: 'operations-template', name: transferCopy.templateOperations, scope: 'personal', variables: [{ name: 'timeRange', type: 'time-range', label: copy.editor.variables.periodLabel, default: '1h', options: ['live', '15m', '1h', '6h', '24h', '7d'] }], widgets: [], settings: { defaultTimeRange: '1h' } }
};
export function DashboardTransfer({ document, onImport }: Props) {
  const exportDocument = () => { const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const link = window.document.createElement('a'); link.href = url; link.download = 'pulse-dashboard.json'; link.click(); URL.revokeObjectURL(url); };
  const importDocument = async (file: File) => { const result = parsePortableDashboard(await file.text()); if (result.errors.length) { window.alert(result.errors.join(' ')); return; } onImport(result.document); };
  return <section className="dashboard-transfer card" aria-labelledby="dashboard-transfer-title"><div className="card-heading"><div><p className="card-kicker">{transferCopy.kicker}</p><h2 id="dashboard-transfer-title">{transferCopy.title}</h2></div><button className="button button--secondary" type="button" onClick={exportDocument}>{transferCopy.export}</button></div><label className="transfer-import">{transferCopy.import}<input type="file" accept="application/json,.json" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importDocument(file); event.currentTarget.value = ''; }} /></label><div className="template-list" aria-label={transferCopy.templates}>{Object.entries(templates).map(([key, template]) => <button className="button button--secondary" type="button" key={key} onClick={() => onImport(JSON.parse(JSON.stringify(template)))}>{templateLabels[key] ?? key}</button>)}</div></section>;
}
