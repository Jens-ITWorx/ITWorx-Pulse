import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { copy } from './copy';
import type { BufferedPoint } from './liveBuffer';

export type CursorSeries = { key: string; label: string; colorIndex: number; points: BufferedPoint[] };

function nearestIndex<T>(items: readonly T[], target: number, timeOf: (item: T) => number): number {
  let left = 0;
  let right = items.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (timeOf(items[middle]) < target) left = middle + 1;
    else right = middle;
  }
  if (left === items.length) return left - 1;
  if (left === 0) return 0;
  return target - timeOf(items[left - 1]) <= timeOf(items[left]) - target ? left - 1 : left;
}

const cursorTimeFormat = new Intl.DateTimeFormat('nl-BE', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

type Props = {
  series: CursorSeries[];
  timestamps: number[];
  start: number;
  end: number;
  sampleTolerance: number;
  valuePosition: (value: number) => number;
  formatValue: (value: number) => string;
  onZoom: (start: number, end: number) => void;
};

export function TimeSeriesCursor({ series, timestamps, start, end, sampleTolerance, valuePosition, formatValue, onZoom }: Props) {
  const [selection, setSelection] = useState<{ time: number; pinned: boolean } | null>(null);
  const [brush, setBrush] = useState<{ start: number; end: number } | null>(null);
  const pressed = useRef<{ time: number; x: number } | null>(null);
  const frame = useRef<number | null>(null);
  const pendingTime = useRef(start);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);

  const active = selection !== null && selection.time >= start && selection.time <= end;
  const time = active ? selection.time : end;
  const currentIndex = nearestIndex(timestamps, time, (timestamp) => timestamp);
  const timeText = cursorTimeFormat.format(time);
  const ratio = (time - start) / Math.max(1, end - start);
  const values = active ? series.map((item) => {
    const point = item.points[nearestIndex(item.points, time, (sample) => sample.timestamp)];
    const matches = point && Math.abs(time - point.timestamp) <= sampleTolerance && point.value != null && Number.isFinite(point.value);
    return { ...item, value: matches ? point.value : null, timestamp: matches ? point.timestamp : null };
  }) : [];

  function pointerTime(event: PointerEvent<HTMLDivElement>): number {
    const bounds = event.currentTarget.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - bounds.left) / Math.max(1, bounds.width)));
    return start + fraction * (end - start);
  }

  function timeFromPointer(event: PointerEvent<HTMLDivElement>): number {
    const raw = pointerTime(event);
    const time = timestamps[nearestIndex(timestamps, raw, (timestamp) => timestamp)];
    return Math.abs(raw - time) <= sampleTolerance ? time : raw;
  }

  return <div
    className="metric-cursor-target"
    role="slider"
    tabIndex={0}
    aria-label={copy.metrics.inspectTime}
    aria-valuemin={0}
    aria-valuemax={timestamps.length - 1}
    aria-valuenow={currentIndex}
    aria-valuetext={active ? [timeText, ...values.map((item) => item.label + ' · ' + (item.value === null ? copy.metrics.noMeasurement : formatValue(item.value)))].join('; ') : timeText}
    onFocus={() => setSelection((selected) => selected ?? { time: end, pinned: false })}
    onBlur={() => setSelection((selected) => selected?.pinned ? selected : null)}
    onPointerMove={(event) => {
      if (pressed.current && event.pointerType !== 'touch' && Math.abs(pressed.current.x - event.clientX) >= 7) {
        setBrush({ start: pressed.current.time, end: pointerTime(event) });
        return;
      }
      if (selection?.pinned || event.pointerType === 'touch' || pressed.current) return;
      pendingTime.current = timeFromPointer(event);
      if (frame.current !== null) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        setSelection((selected) => selected?.pinned ? selected : { time: pendingTime.current, pinned: false });
      });
    }}
    onPointerLeave={() => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      setSelection((selected) => selected?.pinned ? selected : null);
    }}
    onPointerDown={(event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      pressed.current = { time: pointerTime(event), x: event.clientX };
      if (event.pointerType !== 'touch') event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerCancel={() => { pressed.current = null; setBrush(null); }}
    onPointerUp={(event) => {
      const initial = pressed.current;
      pressed.current = null;
      setBrush(null);
      if (!initial) return;
      const endTime = pointerTime(event);
      if (event.pointerType !== 'touch' && Math.abs(initial.x - event.clientX) >= 7) {
        const first = timestamps[nearestIndex(timestamps, Math.min(initial.time, endTime), (sample) => sample)];
        const last = timestamps[nearestIndex(timestamps, Math.max(initial.time, endTime), (sample) => sample)];
        if (last > first) {
          setSelection(null);
          onZoom(first, last);
        }
        return;
      }
      if (Math.abs(initial.x - event.clientX) >= 7) return;
      const picked = timeFromPointer(event);
      setSelection((selected) => selected?.pinned ? null : { time: picked, pinned: true });
    }}
    onKeyDown={(event) => {
      if (event.key === 'Escape') { setSelection(null); return; }
      const offsets: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -timestamps.length, End: timestamps.length };
      const offset = offsets[event.key];
      if (offset === undefined) return;
      event.preventDefault();
      const index = Math.min(timestamps.length - 1, Math.max(0, currentIndex + offset));
      setSelection({ time: timestamps[index], pinned: false });
    }}
  >
    {brush && <span className="metric-cursor-brush" aria-hidden="true" style={{
      left: (Math.min(brush.start, brush.end) - start) / Math.max(1, end - start) * 100 + '%',
      width: Math.abs(brush.end - brush.start) / Math.max(1, end - start) * 100 + '%',
    }} />}
    {!brush && active && <>
      <span className="metric-cursor-line" style={{ left: ratio * 100 + '%' }} aria-hidden="true" />
      {values.map((item) => item.value !== null && item.timestamp !== null &&
        <span key={item.key} aria-hidden="true" className={'metric-cursor-dot metric-legend-swatch--' + item.colorIndex}
          style={{ left: (item.timestamp - start) / Math.max(1, end - start) * 100 + '%', top: valuePosition(item.value) * 100 + '%' }} />)}
      <div className="metric-time-tooltip" data-side={ratio < .5 ? 'right' : 'left'} data-pinned={selection.pinned}>
        <div className="metric-tooltip-heading"><time dateTime={new Date(time).toISOString()}>{timeText}</time>{selection.pinned && <small>{copy.metrics.pinned}</small>}</div>
        <dl>{values.slice(0, 5).map((item) => <div key={item.key}>
          <dt><span className={'metric-legend-swatch metric-legend-swatch--' + item.colorIndex} aria-hidden="true" />{item.label}</dt>
          <dd>{item.value === null ? copy.metrics.noMeasurement : formatValue(item.value)}</dd>
        </div>)}</dl>
        {values.length > 5 && <small className="metric-tooltip-overflow">+{values.length - 5} {copy.metrics.seriesCount}</small>}
      </div>
    </>}
  </div>;
}
