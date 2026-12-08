export type DashboardSummary = {
  id: string;
  slug: string;
  name: string;
  description: string;
  ownerId: string;
  scope: string;
  archivedAt?: string;
  revision: number;
  currentVersion: number;
};

export type DashboardVersion = {
  id: string;
  dashboardId: string;
  number: number;
  schemaVersion: number;
  document: Record<string, unknown>;
  changeSummary: string;
  createdBy: string;
  createdAt: string;
};

export class DashboardApiError extends Error {
  constructor(readonly status: number, readonly code: string, detail: string, readonly correlationId?: string) { super(detail); }
  get conflict(): boolean { return this.status === 409 || this.code === 'REVISION_CONFLICT'; }
}

type ApiRecord = Record<string, unknown>;
function field<T>(record: ApiRecord, name: string): T | undefined {
  const upper = name.charAt(0).toUpperCase() + name.slice(1);
  return (record[name] ?? record[upper] ?? record[name.toUpperCase()]) as T | undefined;
}

export function dashboardSummaryFromApi(record: ApiRecord): DashboardSummary {
  const archived = field<unknown>(record, 'archivedAt');
  return {
    id: String(field(record, 'id') ?? ''),
    slug: String(field(record, 'slug') ?? ''),
    name: String(field(record, 'name') ?? ''),
    description: String(field(record, 'description') ?? ''),
    ownerId: String(field(record, 'ownerId') ?? ''),
    scope: String(field(record, 'scope') ?? 'unknown'),
    archivedAt: typeof archived === 'string' && archived ? archived : undefined,
    revision: Number(field(record, 'revision') ?? 0),
    currentVersion: Number(field(record, 'currentVersion') ?? 0),
  };
}

export function dashboardVersionFromApi(record: ApiRecord): DashboardVersion {
  return {
    id: String(field(record, 'id') ?? ''),
    dashboardId: String(field(record, 'dashboardId') ?? ''),
    number: Number(field(record, 'number') ?? 0),
    schemaVersion: Number(field(record, 'schemaVersion') ?? 0),
    document: field<ApiRecord>(record, 'document') ?? {},
    changeSummary: String(field(record, 'changeSummary') ?? ''),
    createdBy: String(field(record, 'createdBy') ?? ''),
    createdAt: String(field(record, 'createdAt') ?? ''),
  };
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  try { return await requestJSON<T>(url, init); }
  catch (error) {
    if (!(error instanceof ApiProblemError)) throw error;
    const problem = error.problem;
    const detail = problem.detail || (error.status === 403 ? 'Je hebt geen rechten voor deze dashboardwijziging.' : 'De dashboardbewerking kon niet worden uitgevoerd.');
    throw new DashboardApiError(error.status, problem.code || 'DASHBOARD_REQUEST_FAILED', detail, error.correlationId);
  }
}

export async function listDashboards(signal?: AbortSignal): Promise<DashboardSummary[]> {
  const data = await request<{ items?: ApiRecord[] }>('/api/v1/dashboards?limit=100', { signal });
  return (data.items ?? []).map(dashboardSummaryFromApi).filter((item) => item.id !== '');
}

export async function createDashboard(document: Record<string, unknown>): Promise<DashboardSummary> {
  const data = await request<{ dashboard: ApiRecord }>('/api/v1/dashboards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(document) });
  return dashboardSummaryFromApi(data.dashboard);
}

export async function updateDashboardMetadata(item: DashboardSummary, name: string, description: string): Promise<DashboardSummary> {
  const data = await request<{ dashboard: ApiRecord }>('/api/v1/dashboards/' + encodeURIComponent(item.id), { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-Match': String(item.revision) }, body: JSON.stringify({ name, description }) });
  return dashboardSummaryFromApi(data.dashboard);
}

export async function cloneDashboard(item: DashboardSummary, slug: string, name: string): Promise<DashboardSummary> {
  const data = await request<{ dashboard: ApiRecord }>('/api/v1/dashboards/' + encodeURIComponent(item.id) + '/clone', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug, name }) });
  return dashboardSummaryFromApi(data.dashboard);
}

export async function archiveDashboard(item: DashboardSummary): Promise<DashboardSummary> {
  const data = await request<{ dashboard: ApiRecord }>('/api/v1/dashboards/' + encodeURIComponent(item.id), { method: 'DELETE', headers: { 'If-Match': String(item.revision) } });
  return dashboardSummaryFromApi(data.dashboard);
}

export async function listDashboardVersions(item: DashboardSummary, signal?: AbortSignal): Promise<DashboardVersion[]> {
  const data = await request<{ items?: ApiRecord[] }>('/api/v1/dashboards/' + encodeURIComponent(item.id) + '/versions', { signal });
  return (data.items ?? []).map(dashboardVersionFromApi).filter((version) => version.number > 0);
}

export async function restoreDashboardVersion(item: DashboardSummary, version: number): Promise<DashboardSummary> {
  const data = await request<{ dashboard: ApiRecord }>('/api/v1/dashboards/' + encodeURIComponent(item.id) + '/restore/' + version, { method: 'POST', headers: { 'If-Match': String(item.revision) } });
  return dashboardSummaryFromApi(data.dashboard);
}
import { ApiProblemError, requestJSON } from './apiClient';
