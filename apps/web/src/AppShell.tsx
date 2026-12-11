import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { copy } from './copy';
import { OperatorCommandBar } from './OperatorCommandBar';
import { routeFromLocation, type RoutePath } from './routes';
import {
  WORKSPACE_EVENT,
  isFavorite,
  readWorkspaceState,
  recordRecent,
  removeSavedView,
  saveCurrentView,
  toggleFavorite,
} from './operatorWorkspace';

type SectionId = 'command' | 'infrastructure' | 'workloads' | 'services' | 'response' | 'manage';
type NavigationDefinition = {
  path: RoutePath;
  label: string;
  icon: string;
  group: string;
  section: SectionId;
  primary: boolean;
};

export const navigation = [
  { path: '/', label: copy.navigation.overview, icon: '⌂', group: copy.navigation.groups.command, section: 'command', primary: true },
  { path: '/dashboards', label: copy.navigation.dashboards, icon: '▦', group: copy.navigation.groups.command, section: 'command', primary: true },
  { path: '/explore', label: copy.navigation.explore, icon: '⌁', group: copy.navigation.groups.command, section: 'command', primary: true },

  { path: '/host', label: copy.navigation.host, icon: '▣', group: copy.navigation.groups.infrastructure, section: 'infrastructure', primary: true },
  { path: '/processes', label: copy.navigation.processes, icon: '≋', group: copy.navigation.groups.infrastructure, section: 'infrastructure', primary: false },
  { path: '/storage', label: copy.navigation.storage, icon: '▤', group: copy.navigation.groups.infrastructure, section: 'infrastructure', primary: true },
  { path: '/array', label: copy.navigation.array, icon: '▥', group: copy.navigation.groups.infrastructure, section: 'infrastructure', primary: false },
  { path: '/disks', label: copy.navigation.disks, icon: '◉', group: copy.navigation.groups.infrastructure, section: 'infrastructure', primary: false },
  { path: '/pools', label: copy.navigation.pools, icon: '◫', group: copy.navigation.groups.infrastructure, section: 'infrastructure', primary: false },
  { path: '/shares', label: copy.navigation.shares, icon: '⇄', group: copy.navigation.groups.infrastructure, section: 'infrastructure', primary: false },
  { path: '/capacity', label: copy.navigation.capacity, icon: '⌁', group: copy.navigation.groups.infrastructure, section: 'infrastructure', primary: false },
  { path: '/network', label: copy.navigation.network, icon: '⌘', group: copy.navigation.groups.infrastructure, section: 'infrastructure', primary: false },

  { path: '/applications', label: copy.navigation.applications, icon: '◆', group: copy.navigation.groups.workloads, section: 'workloads', primary: true },
  { path: '/containers', label: copy.navigation.containers, icon: '⬡', group: copy.navigation.groups.workloads, section: 'workloads', primary: true },

  { path: '/services', label: copy.navigation.services, icon: '◉', group: copy.navigation.groups.services, section: 'services', primary: true },
  { path: '/topology', label: copy.navigation.topology, icon: '⌬', group: copy.navigation.groups.services, section: 'services', primary: false },

  { path: '/incidents', label: copy.navigation.incidents, icon: '△', group: copy.navigation.groups.response, section: 'response', primary: true },
  { path: '/alerts', label: copy.navigation.alerts, icon: '!', group: copy.navigation.groups.response, section: 'response', primary: false },
  { path: '/events', label: copy.navigation.events, icon: '≡', group: copy.navigation.groups.response, section: 'response', primary: false },

  { path: '/inventory', label: copy.navigation.inventory, icon: '▥', group: copy.navigation.groups.manage, section: 'manage', primary: true },
  { path: '/settings', label: copy.navigation.settings, icon: '⚙', group: copy.navigation.groups.manage, section: 'manage', primary: true },
  { path: '/status', label: copy.navigation.status, icon: '♥', group: copy.navigation.groups.manage, section: 'manage', primary: false },
  { path: '/onboarding', label: copy.navigation.onboarding, icon: '→', group: copy.navigation.groups.manage, section: 'manage', primary: false },
  { path: '/wallboard', label: copy.navigation.wallboard, icon: '▰', group: copy.navigation.groups.manage, section: 'manage', primary: false },
] as const satisfies ReadonlyArray<NavigationDefinition>;

export type NavigationItem = (typeof navigation)[number];

const sectionLabels: Record<SectionId, string> = {
  command: 'Operator',
  infrastructure: 'Infrastructuur',
  workloads: 'Workloads',
  services: 'Services',
  response: 'Response',
  manage: 'Beheer',
};

