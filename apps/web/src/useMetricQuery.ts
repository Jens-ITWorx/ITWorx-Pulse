import { useEffect, useState } from 'react';
import { MetricApiError, MetricClient, type MetricQueryRequest, type MetricQueryResponse } from './metricClient';

type MetricQueryState = { status: 'idle' | 'loading' | 'success' | 'error'; response: MetricQueryResponse | null; error: MetricApiError | null };
const idle: MetricQueryState = { status: 'idle', response: null, error: null };

export function useMetricQuery(client: MetricClient, request: MetricQueryRequest | null): MetricQueryState {
  const [state, setState] = useState<MetricQueryState>(idle);
  const requestKey = request ? JSON.stringify(request) : '';
  useEffect(() => {
    if (!request) { setState(idle); return undefined; }
    const controller = new AbortController();
    setState({ status: 'loading', response: null, error: null });
    client.queryRange(request, controller.signal).then((response) => {
      if (!controller.signal.aborted) setState({ status: 'success', response, error: null });
    }).catch((error: unknown) => {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
      setState({ status: 'error', response: null, error: error instanceof MetricApiError ? error : new MetricApiError(0) });
    });
    return () => controller.abort();
  }, [client, requestKey]);
  return state;
}