import { copy } from './copy';

const statusLabels: Record<string, string> = {
  healthy: copy.presentation.status.healthy,
  operational: copy.presentation.status.operational,
  available: copy.presentation.status.available,
  running: copy.presentation.status.running,
  paused: copy.presentation.status.paused,
  starting: copy.presentation.status.starting,
  exited: copy.presentation.status.stopped,
  stopped: copy.presentation.status.stopped,
  restarting: copy.presentation.status.restarting,
  down: copy.presentation.status.down,
  up: copy.presentation.status.up,
  online: copy.presentation.status.online,
  offline: copy.presentation.status.offline,
  missing: copy.presentation.status.missing,
  faulted: copy.presentation.status.faulted,
  sleeping: copy.presentation.status.sleeping,
  idle: copy.presentation.status.idle,
  completed: copy.presentation.status.completed,
  failed: copy.presentation.status.failed,
  cached: copy.presentation.status.cached,
  passed: 'Geslaagd',
  unsupported: 'Niet ondersteund',
  valid: 'Geldig',
  invalid: 'Ongeldig',
  unhealthy: copy.presentation.status.unhealthy,
  attention: copy.presentation.status.attention,
  degraded: copy.presentation.status.degraded,
  warning: copy.presentation.status.warning,
  info: copy.presentation.status.info,
  error: copy.presentation.status.error,
  critical: copy.presentation.status.critical,
  unknown: copy.presentation.status.unknown,
  unavailable: copy.presentation.status.unavailable,
  disabled: copy.presentation.status.disabled,
  normal: copy.presentation.status.healthy,
  stale: copy.presentation.status.stale,
  fresh: copy.presentation.status.fresh,
  pending: copy.presentation.status.pending,
  firing: copy.presentation.status.firing,
  acknowledged: copy.presentation.status.acknowledged,
  resolved: copy.presentation.status.resolved,
  silenced: copy.presentation.status.silenced,
  suppressed: copy.presentation.status.suppressed,
  maintenance: copy.presentation.status.maintenance,
  active: copy.presentation.status.active,
  scheduled: copy.presentation.status.scheduled,
  expired: copy.presentation.status.expired,
  revoked: copy.presentation.status.revoked,
};

const reasonLabels: Record<string, string> = {
  source_health_unknown: copy.presentation.reason.sourceHealthUnknown,
  source_unavailable: copy.presentation.reason.sourceUnavailable,
  not_configured: copy.presentation.reason.notConfigured,
  last_run_failed: copy.presentation.reason.lastRunFailed,
  last_run_succeeded: copy.presentation.reason.lastRunSucceeded,
  no_recent_sample: copy.presentation.reason.noRecentSample,
  source_stale: copy.presentation.reason.stale,
  stale_probe: copy.presentation.reason.stale,
  stale: copy.presentation.reason.stale,
  stale_source: copy.presentation.reason.stale,
  filesystem_root_not_configured: copy.presentation.reason.filesystemRootNotConfigured,
  unavailable: copy.presentation.reason.sourceUnavailable,
  insufficient_history: copy.presentation.reason.insufficientHistory,
  host_unreachable: copy.presentation.reason.hostUnreachable,
  dns_failure: copy.presentation.reason.dnsFailure,
  source_unavailable_dependency: copy.presentation.reason.sourceUnavailable,
  backup_verified: copy.presentation.reason.backupVerified,
  backup_stale: copy.presentation.reason.backupStale,
  backup_verification_failed: copy.presentation.reason.backupVerificationFailed,
  authenticated_session: copy.presentation.reason.authenticatedSession,
  authenticated_session_not_observed: copy.presentation.reason.authenticatedSessionNotObserved,
  database_ready: copy.presentation.reason.databaseReady,
  source_sampled: copy.presentation.reason.sourceSampled,
  provider_health_not_sampled: copy.presentation.reason.providerNotSampled,
  source_health_not_sampled: copy.presentation.reason.sourceNotSampled,
  source_not_configured: copy.presentation.reason.notConfigured,
  delivery_health_not_sampled: copy.presentation.reason.notificationsNotSampled,
  probe_heartbeat_not_recorded: copy.presentation.reason.probesNotRecorded,
  heartbeat_not_recorded: copy.presentation.reason.workerNotRecorded,
  no_verified_backup: copy.presentation.reason.noVerifiedBackup,
  none: copy.presentation.reason.noDetail,
};

