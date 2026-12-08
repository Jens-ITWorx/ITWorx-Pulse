import { useEffect, useMemo, useRef, useState } from 'react';
import type { MetricQueryRequest } from './metricClient';
import { LiveClient, liveQueryKey, type LiveEvent, type LiveSubscription } from './liveClient';
import { LiveChartAdapter, type LiveSample } from './liveBuffer';

type LiveState = 'idle' | 'connecting' | 'live' | 'error';
type LiveMetricResult = { state: LiveState; pointCount: number; series: ReturnType<LiveChartAdapter['snapshot']>; error: string | null };

const noSamples: LiveSample[] = [];

/**
 * Cheap identity for a sample batch. The previous implementation serialised the
 * whole array into the effect dependency list, which ran on every render — and
 * the hook re-renders every 16 ms while streaming, over arrays of up to
 * 20 series x 4000 points. Sampling the ends is O(1) and recomputed only when
 * the array reference actually changes.
 */
function samplesKey(samples: readonly LiveSample[]): string {
  if (samples.length === 0) return '0';
  const first = samples[0];
  const last = samples[samples.length - 1];
  return samples.length + '|' + first.series + '|' + first.timestamp + '|' + first.value + '|' + last.series + '|' + last.timestamp + '|' + last.value;
}

export function useLiveMetric(client: LiveClient, request: MetricQueryRequest | null, initialSamples: LiveSample[] = noSamples, capacity = 240): LiveMetricResult {
  const adapter = useRef<LiveChartAdapter | null>(null);
  const [state, setState] = useState<LiveState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [, render] = useState(0);
  const frame = useRef<ReturnType<typeof setTimeout> | null>(null);
  if (!adapter.current) adapter.current = new LiveChartAdapter(capacity);
  const requestKey = request ? liveQueryKey(request) : '';
  const initialKey = useMemo(() => samplesKey(initialSamples), [initialSamples]);
  // Always seed from the latest array, so an unchanged fingerprint can never
  // reintroduce a stale batch.
  const latestSamples = useRef(initialSamples);
  latestSamples.current = initialSamples;

  // Historical seed data can arrive after the live subscription has opened.
  // Refreshing that seed must not tear down and recreate the WebSocket: on a
  // rotating wallboard that produced a close/open race for every dashboard.
  useEffect(() => {
    const buffer = adapter.current;
    if (!buffer) return undefined;
    buffer.clear();
    buffer.append(latestSamples.current);
    return undefined;
  }, [requestKey, initialKey, capacity]);

  useEffect(() => {
    const buffer = adapter.current;
    if (!buffer) return undefined;
    setError(null);
    if (!request) {
      setState('idle');
      return undefined;
    }
    setState('connecting');
    let subscription: LiveSubscription | null = null;
    const handle = (event: LiveEvent) => {
      if (event.type === 'samples') {
        buffer.append(event.samples);
        setState('live');
        if (!frame.current) frame.current = setTimeout(() => { frame.current = null; render((value) => value + 1); }, 16);
      } else if (event.type === 'status') {
        if (event.state === 'resync-required') buffer.clear();
        setState(event.state === 'subscribed' ? 'live' : event.state === 'unsubscribed' ? 'idle' : 'connecting');
        if (event.state === 'resync-required') setError(null);
      } else {
        setState('error');
        setError(event.message);
      }
    };
    subscription = client.subscribe(request, handle);
    // Series keys that stopped reporting must not accumulate for the lifetime of
    // a wallboard session.
    const sweep = setInterval(() => { buffer.evictStale(); }, 60000);
    return () => {
      subscription?.unsubscribe();
      clearInterval(sweep);
      if (frame.current) clearTimeout(frame.current);
      frame.current = null;
      buffer.clear();
      client.releaseUnused();
    };
  }, [client, requestKey, capacity]);
  const current = adapter.current;
  return { state, pointCount: current?.pointCount ?? 0, series: current?.snapshot() ?? [], error };
}
