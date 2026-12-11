import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

test('storage levels and searchable service readings stay usable across viewports', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'wallboard-chromium');
  const observedAt = new Date().toISOString();
  const source = { id: 'unraid', state: 'healthy', freshness: 'fresh', observedAt };
  let stale = false;
  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const bodies: Record<string, unknown> = {
      '/api/v1/host': { identity: { name: 'Tower' }, source },
      '/api/v1/session': { subject: 'viewer', role: 'viewer', permissions: { view: true } },
      '/api/v1/array': { state: 'online', source, members: [] },
      '/api/v1/disks': { source, disks: [], total: 0 },
      '/api/v1/pools': { source: { ...source, freshness: stale ? 'stale' : 'fresh' }, pools: [
        { id: 'cache', name: 'Cache', filesystem: 'zfs', state: 'healthy', utilizationPercent: 92, capacitySeverity: 'critical' },
        { id: 'bulk', name: 'Bulk', filesystem: 'btrfs', state: 'healthy', utilizationPercent: 54, capacitySeverity: 'normal' },
      ], total: 2 },
      '/api/v1/services': { contractVersion: '1', capabilityState: 'available', configurationState: 'configured', observedAt, total: 2, services: [
        { id: 'metrics', name: 'Prometheus', state: 'up', responseTimeMs: 21, availabilityPercent: 99.3, reason: 'none' },
        { id: 'auth', name: 'Authentik', state: 'down', responseTimeMs: 74, availabilityPercent: 90, reason: 'transport_error' },
      ] },
      '/api/v1/system/status': { version: '1.6.0', generatedAt: observedAt, overallState: 'degraded', components: [], sourceLag: [], backup: { state: 'disabled' } },
    };
    await route.fulfill({ json: bodies[pathname] ?? { items: [] } });
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const capture = async (name: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const serious = (await new AxeBuilder({ page }).analyze()).violations.filter(({ impact }) => impact === 'critical' || impact === 'serious');
    expect(serious.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))).toEqual([]);
    if (process.env.PULSE_CAPTURE_VISUALS) {
      await page.screenshot({ fullPage: true, path: path.resolve('../../artifacts/evidence/M18-01', name + '-' + testInfo.project.name + '.png') });
    }
  };
  await page.goto('/storage');
  const pool = page.getByRole('region', { name: 'Vulling per opslagpool' });
  await expect(pool.getByRole('link', { name: /Cache.*92%/ })).toHaveAttribute('href', '/pools/cache');
  await capture('storage');
  stale = true;
  await page.reload();
  await expect(pool).toContainText('Wacht op een actuele capaciteitsmeting.');
  await expect(pool.locator('.reading-bar')).toHaveCount(0);

  await page.goto('/services');
  await expect(page.getByRole('link', { name: /Prometheus/ })).toBeVisible();
  await capture('services');
  await page.getByRole('searchbox', { name: 'Zoek een service' }).fill('auth');
  await expect(page.getByRole('link', { name: /Authentik/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Prometheus/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});
