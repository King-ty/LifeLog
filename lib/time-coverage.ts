import type { Entry } from './core.ts';

/** The same ID remains editable from either end of a day boundary. */
export function dayPortion(
  entry: Pick<Entry, 'startedAt' | 'endedAt'>,
  bounds: { start: number; end: number },
  now: number,
) {
  const from = Date.parse(entry.startedAt),
    to = entry.endedAt ? Date.parse(entry.endedAt) : now;
  const start = Math.max(from, bounds.start),
    end = Math.min(to, bounds.end);
  const dayMs = Math.max(0, end - start),
    totalMs = Math.max(0, to - from);
  return { start, end, dayMs, totalMs, crosses: dayMs < totalMs };
}