const desktopSections = [
  { title: copy.shell.workspace, destinations: ['/', '/dashboards', '/explore'] },
  { title: copy.shell.infrastructure, destinations: ['/host', '/storage', '/containers', '/applications'] },
  { title: copy.shell.monitoring, destinations: ['/services', '/alerts', '/incidents', '/events'] },
  { title: copy.shell.management, destinations: ['/inventory', '/settings', '/status'] },
];
const mobilePrimaryOrder: RoutePath[] = ['/', '/incidents', '/containers', '/storage', '/services'];
const desktopAliases: Record<string, string> = {
  '/processes': '/host', '/network': '/host', '/array': '/storage', '/disks': '/storage', '/pools': '/storage',
  '/shares': '/storage', '/capacity': '/storage', '/topology': '/services', '/onboarding': '/settings',
};
const mobilePrimaryNavigation = mobilePrimaryOrder.flatMap((path) => navigation.filter((item) => item.path === path));
const mobileMoreNavigation = navigation.filter((item) => !mobilePrimaryOrder.includes(item.path));

function matchesRoute(route: RoutePath, path: RoutePath): boolean {
  return route === path || (path !== '/' && route.startsWith(path + '/'));
}

function routeDefinition(route: RoutePath): NavigationItem {
  return [...navigation]
    .sort((left, right) => right.path.length - left.path.length)
    .find((item) => matchesRoute(route, item.path)) ?? navigation[0];
}

function detailSegment(route: RoutePath, item: NavigationItem): string | null {
  if (route === item.path) return null;
  const raw = route.slice(item.path.length + 1).split('/')[0];
  if (!raw) return null;
  try { return decodeURIComponent(raw).slice(0, 80); } catch { return raw.slice(0, 80); }
}

export function navigate(path: string): void {
  const from = window.location.pathname + window.location.search;
  if (path === from) return;
  window.history.pushState({ pulseFrom: from }, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function NavigationLink({ item, label = item.label, route, highlight = false }: {
  item: NavigationItem; label?: string; route: RoutePath; highlight?: boolean;
}) {
  const active = matchesRoute(route, item.path);
  return <li>
    <a className="nav-link" data-active={active || highlight} aria-current={active ? 'page' : undefined}
      href={item.path} onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate(item.path);
      }}>
      <span className="nav-icon" aria-hidden="true">{item.icon}</span>
      <span>{label}</span>
    </a>
  </li>;
}

function DesktopNavigation({ route }: { route: RoutePath }) {
  const parent = desktopAliases[routeDefinition(route).path];
  return <nav className="desktop-navigation" aria-label={copy.shell.navigationName}>
    {desktopSections.map(({ title, destinations }) => <section className="nav-section" key={title}>
      <h2>{title}</h2>
      <ul className="nav-list">{destinations.flatMap((destination) => navigation
        .filter((item) => item.path === destination)
        .map((item) => <NavigationLink key={item.path} route={route} item={item} highlight={item.path === parent} />))}</ul>
    </section>)}
  </nav>;
}

function MobileNavigation({ route }: { route: RoutePath }) {
  return <nav className="mobile-navigation" aria-label={copy.navigation.label}>
    <ul className="nav-list mobile-primary-list">{mobilePrimaryNavigation.map((item) =>
      <NavigationLink key={item.path} item={item} route={route} label={item.path === '/storage' ? copy.navigation.mobileStorage : item.label} />)}</ul>
    <details className="mobile-more" key={route}
      data-active={mobileMoreNavigation.some((item) => matchesRoute(route, item.path))}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !event.currentTarget.open) return;
        event.preventDefault();
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }}>
      <summary>{copy.navigation.more}</summary>
      <div className="mobile-destinations">
        <h2>{copy.shell.openMenu}</h2>
        <ul className="nav-list">{mobileMoreNavigation.map((item) => <NavigationLink key={item.path} route={route} item={item} />)}</ul>
      </div>
    </details>
  </nav>;
}

function ShellStatusBadge({ label, tone }: { label: string; tone: 'unknown' | 'ready' }) {
  return <span className={'status-badge status-badge--' + tone}><span className="status-icon" aria-hidden="true">{tone === 'ready' ? '✓' : '?'}</span>{label}</span>;
}

