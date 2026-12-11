import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

async function capture(page: Page, name: string) {
  if (!process.env.PULSE_CAPTURE_OPERATOR_HOME) return;
  await page.screenshot({
    fullPage: false, scale: 'css', animations: 'disabled',
    path: path.resolve('../../artifacts/evidence/M20-01', name + '.png'),
  });
}

test('anonymous access opens one sign-in view and preserves the requested location', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'wallboard-chromium');
  const requests: string[] = [];
  await page.route('**/api/v1/**', async (route) => {
    requests.push(new URL(route.request().url()).pathname);
    await route.fulfill({ json: { code: 'UNAUTHORIZED' }, status: 401 });
  });
  await page.goto('/explore?metric=host.cpu.utilization');
  await expect(page.getByRole('heading', { name: 'Aanmelden vereist' })).toBeVisible();
  const signIn = page.getByRole('link', { name: 'Aanmelden' });
  await expect(signIn).toHaveCount(1);
  const target = new URL((await signIn.getAttribute('href'))!, page.url());
  expect(target.pathname).toBe('/auth/login');
  expect(target.searchParams.get('redirect')).toBe('/explore?metric=host.cpu.utilization');
  await expect(page.locator('.pulse-workspace')).toHaveCount(0);
  await expect(page.getByText('Aandacht vereist')).toHaveCount(0);
  expect(requests).toEqual(['/api/v1/system/status']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const analysis = await new AxeBuilder({ page }).analyze();
  const serious = analysis.violations.filter(({ impact }) => impact === 'critical' || impact === 'serious');
  expect(serious.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))).toEqual([]);
  await capture(page, 'aanmelden-' + testInfo.project.name);
});

test('operator home exposes actual data, shortcuts and readable navigation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'wallboard-chromium');
  const generatedAt = new Date().toISOString();
  const source = { id: 'unraid', state: 'healthy', freshness: 'fresh', observedAt: generatedAt };
  const host = { source, identity: { name: 'Tower' }, cpu: { totalPercent: 42, perCore: [29, 47, 42, 69, 24, 46, 37, 49, 31, 39, 68, 23] }, memory: { utilizationPercent: 68 } };
  const bodies: Record<string, unknown> = {
    '/api/v1/system/status': { version: '1.6.0', generatedAt, overallState: 'degraded', components: [], backup: { state: 'disabled' }, sourceLag: [
      { sourceId: 'prometheus', state: 'healthy', reason: 'ok', ageSeconds: 2 },
      { sourceId: 'unraid', state: 'healthy', reason: 'ok', ageSeconds: 1 },
    ] },
    '/api/v1/session': { subject: 'operator', role: 'viewer', environment: 'test', permissions: { view: true } },
    '/api/v1/host': host,
    '/api/v1/array': { state: 'online', source, members: [] },
    '/api/v1/disks': { source, disks: [], total: 0 },
    '/api/v1/containers': { source, total: 2, containers: [
      { id: 'pulse', name: 'Pulse', state: 'running', health: 'healthy' },
      { id: 'monitoring', name: 'Monitoring', state: 'running', health: 'healthy' },
    ] },
    '/api/v1/pools': { source, total: 2, pools: [
      { id: 'cache', name: 'Cache', utilizationPercent: 94, state: 'healthy', capacitySeverity: 'critical' },
      { id: 'data', name: 'Data', utilizationPercent: 64, state: 'healthy', capacitySeverity: 'normal' },
    ] },
    '/api/v1/services': { capabilityState: 'available', configurationState: 'configured', total: 1, services: [{ id: 'pulse', state: 'up' }] },
    '/api/v1/incidents': { items: [{ id: 'capacity', title: 'Cachepool bijna vol', severity: 'critical', startedAt: generatedAt }] },
  };
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: bodies[new URL(route.request().url()).pathname] ?? { items: [] } }));
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Aandacht vereist' })).toBeVisible();
  await expect(page.locator('.overview-kpi-grid')).toContainText('42%');
  await expect(page.locator('.overview-kpi-grid')).toContainText('94%');
  await expect(page.locator('.core-column')).toHaveCount(12);
  await expect(page.getByRole('link', { name: 'Open metingen' })).toHaveAttribute('href', '/explore');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const analysis = await new AxeBuilder({ page }).analyze();
  const serious = analysis.violations.filter(({ impact }) => impact === 'critical' || impact === 'serious');
  expect(serious.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))).toEqual([]);
  await capture(page, 'overzicht-' + testInfo.project.name);
  if (testInfo.project.name === 'mobile-chromium') {
    await page.getByText('Meer', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Alle bestemmingen' })).toBeVisible();
    await capture(page, 'menu-mobiel');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Alle bestemmingen' })).toBeHidden();
    await page.getByText('Meer', { exact: true }).click();
    await page.locator('.mobile-more').getByRole('link', { name: 'Verkennen' }).click();
  } else {
    const navigation = page.getByRole('navigation', { name: 'Hoofdnavigatie' });
    await expect(navigation.getByRole('link', { name: 'Overzicht' })).toHaveAttribute('aria-current', 'page');
    await expect(navigation.getByRole('link', { name: 'Opslagkaart' })).toBeVisible();
    await navigation.getByRole('link', { name: 'Verkennen' }).click();
  }
  await expect(page).toHaveURL(/\/explore/);
  expect(errors).toEqual([]);
});