const componentLabels: Record<string, string> = {
  api: 'API', database: copy.presentation.component.database, worker: copy.presentation.component.worker,
  prometheus: 'Prometheus', query: copy.presentation.component.query, unraid: 'Unraid',
  storage: copy.presentation.component.storage, backup: copy.presentation.component.backup,
  notifications: copy.presentation.component.notifications, oidc: copy.presentation.component.oidc,
  probes: copy.presentation.component.probes,
};

const metricLabels: Record<string, string> = {
  'host.cpu.utilization': copy.presentation.metric.hostCpu,
  'host.memory.utilization': copy.presentation.metric.hostMemory,
  'container.cpu.utilization': copy.presentation.metric.containerCpu,
  'container.memory.used': copy.presentation.metric.containerMemory,
  'storage.disk.temperature': copy.presentation.metric.diskTemperature,
  'storage.disk.temperature.maximum': copy.presentation.metric.maximumDiskTemperature,
  'storage.pool.utilization.maximum': copy.presentation.metric.maximumPoolUtilization,
  'storage.pool.utilization': copy.presentation.metric.poolUtilization,
  'service.response_time': copy.presentation.metric.serviceResponseTime,
  'service.availability': copy.presentation.metric.serviceAvailability,
  'service.availability.minimum': copy.presentation.metric.minimumServiceAvailability,
};

export function presentStatus(value?: string): string {
  const normalized = value?.trim().toLowerCase() ?? '';
  return statusLabels[normalized] ?? copy.presentation.status.unknown;
}

const operationalRank: Record<string, number> = { healthy: 0, normal: 0, attention: 1, degraded: 2, unknown: 3, faulted: 4, critical: 4 };

/** Keeps device health and capacity separate while making the worst signal primary. */
export function operationalStorageState(deviceState?: string, capacityState?: string): string {
  const device = deviceState?.trim().toLowerCase() || 'unknown';
  const capacity = capacityState?.trim().toLowerCase() || 'unknown';
  return (operationalRank[capacity] ?? operationalRank.unknown) > (operationalRank[device] ?? operationalRank.unknown) ? capacity : device;
}

export function presentReason(value?: string): string {
  const normalized = value?.trim().toLowerCase() ?? '';
  if (!normalized) return copy.presentation.reason.noDetail;
  if (reasonLabels[normalized]) return reasonLabels[normalized];
  if (normalized.startsWith('container_')) return `${copy.presentation.reason.containerPrefix} ${presentStatus(normalized.slice(10)).toLowerCase()}.`;
  if (normalized.startsWith('service_')) return `${copy.presentation.reason.servicePrefix} ${presentStatus(normalized.slice(8)).toLowerCase()}.`;
  if (/^[a-z0-9]+(?:[._-][a-z0-9]+)+$/.test(normalized)) return copy.presentation.reason.technical;
  return value?.trim() || copy.presentation.reason.noDetail;
}

export function presentComponent(value: string): string {
  return componentLabels[value.trim().toLowerCase()] ?? copy.presentation.component.other;
}

export function presentMetric(value: string): string {
  return metricLabels[value] ?? copy.presentation.metric.other;
}

const entityLabels: Record<string, string> = { host: 'Host', container: 'Container', 'container-service': 'Compose-service', 'container-instance': 'Containerinstantie', application: 'Applicatie', 'application-project': 'Compose-project', 'application-instance': 'Zelfstandige applicatie', service: 'Service', probe: 'Servicecontrole', disk: 'Schijf', pool: 'Pool', share: 'Share', array: 'Array', process: 'Proces', network: 'Netwerk' };
export function presentEntityType(value?: string): string { return entityLabels[value?.trim().toLowerCase() ?? ''] ?? 'Onderdeel'; }

