export type SessionPermissions = { view: boolean; operate: boolean; edit: boolean; admin: boolean };
export type SessionCapabilities = { subject: string; role: string; environment: string; permissions: SessionPermissions; source: 'session' | 'fallback' };

const none: SessionPermissions = { view: false, operate: false, edit: false, admin: false };

async function fallbackCapabilities(signal?: AbortSignal): Promise<SessionCapabilities> {
  const response = await fetch('/api/v1/widgets/preview', { method: 'GET', cache: 'no-store', signal });
  if (response.status === 401) throw Object.assign(new Error('unauthorized'), { status: 401 });
  const edit = response.status === 405;
  return { subject: '', role: edit ? 'editor+' : 'viewer/operator', environment: '', permissions: { ...none, view: true, operate: edit, edit }, source: 'fallback' };
}

export async function readSessionCapabilities(signal?: AbortSignal): Promise<SessionCapabilities> {
  const response = await fetch('/api/v1/session', { method: 'GET', cache: 'no-store', signal });
  if (response.ok) {
    const value = await response.json() as Partial<SessionCapabilities> & { permissions?: Partial<SessionPermissions> };
    return {
      subject: typeof value.subject === 'string' ? value.subject : '',
      role: typeof value.role === 'string' ? value.role : 'unknown',
      environment: typeof value.environment === 'string' ? value.environment : '',
      permissions: {
        view: value.permissions?.view === true,
        operate: value.permissions?.operate === true,
        edit: value.permissions?.edit === true,
        admin: value.permissions?.admin === true,
      },
      source: 'session',
    };
  }
  if (response.status === 401) throw Object.assign(new Error('unauthorized'), { status: 401 });
  if (response.status === 404 || response.status === 405) return fallbackCapabilities(signal);
  return { subject: '', role: 'unknown', environment: '', permissions: { ...none }, source: 'fallback' };
}
