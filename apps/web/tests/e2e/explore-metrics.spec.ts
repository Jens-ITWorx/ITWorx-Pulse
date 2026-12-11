import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';

const nowSeconds = Math.floor(Date.parse('2026-09-01T10:00:00Z') / 1000);
const metrics = [
  { semanticName: 'host.cpu.utilization', description: 'CPU-gebruik van de host', unit: 'percent', valueKind: 'gauge', defaultAggregation: 'avg', allowedVisualizations: ['timeseries'], limits: { maxRangeSeconds: 2_592_000, maxSeries: 20, maxPoints: 4000, timeoutSeconds: 5 } },
  { semanticName: 'host.memory.utilization', description: 'Geheugengebruik van de host', unit: 'percent', valueKind: 'gauge', defaultAggregation: 'avg', allowedVisualizations: ['timeseries'], limits: { maxRangeSeconds: 2_592_000, maxSeries: 20, maxPoints: 4000, timeoutSeconds: 5 } },
];
async function fulfill(route: Route, body: unknown): Promise<void> { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }); }
async function shell(page: Page): Promise<void> {
  await page.route('**/api/v1/system/status', (route) => fulfill(route, { version: '1.5.0', generatedAt: '2026-09-01T10:00:00Z', overallState: 'healthy', components: [], backup: { state: 'disabled', reason: 'not_configured' }, sourceLag: [] }));
  await page.route('**/api/v1/session', (route) => fulfill(route, { subject: 'viewer', role: 'viewer', environment: 'test', permissions: { view: true, operate: false, edit: false, admin: false } }));
  await page.route('**/api/v1/host', (route) => fulfill(route, { identity: { name: 'explore-fixture' } }));
  await page.route('**/api/v1/incidents**', (route) => fulfill(route, { items: [{ id: 'incident-1', title: 'Opslagincident', severity: 'warning', updatedAt: '2026-09-01T09:55:00Z' }] }));
  await page.route('**/api/v1/alerts**', (route) => fulfill(route, { items: [] }));
}

test('operator finds, compares and queries a local custom range as UTC', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'wallboard-chromium', 'Explore is een interactieve operatorroute.');
  const requests: Array<Record<string, unknown>> = [];
  await shell(page);
  await page.route('**/api/v1/metrics/catalog', (route) => fulfill(route, { version: 'v1', metrics, bindings: metrics.map((metric) => ({ semanticName: metric.semanticName, state: 'supported', scope: { key: 'serverId', values: ['tower', 'tower-b'] } })) }));
  await page.route('**/api/v1/metrics/query-range', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>; requests.push(body);
    await fulfill(route, { status: 'success', data: { result: [{ metric: { host: 'tower' }, values: [[nowSeconds - 60, '41'], [nowSeconds, '42']] }] }, provenance: { source: 'fixture', metric: body.metric, catalogVersion: 'v1', cacheKey: 'bounded' }, sourceObservedAt: '2026-09-01T10:00:00Z', receivedAt: '2026-09-01T10:00:01Z', freshness: 'fresh', cacheHit: false });
  });

  await page.goto('/explore?metric=host.cpu.utilization');
  await expect(page.getByRole('heading', { level: 1, name: 'Metrics verkennen' })).toBeVisible();
  if (testInfo.project.name === 'mobile-chromium') {
    await expect(page.locator('.catalog-toggle')).toHaveAttribute('aria-expanded', 'false');
    await page.locator('.catalog-toggle').click();
  }
  await page.getByPlaceholder('CPU, opslag, responstijd…').fill('cpu');
  await page.getByRole('button', { name: /host.cpu.utilization/ }).click();
  await expect(page.getByRole('img', { name: /Tijdreeks/ })).toBeVisible();
  expect(requests[0]).toMatchObject({ metric: 'host.cpu.utilization', scope: { serverId: 'tower' } });
  await page.getByLabel('Meetbron').selectOption('tower-b');
  await expect.poll(() => requests.at(-1)?.scope).toEqual({ serverId: 'tower-b' });
  await expect(page.getByRole('list', { name: 'Incident- en meldingsannotaties' })).toContainText('Opslagincident');
  await page.getByRole('tab', { name: 'Vergelijken' }).click();
  await page.getByPlaceholder('CPU, opslag, responstijd…').fill('memory');
  await page.getByRole('button', { name: /host.memory.utilization/ }).click();
  await expect(page.locator('.explore-result').filter({ hasText: 'host.memory.utilization' }).getByRole('heading', { level: 2 })).toBeVisible();
  await page.getByLabel('Periode').last().selectOption('custom');
  await page.getByLabel('Vanaf').last().fill('2026-09-01T08:00');
  await page.getByLabel('Tot').last().fill('2026-09-01T10:00');
  await expect.poll(() => requests.filter((request) => (request.range as { from?: string })?.from === new Date('2026-09-01T08:00').toISOString()).length).toBeGreaterThan(0);
  const latest = requests.at(-1)!;
  expect(latest).toMatchObject({ maxSeries: 20, maxPoints: 4000, range: { from: new Date('2026-09-01T08:00').toISOString(), to: new Date('2026-09-01T10:00').toISOString() } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((violation) => violation.impact === 'critical' || violation.impact === 'serious');
  expect(serious).toEqual([]);
});