const inventoryFieldLabels: Record<string, string> = { runtimeState: 'Runtime-status', health: 'Gezondheid', restartCount: 'Herstarts', intentionalStop: 'Bewust gestopt', metricsAvailable: 'Metrics beschikbaar', lifecycleAvailable: 'Lifecycle beschikbaar', image: 'Image', project: 'Compose-project', composeService: 'Compose-service', groupingMode: 'Groepering', componentCount: 'Componenten' };
export function presentInventoryField(value: string): string { return inventoryFieldLabels[value] ?? 'Bronkenmerk'; }

const relationLabels: Record<string, string> = { depends_on: 'is afhankelijk van', depends: 'is afhankelijk van', backs: 'ondersteunt', exposes: 'biedt aan', contains: 'bevat', member_of: 'is lid van', runs_on: 'draait op', connected_to: 'is verbonden met' };
export function presentRelationType(value?: string): string { return relationLabels[value?.trim().toLowerCase() ?? ''] ?? 'heeft een relatie met'; }

const arrayRoleLabels: Record<string, string> = { data: 'Gegevensschijf', parity: 'Pariteit', cache: 'Cache', member: 'Lid' };
export function presentArrayRole(value?: string): string { return arrayRoleLabels[value?.trim().toLowerCase() ?? ''] ?? 'Schijf'; }

const storagePolicyLabels: Record<string, string> = { highwater: 'Hoogwater', 'high-water': 'Hoogwater', fillup: 'Opvullen', 'fill-up': 'Opvullen', mostfree: 'Meeste vrije ruimte', 'most-free': 'Meeste vrije ruimte', yes: 'Voorkeur voor cache', no: 'Alleen primaire opslag', prefer: 'Cache heeft voorkeur', only: 'Alleen cache' };
export function presentStoragePolicy(value?: string, fallback = 'Onbekend beleid'): string { return storagePolicyLabels[value?.trim().toLowerCase() ?? ''] ?? fallback; }

const eventLabels: Record<string, string> = {
  'container.state_changed': 'Containerstatus gewijzigd', 'container.health_changed': 'Containergezondheid gewijzigd', 'container.restart': 'Container herstart', 'container.intentional_stop_changed': 'Bewuste stop gewijzigd',
  'array.degraded': 'Array vraagt aandacht', 'array.missing': 'Arraylid ontbreekt', 'array.recovered': 'Array hersteld', 'array.parity_changed': 'Paritystatus gewijzigd',
  'pool.degraded': 'Pool vraagt aandacht', 'pool.faulted': 'Pool defect', 'pool.recovered': 'Pool hersteld', 'pool.scrub_failed': 'Poolscrub mislukt',
};
export function presentEventType(value?: string): string { return eventLabels[value?.trim().toLowerCase() ?? ''] ?? 'Operationele wijziging'; }

const eventSummaries: Record<string, string> = {
  'container.state_changed': 'De runtime-status van de container is gewijzigd.', 'container.health_changed': 'De gerapporteerde containergezondheid is gewijzigd.', 'container.restart': 'De container is opnieuw gestart.', 'container.intentional_stop_changed': 'De markering voor een bewuste stop is gewijzigd.',
  'array.degraded': 'De array meldt een toestand die aandacht vereist.', 'array.missing': 'De array meldt een ontbrekend lid.', 'array.recovered': 'De array is terug operationeel.', 'array.parity_changed': 'De paritystatus of het aantal parityfouten is gewijzigd.',
  'pool.degraded': 'De pool meldt een toestand die aandacht vereist.', 'pool.faulted': 'De pool meldt een defecte toestand.', 'pool.recovered': 'De pool is hersteld.', 'pool.scrub_failed': 'De laatste poolscrub is mislukt.',
};
export function presentEventSummary(type?: string, _summary?: string): string { return eventSummaries[type?.trim().toLowerCase() ?? ''] ?? 'Een bron heeft een operationele wijziging gemeld.'; }

export function presentUnit(value: string): string {
  if (value === 'percent') return '%';
  if (value === 'bytes') return copy.presentation.unit.bytes;
  if (value === 'celsius') return '°C';
  if (value === 'seconds') return copy.presentation.unit.seconds;
  if (value === 'ratio') return copy.presentation.unit.ratio;
  return copy.presentation.unit.value;
}

export function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? singular : pluralForm;
}
