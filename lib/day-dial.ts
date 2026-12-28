import type { Entry } from './core.ts';
type Span = { start: number; end: number };
export type DialItem = Span & {
  id: string;
  label: string;
  color: string;
  entry?: Entry;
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
