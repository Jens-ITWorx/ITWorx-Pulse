import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DashboardManagerPage } from '../../src/DashboardManagerPage';

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

describe('dashboard request caching', () => {
  it('does not reuse dashboard responses across authentication or onboarding changes', async () => {
    window.history.replaceState({}, '', '/dashboards');
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.startsWith('/api/v1/dashboards')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'not configured' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    }));

    render(<DashboardManagerPage />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboardbeheer' })).toBeVisible();
    const dashboardRequest = requests.find((request) => request.url.startsWith('/api/v1/dashboards'));
    expect(dashboardRequest?.init?.cache).toBe('no-store');
  });
});
