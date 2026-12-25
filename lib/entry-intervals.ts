import {
  localInput,
  zonedInputToISO,
  rangeBounds,
  type Entry,
} from './core.ts';

export type TimeInterval = { start: number; end: number };

/** Retain a known instant when a wall-clock hour occurs twice during DST. */
export function resolveEntryInput(
  value: string,
  zone: string,
  original?: string | number | null,
) {
  if (
    original != null &&
    localInput(original, zone, value.length > 16) === value
  )
    return new Date(original).toISOString();
  return zonedInputToISO(value, zone);
}

/** Union of recorded time, clipped to a range. Running timers occupy time up to now. */
export function recordedIntervals(
  entries: Entry[],
  start: number,
  end: number,
  now: number,
  excludeId?: string,
): TimeInterval[] {
  const intervals = entries
    .filter((e) => !e.deletedAt && e.id !== excludeId)
    .map((e) => ({
      start: Math.max(start, Date.parse(e.startedAt)),
      end: Math.min(end, e.endedAt ? Date.parse(e.endedAt) : now),
    }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start);
  const merged: TimeInterval[] = [];
  for (const interval of intervals) {
    const last = merged.at(-1);
    if (last && interval.start <= last.end)
      last.end = Math.max(last.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
}

export function unrecordedIntervals(
  entries: Entry[],
  start: number,
  end: number,
  now: number,
): TimeInterval[] {
  const limit = Math.min(end, now);
  if (limit <= start) return [];
  const gaps: TimeInterval[] = [];
  let cursor = start;
  for (const interval of recordedIntervals(entries, start, limit, now)) {
    if (interval.start > cursor)
      gaps.push({ start: cursor, end: interval.start });
    cursor = interval.end;
  }
  if (cursor < limit) gaps.push({ start: cursor, end: limit });
  return gaps;
}

/** Inward rounding avoids including recorded seconds in minute-based inputs. */
export function wholeMinuteInterval(
  interval: TimeInterval,
): TimeInterval | null {
  const start = Math.ceil(interval.start / 60000) * 60000;
  const end = Math.floor(interval.end / 60000) * 60000;
  return end > start ? { start, end } : null;
}

/**
 * Default range for a manual entry on `date`: the latest whole-minute gap on
 * that day, capped to one hour. Returns null when the day has not started yet.
 */
export function defaultEntryInterval(
  entries: Entry[],
  date: string,
  zone: string,
  now: number,
): TimeInterval | null {
  const bounds = rangeBounds(date, date, zone);
  if (bounds.start >= now) return null;
  const gap = unrecordedIntervals(entries, bounds.start, bounds.end, now)
    .map(wholeMinuteInterval)
    .filter((i): i is TimeInterval => !!i)
    .at(-1);
  const until =
    gap?.end ?? Math.floor(Math.min(bounds.end, now) / 60000) * 60000;
  const from = Math.max(gap?.start ?? bounds.start, until - 3600000);
  return { start: from, end: until };
}

export function overlapDetails(
  entries: Entry[],
  start: number,
  end: number,
  now: number,
  excludeId?: string,
) {
  const matches = entries.filter(
    (e) =>
      !e.deletedAt &&
      e.id !== excludeId &&
      Date.parse(e.startedAt) < end &&
      (e.endedAt ? Date.parse(e.endedAt) : now) > start,
  );
  const totalMs = recordedIntervals(matches, start, end, now).reduce(
    (sum, i) => sum + i.end - i.start,
    0,
  );
  return { count: matches.length, totalMs };
}

/** Count how many of the candidate entries overlap any other finished,
 * non-deleted entry. Running and deleted entries never count as overlaps. */
export function countOverlappingEntries(
  entries: Pick<Entry, 'id' | 'startedAt' | 'endedAt' | 'deletedAt'>[],
  candidateIds: Iterable<string>,
) {
  const candidates = new Set(candidateIds);
  if (!candidates.size) return 0;
  const intervals = entries
    .filter((e) => !e.deletedAt && e.endedAt)
    .map((e) => ({
      id: e.id,
      start: Date.parse(e.startedAt),
      end: Date.parse(e.endedAt!),
    }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const overlapping = new Set<string>();
  let maxEnd = -Infinity,
    maxId = '';
  for (const cur of intervals) {
    if (cur.start < maxEnd) {
      overlapping.add(cur.id);
      overlapping.add(maxId);
    }
    if (cur.end > maxEnd) {
      maxEnd = cur.end;
      maxId = cur.id;
    }
  }
  let count = 0;
  for (const id of candidates) if (overlapping.has(id)) count++;
  return count;
}
