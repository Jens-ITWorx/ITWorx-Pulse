export type SpatialViewport = 'desktop' | 'tablet' | 'mobile' | 'wallboard';
export type SpatialPlacement = { x: number; y: number; w: number; h: number; visible?: boolean };
export type SpatialItem = { id: string; placement: SpatialPlacement };

export const spatialColumns: Record<SpatialViewport, number> = { desktop: 18, tablet: 8, mobile: 1, wallboard: 24 };

function integer(value: unknown, fallback: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return number;
}

export function normalizePlacement(value: Record<string, unknown> | undefined, viewport: SpatialViewport): SpatialPlacement {
  const columns = spatialColumns[viewport];
  const w = viewport === 'mobile' ? 1 : Math.min(columns, Math.max(1, integer(value?.w, viewport === 'tablet' ? 8 : 6)));
  return {
    x: viewport === 'mobile' ? 0 : Math.min(columns - w, Math.max(0, integer(value?.x, 0))),
    y: Math.max(0, integer(value?.y, 0)),
    w,
    h: Math.max(1, Math.min(24, integer(value?.h, 4))),
    visible: value?.visible !== false,
  };
}

export function overlaps(left: SpatialPlacement, right: SpatialPlacement): boolean {
  if (left.visible === false || right.visible === false) return false;
  return left.x < right.x + right.w && left.x + left.w > right.x && left.y < right.y + right.h && left.y + left.h > right.y;
}

export function resolvePlacement(candidate: SpatialPlacement, others: readonly SpatialItem[], viewport: SpatialViewport): SpatialPlacement {
  if (viewport === 'mobile') return { ...normalizePlacement(candidate as unknown as Record<string, unknown>, viewport), x: 0, w: 1 };
  let next = normalizePlacement(candidate as unknown as Record<string, unknown>, viewport);
  const bounded = others.filter((item) => item.placement.visible !== false);
  for (let attempts = 0; attempts < bounded.length + 4; attempts += 1) {
    const collisions = bounded.filter((item) => overlaps(next, item.placement));
    if (collisions.length === 0) return next;
    next = { ...next, y: Math.max(...collisions.map((item) => item.placement.y + item.placement.h)) };
  }
  return next;
}

export function movePlacement(current: SpatialPlacement, dx: number, dy: number, others: readonly SpatialItem[], viewport: SpatialViewport): SpatialPlacement {
  const columns = spatialColumns[viewport];
  const candidate = { ...current, x: Math.min(columns - current.w, Math.max(0, current.x + Math.round(dx))), y: Math.max(0, current.y + Math.round(dy)) };
  return resolvePlacement(candidate, others, viewport);
}

export function resizePlacement(current: SpatialPlacement, dw: number, dh: number, others: readonly SpatialItem[], viewport: SpatialViewport): SpatialPlacement {
  const columns = spatialColumns[viewport];
  const candidate = { ...current, w: viewport === 'mobile' ? 1 : Math.min(columns - current.x, Math.max(1, current.w + Math.round(dw))), h: Math.max(1, Math.min(24, current.h + Math.round(dh))) };
  return resolvePlacement(candidate, others, viewport);
}

export function spatialStyle(value: Record<string, unknown> | undefined, viewport: SpatialViewport): Record<string, string> {
  const placement = normalizePlacement(value, viewport);
  if (viewport === 'mobile') return { '--widget-span': '1' };
  return {
    '--widget-span': String(placement.w),
    gridColumn: `${placement.x + 1} / span ${placement.w}`,
    gridRow: `${placement.y + 1} / span ${placement.h}`,
  };
}
