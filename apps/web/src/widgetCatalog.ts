import { copy } from './copy';

export const widgetTypes = ['stat', 'timeseries', 'gauge', 'ranked-list', 'status-grid', 'table', 'heatmap', 'event-timeline', 'storage-map', 'topology', 'service-matrix', 'alert-summary', 'text', 'query-inspector'] as const;
export type WidgetType = typeof widgetTypes[number];
export type WidgetCatalogItem = { type: WidgetType; title: string; capabilities: string[] };

const labels: Record<WidgetType, string> = {
  stat: copy.widgets.stat, timeseries: copy.widgets.timeseries, gauge: copy.widgets.gauge,
  'ranked-list': copy.widgets.rankedList, 'status-grid': copy.widgets.statusGrid, table: copy.widgets.table,
  heatmap: copy.widgets.heatmap, 'event-timeline': copy.widgets.eventTimeline, 'storage-map': copy.widgets.storageMap,
  topology: copy.widgets.topology, 'service-matrix': copy.widgets.serviceMatrix, 'alert-summary': copy.widgets.alertSummary,
  text: copy.widgets.text, 'query-inspector': copy.widgets.queryInspector,
};

export function isWidgetType(value: unknown): value is WidgetType {
  return typeof value === 'string' && (widgetTypes as readonly string[]).includes(value);
}
export function widgetLabel(value: unknown): string { return isWidgetType(value) ? labels[value] : copy.widgets.unknown; }
export const fallbackWidgetCatalog: WidgetCatalogItem[] = widgetTypes.map((type) => ({ type, title: labels[type], capabilities: [] }));

function field(record: Record<string, unknown>, name: string): unknown {
  const upper = name.charAt(0).toUpperCase() + name.slice(1);
  return record[name] ?? record[upper] ?? record[name.toUpperCase()];
}

export async function readWidgetCatalog(signal?: AbortSignal): Promise<WidgetCatalogItem[]> {
  const response = await fetch('/api/v1/widgets/catalog', { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json() as { items?: unknown[] };
  const items = (payload.items ?? []).slice(0, widgetTypes.length).flatMap((value): WidgetCatalogItem[] => {
    if (!value || typeof value !== 'object') return [];
    const record = value as Record<string, unknown>;
    const type = field(record, 'type');
    if (!isWidgetType(type)) return [];
    const capabilities = field(record, 'capabilities');
    return [{ type, title: labels[type], capabilities: Array.isArray(capabilities) ? capabilities.filter((item): item is string => typeof item === 'string').slice(0, 20) : [] }];
  });
  const byType = new Map(items.map((item) => [item.type, item]));
  return widgetTypes.map((type) => byType.get(type) ?? fallbackWidgetCatalog.find((item) => item.type === type)!);
}
