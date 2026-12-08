import { useSyncExternalStore } from 'react';

export type OperatorRangePreset = 'live' | '15m' | '1h' | '6h' | '24h' | '7d' | '30d' | 'custom';
export type OperatorContextState = {
  range: OperatorRangePreset;
  customFrom: string;
  customTo: string;
  paused: boolean;
  refreshVersion: number;
};

const STORAGE_PREFIX = 'pulse.operator.';
const RANGE_PARAM = 'range';
const FROM_PARAM = 'from';
const TO_PARAM = 'to';
export const operatorNavigationEvent = 'pulse:navigation-state';
const presets = new Set<OperatorRangePreset>(['live', '15m', '1h', '6h', '24h', '7d', '30d', 'custom']);
const initialState: OperatorContextState = { range: '1h', customFrom: '', customTo: '', paused: false, refreshVersion: 0 };
let state = { ...initialState };
let hydrated = false;
const listeners = new Set<() => void>();

function localInputFromISO(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function readStored(name: string): string {
  try { return window.localStorage.getItem(STORAGE_PREFIX + name) ?? ''; } catch { return ''; }
}

function storedBoolean(name: string): boolean {
  return readStored(name) === 'true';
}

function ensureHydrated(): void {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  const params = new URLSearchParams(window.location.search);
  const rawRange = params.get(RANGE_PARAM) || readStored('range') || initialState.range;
  const range = presets.has(rawRange as OperatorRangePreset) ? rawRange as OperatorRangePreset : initialState.range;
  const customFrom = range === 'custom' ? localInputFromISO(params.get(FROM_PARAM)) || readStored('customFrom') : readStored('customFrom');
  const customTo = range === 'custom' ? localInputFromISO(params.get(TO_PARAM)) || readStored('customTo') : readStored('customTo');
  state = { ...state, range, customFrom, customTo, paused: storedBoolean('paused') };
}

function persist(next: OperatorContextState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_PREFIX + 'range', next.range);
    window.localStorage.setItem(STORAGE_PREFIX + 'customFrom', next.customFrom);
    window.localStorage.setItem(STORAGE_PREFIX + 'customTo', next.customTo);
    window.localStorage.setItem(STORAGE_PREFIX + 'paused', String(next.paused));
  } catch { /* Storage is optional; URL state remains the shareable source. */ }
  const params = new URLSearchParams(window.location.search);
  params.set(RANGE_PARAM, next.range);
  params.delete(FROM_PARAM);
  params.delete(TO_PARAM);
  if (next.range === 'custom' && operatorCustomRangeValid(next)) {
    params.set(FROM_PARAM, new Date(next.customFrom).toISOString());
    params.set(TO_PARAM, new Date(next.customTo).toISOString());
  }
  const query = params.toString();
  window.history.replaceState({}, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
  window.dispatchEvent(new CustomEvent(operatorNavigationEvent));
}

function publish(next: OperatorContextState): void {
  state = next;
  persist(next);
  [...listeners].forEach((listener) => listener());
}

function update(change: (current: OperatorContextState) => OperatorContextState): void {
  ensureHydrated();
  publish(change(state));
}

function syncFromLocation(): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get(RANGE_PARAM);
  if (!raw || !presets.has(raw as OperatorRangePreset)) return;
  const range = raw as OperatorRangePreset;
  const customFrom = range === 'custom' ? localInputFromISO(params.get(FROM_PARAM)) || state.customFrom : state.customFrom;
  const customTo = range === 'custom' ? localInputFromISO(params.get(TO_PARAM)) || state.customTo : state.customTo;
  const next = { ...state, range, customFrom, customTo };
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  [...listeners].forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  ensureHydrated();
  listeners.add(listener);
  if (typeof window !== 'undefined' && listeners.size === 1) window.addEventListener('popstate', syncFromLocation);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined' && listeners.size === 0) window.removeEventListener('popstate', syncFromLocation);
  };
}

function getSnapshot(): OperatorContextState { ensureHydrated(); return state; }
function getServerSnapshot(): OperatorContextState { return initialState; }

export function useOperatorContext(): OperatorContextState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function setOperatorRangePreset(range: OperatorRangePreset): void {
  update((current) => ({ ...current, range, paused: range === 'live' ? current.paused : false }));
}

export function setOperatorCustomRange(customFrom: string, customTo: string): void {
  update((current) => ({ ...current, range: 'custom', customFrom, customTo, paused: false }));
}

export function setOperatorPaused(paused: boolean): void {
  update((current) => ({ ...current, paused: current.range === 'live' ? paused : false }));
}

export function refreshOperatorData(): void {
  ensureHydrated();
  update((current) => ({ ...current, refreshVersion: current.refreshVersion + 1 }));
}

export function operatorCustomRangeValid(value: Pick<OperatorContextState, 'customFrom' | 'customTo'>): boolean {
  const from = Date.parse(value.customFrom);
  const to = Date.parse(value.customTo);
  return Number.isFinite(from) && Number.isFinite(to) && from < to;
}

export function operatorRangeSelection(value: OperatorContextState): string {
  if (value.range !== 'custom') return value.range;
  if (!operatorCustomRangeValid(value)) return '1h';
  return `custom|${new Date(value.customFrom).toISOString()}|${new Date(value.customTo).toISOString()}`;
}

/** Clears the singleton between isolated DOM tests; production code never calls this. */
export function resetOperatorContextForTests(): void {
  listeners.clear();
  if (typeof window !== 'undefined') window.removeEventListener('popstate', syncFromLocation);
  state = { ...initialState };
  hydrated = false;
}
