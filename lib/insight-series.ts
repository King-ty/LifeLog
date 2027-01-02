import { runInline, run } from './operation.ts';
import {
  validDate,
  rangeBounds,
  shiftDate,
  timeLabel,
  reportProgram,
  type Workspace,
  type Entry,
} from './core.ts';
import type { InsightReport } from './insights.ts';

export type TimeSegment = {
  entry: Entry;
  start: number;
  end: number;
  lane: number;
  categoryId: string;
  color: string;
};
export function categoryRoots(r: InsightReport) {
  const categories = new Map(r.categories.map((c) => [c.id, c]));
  const result = new Map<string, { id: string; color: string }>();
  for (const c of r.categories) {
    let root = c;
    const visited = new Set<string>();
    while (root.parentId && !visited.has(root.id)) {
      visited.add(root.id);
      const next = categories.get(root.parentId);
      if (!next) break;
      root = next;
    }
    result.set(c.id, { id: root.id, color: root.color });
  }
  return result;
}

/** Clip first, then allocate independent lanes. The axis is real elapsed time
 * within the selected local day, so repeated/missing DST hours stay explicit. */
export function daySegments(r: InsightReport, date: string) {
  const bounds = rangeBounds(date, date, r.timeZone);
  const start = Math.max(bounds.start, r.startAt),
    end = Math.min(bounds.end, r.endAt);
  const roots = categoryRoots(r);
  const segments: TimeSegment[] =
    end <= start
      ? []
      : r.entries
          .filter(
            (e) =>
              Date.parse(e.startedAt) < end && Date.parse(e.endedAt!) > start,
          )
          .map((entry) => ({
            entry,
            start: Math.max(start, Date.parse(entry.startedAt)),
            end: Math.min(end, Date.parse(entry.endedAt!)),
            lane: 0,
            categoryId: roots.get(entry.categoryId || '')?.id || 'none',
            color: roots.get(entry.categoryId || '')?.color || '#9aa4b7',
          }))
          .sort(
            (a, b) =>
              a.start - b.start ||
              a.end - b.end ||
              a.entry.id.localeCompare(b.entry.id),
          );
  const heap: { end: number; lane: number }[] = [];
  let laneCount = 0;
  for (const s of segments) {
    if (heap.length && heap[0].end <= s.start) {
      s.lane = heap[0].lane;
      heap[0] = { end: s.end, lane: s.lane };
      let i = 0;
      while (true) {
        let child = i * 2 + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && heap[child + 1].end < heap[child].end)
          child++;
        if (heap[i].end <= heap[child].end) break;
        [heap[i], heap[child]] = [heap[child], heap[i]];
        i = child;
      }
    } else {
      s.lane = laneCount++;
      heap.push({ end: s.end, lane: s.lane });
      let i = heap.length - 1;
      while (i > 0) {
        const parent = (i - 1) >>> 1;
        if (heap[parent].end <= heap[i].end) break;
        [heap[parent], heap[i]] = [heap[i], heap[parent]];
        i = parent;
      }
    }
  }
  const ticks = [];
  for (let at = bounds.start; at < bounds.end; at += 3600000) {
    ticks.push({
      at,
      label: timeLabel(at, r.timeZone),
      fraction: (at - bounds.start) / (bounds.end - bounds.start),
    });
  }
  return {
    ...bounds,
    segments,
    laneCount,
    ticks,
    hours: (bounds.end - bounds.start) / 3600000,
    totalMs: segments.reduce((sum, s) => sum + s.end - s.start, 0),
  };
}

export type TrendBucket = {
  from: string;
  to: string;
  totalMs: number;
  elapsedDays: number;
  future: boolean;
};
export function trendSeries(r: InsightReport, unit: 'day' | 'week' | 'month') {
  const result: TrendBucket[] = [];
  for (const d of r.daily) {
    const weekday = (new Date(d.date + 'T12:00Z').getUTCDay() + 6) % 7;
    const key =
      unit === 'month'
        ? d.date.slice(0, 7) + '-01'
        : unit === 'week'
          ? shiftDate(d.date, -weekday)
          : d.date;
    const start = rangeBounds(d.date, d.date, r.timeZone).start;
    const future = start >= r.endAt;
    let row = result.at(-1);
    if (
      !row ||
      (unit === 'month'
        ? row.from.slice(0, 7) !== d.date.slice(0, 7)
        : unit === 'week'
          ? shiftDate(
              row.from,
              -((new Date(row.from + 'T12:00Z').getUTCDay() + 6) % 7),
            ) !== key
          : row.from !== d.date)
    ) {
      row = {
        from: d.date,
        to: d.date,
        totalMs: 0,
        elapsedDays: 0,
        future: true,
      };
      result.push(row);
    }
    row.to = d.date;
    row.totalMs += d.totalMs;
    if (!future) row.elapsedDays++;
    row.future = row.future && future;
  }
  return result;
}