export function WorkspaceActions({ pageLabel, currentPath }: { pageLabel: string; currentPath: string }) {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setVersion((value) => value + 1);
    window.addEventListener(WORKSPACE_EVENT, refresh);
    return () => window.removeEventListener(WORKSPACE_EVENT, refresh);
  }, []);
  const favorite = isFavorite(currentPath);
  const saved = readWorkspaceState().views.some((entry) => entry.path === currentPath);
  return <div className="workspace-actions">
      <button className={'workspace-action' + (favorite ? ' workspace-action--active' : '')} type="button" aria-pressed={favorite} onClick={() => toggleFavorite(pageLabel, currentPath)} title={favorite ? 'Verwijder uit favorieten' : 'Voeg toe aan favorieten'}><span aria-hidden="true">☆</span><span>Favoriet</span></button>
      <button className={'workspace-action' + (saved ? ' workspace-action--active' : '')} type="button" aria-pressed={saved} onClick={() => saved ? removeSavedView(currentPath) : saveCurrentView(pageLabel, currentPath)} title={saved ? 'Verwijder opgeslagen view' : 'Bewaar huidige filters en view'}><span aria-hidden="true">▣</span><span>{saved ? 'View bewaard' : 'Bewaar view'}</span></button>
    </div>;
}

function WorkspaceContext({ route, currentNavigation }: { route: RoutePath; currentNavigation: NavigationItem }) {
  const [contextOpen, setContextOpen] = useState(false);
  const item = routeDefinition(route);
  const sectionItems = navigation.filter((entry) => entry.section === item.section && entry.path !== '/wallboard');
  const detail = detailSegment(route, item);
  const currentPath = window.location.pathname + window.location.search;
  const from = typeof window.history.state?.pulseFrom === 'string' ? window.history.state.pulseFrom as string : '';
  const fallback = sectionItems.find((entry) => entry.primary)?.path ?? '/';
  const backTarget = from && from !== currentPath ? from : (route !== fallback ? fallback : '');
  const pageLabel = detail ? currentNavigation.label + ' · ' + detail : currentNavigation.label;

  useEffect(() => { recordRecent(pageLabel, currentPath); }, [pageLabel, currentPath]);

  if (route === '/') return null;

  return <div className="workspace-context" data-open={contextOpen} aria-label="Werkcontext">
    <button type="button" className="mobile-context-toggle" aria-label={copy.navigation.label + ": " + pageLabel} aria-expanded={contextOpen} onClick={() => setContextOpen(!contextOpen)}>{sectionLabels[item.section]} / <strong>{pageLabel}</strong><span aria-hidden="true">{contextOpen ? "▴" : "▾"}</span></button>
    <div className="workspace-context-main">
      {backTarget && <button className="workspace-back" type="button" onClick={() => navigate(backTarget)} aria-label="Terug naar vorige context"><span aria-hidden="true">←</span><span>Terug</span></button>}
      <nav className="workspace-breadcrumbs" aria-label="Breadcrumb">
        <a href="/" onClick={(event) => { event.preventDefault(); navigate('/'); }}>Pulse</a><span aria-hidden="true">/</span>
        <button type="button" onClick={() => navigate(sectionItems.find((entry) => entry.primary)?.path ?? '/')}>{sectionLabels[item.section]}</button><span aria-hidden="true">/</span>
        <strong>{pageLabel}</strong>
      </nav>
    </div>
    <WorkspaceActions pageLabel={pageLabel} currentPath={currentPath} />
    <nav className="workspace-subnav" aria-label={sectionLabels[item.section] + ' navigatie'}>{sectionItems.map((entry) => {
      const active = matchesRoute(route, entry.path);
      return <a key={entry.path} href={entry.path} aria-current={active ? 'page' : undefined} onClick={(event) => { event.preventDefault(); navigate(entry.path); }}>{entry.label}</a>;
    })}</nav>
  </div>;
}

export function OperatorAppShell({ route, shellStatus, children }: { route: RoutePath; shellStatus: { label: string; tone: 'unknown' | 'ready'; detail: string }; children: ReactNode }) {
  const resolved = useMemo(() => routeDefinition(route), [route]);
  return <div className="app-shell pulse-workspace" data-home={route === '/'}>
    <a className="skip-link" href="#main-content">{copy.accessibility.skipToContent}</a>
    <aside className="sidebar">
      <a className="brand" href="/" onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate('/');
      }}>
        <span className="brand-mark" aria-hidden="true">P</span>
        <span className="brand-copy"><strong>{copy.brand.name}</strong><small>{copy.brand.context}</small></span>
      </a>
      <DesktopNavigation route={route} />
      <MobileNavigation route={route} />
      <div className="sidebar-status" title={shellStatus.detail}>
        <ShellStatusBadge label={shellStatus.label} tone={shellStatus.tone} />
      </div>
    </aside>
    <div className="app-workspace">
      <OperatorCommandBar navigation={navigation} onNavigate={navigate} />
      <WorkspaceContext route={route} currentNavigation={resolved} />
      <main id="main-content" className="content" tabIndex={-1}>{children}</main>
    </div>
  </div>;
}
