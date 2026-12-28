import type { Entry, Plan } from './core.ts';
type Span = { start: number; end: number };
export type DialItem = Span & {
  id: string;
  label: string;
  color: string;
  entry?: Entry;
  plan?: Plan;
};
export type DialSlice = Span & { items: DialItem[]; count: number };

/** Split at starts and ends instead of assigning a permanent lane for the day.
 * Keep at most six visual lanes for any span. Full membership is evaluated
 * only on demand, avoiding quadratic storage on very dense imports. */
export function dialSlices(
  items: readonly DialItem[],
  bounds: Span,
  limit = 6,
): DialSlice[] {
  const edges: { at: number; enter: boolean; item: DialItem }[] = [];
  for (const item of items) {
    const start = Math.max(bounds.start, item.start),
      end = Math.min(bounds.end, item.end);
    if (end > start)
      edges.push(
        { at: start, enter: true, item },
        { at: end, enter: false, item },
      );
  }
  edges.sort(
    (a, b) =>
      a.at - b.at ||
      Number(a.enter) - Number(b.enter) ||
      a.item.id.localeCompare(b.item.id),
  );
  const active = new Map<string, DialItem>();
  const slices: DialSlice[] = [];
  let cursor = bounds.start;
  const flush = (end: number) => {
    if (end <= cursor) return;
    const visible: DialItem[] = [];
    for (const item of active.values()) {
      if (visible.length >= limit) break;
      visible.push(item);
    }
    slices.push({ start: cursor, end, items: visible, count: active.size });
    cursor = end;
  };
  for (const { at, enter, item } of edges) {
    flush(at);
    if (enter) active.set(item.id, item);
    else active.delete(item.id);
  }
  flush(bounds.end);
  return slices;
}

export function concurrentItems(items: readonly DialItem[], slice: Span) {
  return items
    .filter((e) => e.start < slice.end && e.end > slice.start)
    .sort(
      (a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id),
    );
}
export function planDiscrepancy(
  plan: Plan,
  actual: readonly Entry[],
  now: number,
) {
  if (plan.schedule.kind !== 'timed') return;
  let first = Infinity,
    last = -Infinity;
  for (const e of actual) {
    if (e.deletedAt || e.planId !== plan.id) continue;
    first = Math.min(first, Date.parse(e.startedAt));
    last = Math.max(last, e.endedAt ? Date.parse(e.endedAt) : now);
  }
  const start = Date.parse(plan.schedule.start),
    end = Date.parse(plan.schedule.end);
  if (first === Infinity) return { missing: true, lateMs: 0, earlyMs: 0 };
  return {
    missing: false,
    lateMs: Math.max(0, first - start),
    earlyMs: now >= end ? Math.max(0, end - last) : 0,
  };
}
export function dialTime(x: number, y: number, bounds: Span, allowed: Span) {
  const fraction = (Math.atan2(x - 150, 150 - y) / (Math.PI * 2) + 1) % 1;
  const at = bounds.start + fraction * (bounds.end - bounds.start);
  const lower = Math.ceil(allowed.start / 60000) * 60000;
  return Math.max(
    lower,
    Math.min(
      Math.floor((allowed.end - 1) / 60000) * 60000,
      Math.round(at / 60000) * 60000,
    ),
  );
}
