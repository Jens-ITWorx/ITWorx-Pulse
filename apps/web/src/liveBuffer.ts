export type LiveFreshness = 'fresh' | 'delayed' | 'stale' | 'unavailable';
export type LiveSample = { series: string; timestamp: string; value: number | null; freshness: LiveFreshness; labels?: Record<string, string> };
export type BufferedPoint = { timestamp: number; value: number | null; freshness: LiveFreshness; labels?: Record<string, string> };

function clonePoint(point: BufferedPoint): BufferedPoint {
  return { ...point, labels: point.labels ? { ...point.labels } : undefined };
}

export class SeriesRingBuffer {
  private readonly values: Array<BufferedPoint | undefined>;
  private head = 0;
  private count = 0;
  readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('Ring buffer capacity must be a positive integer.');
    this.values = new Array<BufferedPoint | undefined>(capacity);
  }

  get length(): number { return this.count; }

  append(point: BufferedPoint): void {
    const index = this.count < this.capacity ? (this.head + this.count) % this.capacity : this.head;
    this.values[index] = clonePoint(point);
    if (this.count < this.capacity) this.count += 1;
    else this.head = (this.head + 1) % this.capacity;
  }

  appendMany(points: readonly BufferedPoint[]): void { points.forEach((point) => this.append(point)); }

  snapshot(): BufferedPoint[] {
    const result: BufferedPoint[] = [];
    for (let index = 0; index < this.count; index += 1) {
      const point = this.values[(this.head + index) % this.capacity];
      if (point) result.push(clonePoint(point));
    }
    return result;
  }

  clear(): void {
    this.values.fill(undefined);
    this.head = 0;
    this.count = 0;
  }
}

export function historicalSamplesFromData(data: unknown): LiveSample[] {
  if (!data || typeof data !== 'object' || !Array.isArray((data as { result?: unknown[] }).result)) return [];
  const result: LiveSample[] = [];
  let remaining = 10_000;
  ((data as { result: unknown[] }).result).slice(0, 100).forEach((item) => {
    if (remaining <= 0) return;
    if (!item || typeof item !== 'object') return;
    const record = item as { metric?: Record<string, string>; values?: unknown[] };
    const labels = record.metric ?? {};
    const series = labels.__name__ || JSON.stringify(Object.fromEntries(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b))));
    if (!series || !Array.isArray(record.values)) return;
    record.values.slice(-remaining).forEach((raw) => {
      if (remaining <= 0) return;
      if (!Array.isArray(raw) || raw.length < 2) return;
      const seconds = Number(raw[0]);
      const value = Number(raw[1]);
      if (!Number.isFinite(seconds)) return;
      result.push({ series, timestamp: new Date(seconds * 1000).toISOString(), value: Number.isFinite(value) ? value : null, freshness: 'fresh', labels });
      remaining -= 1;
    });
  });
  return result;
}

/** Series that stopped reporting for this long are dropped by `evictStale`. */
export const DEFAULT_SERIES_TTL_MS = 900_000;
/** Hard ceiling on distinct series keys; the least recently updated is dropped first. */
export const DEFAULT_MAX_SERIES = 64;

export class LiveSeriesStore {
  private readonly series = new Map<string, SeriesRingBuffer>();
  private readonly lastSeen = new Map<string, number>();
  readonly capacity: number;
  readonly maxSeries: number;

  constructor(capacity = 240, maxSeries = DEFAULT_MAX_SERIES) {
    this.capacity = capacity;
    this.maxSeries = maxSeries;
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('Series capacity must be a positive integer.');
    if (!Number.isInteger(maxSeries) || maxSeries < 1) throw new RangeError('Series count limit must be a positive integer.');
  }

  get seriesCount(): number { return this.series.size; }

  append(samples: readonly LiveSample[]): void {
    samples.forEach((sample) => {
      const timestamp = Date.parse(sample.timestamp);
      if (!sample.series || Number.isNaN(timestamp)) return;
      let buffer = this.series.get(sample.series);
      if (!buffer) {
        buffer = new SeriesRingBuffer(this.capacity);
        this.series.set(sample.series, buffer);
      }
      buffer.append({ timestamp, value: sample.value, freshness: sample.freshness, labels: sample.labels });
      this.lastSeen.set(sample.series, timestamp);
    });
    this.enforceSeriesLimit();
  }

  /**
   * Drops series whose most recent point is older than `ttlMs`. Only the ring
   * buffers were bounded before, so a long-running wallboard accumulated map
   * keys for every series name it ever saw.
   */
  evictStale(ttlMs = DEFAULT_SERIES_TTL_MS, now = Date.now()): number {
    let removed = 0;
    [...this.lastSeen.entries()].forEach(([key, seen]) => {
      if (now - seen <= ttlMs) return;
      this.series.delete(key);
      this.lastSeen.delete(key);
      removed += 1;
    });
    return removed;
  }

  private enforceSeriesLimit(): void {
    if (this.series.size <= this.maxSeries) return;
    const ordered = [...this.lastSeen.entries()].sort((a, b) => a[1] - b[1]);
    for (const [key] of ordered) {
      if (this.series.size <= this.maxSeries) break;
      this.series.delete(key);
      this.lastSeen.delete(key);
    }
  }

  snapshot(): Record<string, BufferedPoint[]> {
    const result: Record<string, BufferedPoint[]> = {};
    this.series.forEach((buffer, key) => { result[key] = buffer.snapshot(); });
    return result;
  }

  pointCount(): number {
    let count = 0;
    this.series.forEach((buffer) => { count += buffer.length; });
    return count;
  }

  clear(): void { this.series.clear(); this.lastSeen.clear(); }
}

export interface ChartSeries {
  key: string;
  points: BufferedPoint[];
}

export class LiveChartAdapter {
  private readonly store: LiveSeriesStore;

  constructor(capacity = 240, maxSeries = DEFAULT_MAX_SERIES) { this.store = new LiveSeriesStore(capacity, maxSeries); }

  append(samples: readonly LiveSample[]): void { this.store.append(samples); }

  /** Drops series that stopped reporting; see `LiveSeriesStore.evictStale`. */
  evictStale(ttlMs = DEFAULT_SERIES_TTL_MS, now = Date.now()): number { return this.store.evictStale(ttlMs, now); }

  get seriesCount(): number { return this.store.seriesCount; }

  snapshot(): ChartSeries[] {
    return Object.entries(this.store.snapshot()).map(([key, points]) => ({ key, points }));
  }

  get pointCount(): number { return this.store.pointCount(); }

  clear(): void { this.store.clear(); }
}