test('chart inspection compares series without bridging gaps and supports viewport-native input', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'wallboard-chromium');
  await shell(page);
  await page.route('**/api/v1/metrics/catalog', (route) => fulfill(route, {
    version: 'v1', metrics, bindings: metrics.map((metric) => ({ semanticName: metric.semanticName, state: 'supported' })),
  }));
  const start = nowSeconds - 600;
  const samples = (offset: number) => Array.from({ length: 41 }, (_, index) => {
    const spike = 32 * Math.exp(-((index - 29) ** 2) / 11);
    return [start + index * 15, String(Math.round(24 + offset + 5 * Math.sin(index / 2) + spike))];
  }).filter((_, index) => index < 17 || index > 23);
  await page.route('**/api/v1/metrics/query-range', (route) => fulfill(route, {
    status: 'success', freshness: 'fresh',
    data: { result: [{ metric: { host: 'tower-a' }, values: samples(0) }, { metric: { host: 'tower-b' }, values: samples(13) }] },
    provenance: { source: 'fixture', metric: 'host.cpu.utilization', catalogVersion: 'v1', cacheKey: 'bounded' },
    sourceObservedAt: '2026-09-01T10:00:00Z', receivedAt: '2026-09-01T10:00:01Z',
  }));

  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/explore?metric=host.cpu.utilization');
  const cursor = page.getByRole('slider', { name: 'Meetpunt op de tijdas' });
  await expect(cursor).toBeVisible();
  await cursor.scrollIntoViewIfNeeded();
  await expect(page.locator('.metric-series-area')).toHaveCount(2);
  await expect(page.locator('.metric-annotation-line')).toHaveCount(1);
  const legend = page.getByRole('list', { name: 'Legenda' });
  const seriesButton = legend.getByRole('button', { name: 'tower-b' });
  await seriesButton.click();
  await expect(seriesButton).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.metric-chart-line')).toHaveCount(1);
  await seriesButton.click();
  await expect(page.locator('.metric-chart-line')).toHaveCount(2);
  const firstPath = page.locator('.metric-chart-line').first();
  expect((await firstPath.getAttribute('d'))?.match(/M /g)).toHaveLength(2);

  const mobile = testInfo.project.name === 'mobile-chromium';
  if (mobile) {
    await cursor.tap();
    await expect(cursor).toContainText('Vastgezet');
  } else {
    await cursor.hover();
  }
  await expect(cursor).toContainText('Geen meting');

  if (!mobile) {
    const bounds = (await cursor.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width * .1, bounds.y + 35);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * .34, bounds.y + 35, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByRole('button', { name: 'Volledige periode' })).toBeVisible();
    expect((await firstPath.getAttribute('d'))?.match(/M /g)).toHaveLength(1);
    await page.getByRole('button', { name: 'Volledige periode' }).click();
  }
  await cursor.focus();
  await cursor.press('Home');
  await expect(cursor).toHaveAttribute('aria-valuenow', '0');
  await expect(cursor).toHaveAttribute('aria-valuetext', /tower-a.*tower-b/);
  await cursor.press('ArrowRight');
  await expect(cursor).toHaveAttribute('aria-valuenow', '1');
  await cursor.press('Escape');
  await expect(cursor.locator('.metric-time-tooltip')).toHaveCount(0);

  await page.getByRole('radio', { name: 'Lijn' }).check();
  await expect(page.locator('.metric-series-area')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Oppervlak' }).check();
  await expect(page.locator('.metric-series-area')).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter(({ impact }) => impact === 'critical' || impact === 'serious');
  expect(serious.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))).toEqual([]);
  expect(errors).toEqual([]);

  if (process.env.PULSE_CAPTURE_VISUALS) {
    await cursor.focus();
    await cursor.press('End');
    if (!mobile) await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ fullPage: true, animations: 'disabled', path: path.resolve('../../artifacts/evidence/M19-01', 'chart-' + testInfo.project.name + '.png') });
  }
});
