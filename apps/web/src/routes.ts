export type RoutePath = string;

export const routeFromLocation = (pathname: string): RoutePath => {
  if (pathname.startsWith('/dashboards/') && pathname.length > '/dashboards/'.length) return pathname;
  if (pathname.startsWith('/containers/') && pathname.length > '/containers/'.length) return pathname;
  if (pathname.startsWith('/services/') && pathname.length > '/services/'.length) return pathname;
  if (pathname.startsWith('/disks/') && pathname.length > '/disks/'.length) return pathname;
  if (pathname.startsWith('/pools/') && pathname.length > '/pools/'.length) return pathname;
  if (pathname.startsWith('/shares/') && pathname.length > '/shares/'.length) return pathname;
  if (pathname.startsWith('/applications/') && pathname.length > '/applications/'.length) return pathname;
  if (pathname.startsWith('/incidents/') && pathname.length > '/incidents/'.length) return pathname;
  if (pathname.startsWith('/inventory/') && pathname.length > '/inventory/'.length) return pathname;
  const supported = ['/', '/topology', '/network', '/host', '/array', '/disks', '/pools', '/shares', '/storage', '/capacity', '/processes', '/containers', '/services', '/applications', '/inventory', '/dashboards', '/explore', '/wallboard', '/alerts', '/events', '/incidents', '/settings', '/status', '/onboarding', '/loading', '/error', '/unauthorized', '/404'];
  return supported.includes(pathname) ? pathname : '/404';
};
