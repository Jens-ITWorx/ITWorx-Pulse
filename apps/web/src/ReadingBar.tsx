import { formatNumber } from './locale';

export function ReadingBar({ value, tone = 'neutral' }: { value?: number; tone?: 'neutral' | 'ready' | 'attention' | 'critical' }) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) return null;
  return <span className="reading-bar" data-tone={tone} aria-hidden="true"><span style={{ width: value + '%' }} /></span>;
}

export function formatPercent(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? formatNumber(value, 1) + '%' : '—';
}