export function annualSummary(
  r: InsightReport,
  unfiltered: InsightReport,
  notes: { date: string; deletedAt: string | null }[],
) {
  const elapsed = r.daily.filter(
    (d) => rangeBounds(d.date, d.date, r.timeZone).start < r.endAt,
  );
  const active = elapsed.filter((d) => d.totalMs > 0);
  const most =
    [...active].sort(
      (a, b) => b.totalMs - a.totalMs || a.date.localeCompare(b.date),
    )[0] || null;
  const months = trendSeries(r, 'month');
  const knownDays = new Set(
    unfiltered.daily.filter((d) => d.totalMs > 0).map((d) => d.date),
  );
  return {
    activeDays: active.length,
    elapsedDays: elapsed.length,
    most,
    averageActiveMs: active.length ? r.totalMs / active.length : 0,
    months,
    knownDays,
    noteCount: notes.filter(
      (n) => !n.deletedAt && n.date >= r.from && n.date <= r.to,
    ).length,
  };
}

export function calendarMonth(year: number, month: number) {
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const offset = (new Date(first + 'T12:00Z').getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return [
    ...Array(offset).fill(null),
    ...Array.from({ length: days }, (_, i) => shiftDate(first, i)),
  ] as (string | null)[];
}

/** Only past matching month/day dates that actually contain archived content.
 * Bucket candidates in one pass; do not rescan the entire archive per year. */
export function* onThisDayProgram(
  workspace: Workspace,
  date: string,
  zone: string,
  now: number,
  excludedIds: string[] = [],
) {
  const targetYear = Number(date.slice(0, 4)),
    suffix = date.slice(4);
  const buckets = new Map<string, { entries: Entry[]; notes: number }>();
  const excluded = new Set(excludedIds);
  const bounds = new Map<string, { start: number; end: number } | null>();
  const bucket = (day: string) => {
    if (!buckets.has(day)) buckets.set(day, { entries: [], notes: 0 });
    return buckets.get(day)!;
  };
  for (const e of workspace.entries) {
    if (e.deletedAt || !e.endedAt || excluded.has(e.id)) continue;
    const start = Date.parse(e.startedAt),
      end = Math.min(now, Date.parse(e.endedAt));
    if (end <= start) continue;
    // UTC gives a conservative year range. Only the candidate civil day
    // needs the exact zone/DST conversion, once for each distinct year.
    const margin = 36 * 3600_000;
    const first = new Date(start - margin).getUTCFullYear(),
      last = Math.min(targetYear - 1, new Date(end + margin).getUTCFullYear());
    for (let year = Math.max(1900, first); year <= last; year++) {
      const day = year + suffix;
      if (!bounds.has(day))
        bounds.set(day, validDate(day) ? rangeBounds(day, day, zone) : null);
      const b = bounds.get(day);
      if (!b) continue;
      if (start < b.end && end > b.start) bucket(day).entries.push(e);
    }
  }
  for (const n of workspace.notes)
    if (
      !n.deletedAt &&
      !excluded.has(n.id) &&
      n.date < date &&
      n.date.slice(4) === suffix
    )
      bucket(n.date).notes++;
  const result = [];
  for (const [day, value] of [...buckets].sort(([a], [b]) =>
    b.localeCompare(a),
  )) {
    const r = yield* reportProgram(
      { ...workspace, entries: value.entries },
      day,
      day,
      zone,
      { endAt: now },
    );
    result.push({
      date: day,
      totalMs: r.totalMs,
      recordCount: r.count,
      noteCount: value.notes,
    });
  }
  return result;
}

export function onThisDay(...args: Parameters<typeof onThisDayProgram>) {
  return runInline(onThisDayProgram(...args));
}
export function loadOnThisDay(...args: Parameters<typeof onThisDayProgram>) {
  return run(onThisDayProgram(...args));
}
