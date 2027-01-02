import { rangeBounds } from './clock.ts';
import { shiftDate, categoryIncludes, type Workspace } from '../../lib/core.ts';
import { intervalCoverage } from './time-coverage.ts';

export function report(
  w: Workspace,
  from: string,
  to: string,
  zone: string,
  options: {
    categoryId?: string;
    tagId?: string;
    search?: string;
    excludedIds?: string[];
    /** Clip actual time at this instant; never includes running timers. */
    endAt?: number;
  } = {},
) {
  const bounds = rangeBounds(from, to, zone);
  const calendarMs = bounds.end - bounds.start;
  if (options.endAt !== undefined) {
    if (!Number.isFinite(options.endAt)) throw new Error('无效时间');
    bounds.end = Math.max(bounds.start, Math.min(bounds.end, options.endAt));
  }
  // Calculate local-day boundaries once, before scanning entries. Sparse category
  // buckets avoid allocating categories × days and double-counting parents.
  const daily: {
    date: string;
    totalMs: number;
    categoryTotals: Record<string, number>;
  }[] = [];
  const dayBounds: { start: number; end: number }[] = [];
  for (let date = from; date <= to; date = shiftDate(date, 1)) {
    if (daily.length >= 366) throw new Error('一次分析最多支持 366 天');
    daily.push({ date, totalMs: 0, categoryTotals: {} });
    dayBounds.push(rangeBounds(date, date, zone));
  }
  const excluded = new Set(options.excludedIds || []);
  let excludedCount = 0,
    runningCount = 0,
    runningFrom = Infinity;
  const eligible = w.entries.filter((e) => {
    if (
      e.deletedAt ||
      bounds.end <= bounds.start ||
      (options.categoryId &&
        !categoryIncludes(w, options.categoryId, e.categoryId)) ||
      (options.tagId && !e.tagIds.includes(options.tagId)) ||
      (options.search &&
        !e.description.toLowerCase().includes(options.search.toLowerCase())) ||
      Date.parse(e.startedAt) >= bounds.end ||
      (e.endedAt && Date.parse(e.endedAt) <= bounds.start)
    )
      return false;
    if (excluded.has(e.id)) {
      excludedCount++;
      return false;
    }
    if (!e.endedAt) {
      runningCount++;
      if (options.endAt !== undefined)
        runningFrom = Math.min(
          runningFrom,
          Math.max(bounds.start, Date.parse(e.startedAt)),
        );
      return false;
    }
    return true;
  });
  const entries = eligible;
  const intervals = entries
    .map((e) => [
      Math.max(bounds.start, Date.parse(e.startedAt)),
      Math.min(bounds.end, Date.parse(e.endedAt!)),
    ])
    .sort((a, b) => a[0] - b[0]);
  const { coveredMs, overlapMs, totalMs, occupiedMs } = intervalCoverage(
    intervals,
    runningFrom,
    bounds.end,
  );
  const elapsedMs = bounds.end - bounds.start;
  const categories = w.categories.map((c) => ({ ...c, totalMs: 0 }));
  const tags = w.tags.map((t) => ({ ...t, totalMs: 0 }));
  const categoriesById = new Map(categories.map((c) => [c.id, c]));
  const tagsById = new Map(tags.map((t) => [t.id, t]));
  const roots = new Map<string, string>();
  let uncategorizedMs = 0;
  const taskTotals = new Map<string, number>();
  for (const e of entries) {
    const ms =
      Math.min(bounds.end, Date.parse(e.endedAt!)) -
      Math.max(bounds.start, Date.parse(e.startedAt));
    if (e.taskId)
      taskTotals.set(e.taskId, (taskTotals.get(e.taskId) || 0) + ms);
    const entryStart = Math.max(bounds.start, Date.parse(e.startedAt));
    const entryEnd = Math.min(bounds.end, Date.parse(e.endedAt!));
    let root = roots.get(e.categoryId || 'none');
    if (!root) {
      let ancestor = categoriesById.get(e.categoryId || '');
      const visited = new Set<string>();
      root = 'none';
      while (ancestor && !visited.has(ancestor.id)) {
        visited.add(ancestor.id);
        root = ancestor.id;
        ancestor = categoriesById.get(ancestor.parentId || '');
      }
      roots.set(e.categoryId || 'none', root);
    }
    let low = 0,
      high = dayBounds.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (dayBounds[mid].end <= entryStart) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < daily.length && dayBounds[i].start < entryEnd; i++) {
      const portion = Math.max(
        0,
        Math.min(dayBounds[i].end, entryEnd) -
          Math.max(dayBounds[i].start, entryStart),
      );
      daily[i].totalMs += portion;
      daily[i].categoryTotals[root] =
        (daily[i].categoryTotals[root] || 0) + portion;
    }
    let c = categoriesById.get(e.categoryId || '');
    if (!c) uncategorizedMs += ms;
    const seen = new Set<string>();
    while (c && !seen.has(c.id)) {
      seen.add(c.id);
      c.totalMs += ms;
      c = categoriesById.get(c.parentId || '');
    }
    for (const id of e.tagIds) {
      const t = tagsById.get(id);
      if (t) t.totalMs += ms;
    }
  }
  return {
    from,
    to,
    timeZone: zone,
    startAt: bounds.start,
    endAt: bounds.end,
    excludedCount,
    runningCount,
    totalMs,
    coveredMs,
    overlapMs,
    occupiedMs,
    elapsedMs,
    calendarMs,
    unrecordedMs: Math.max(0, elapsedMs - occupiedMs),
    remainingMs: Math.max(0, calendarMs - elapsedMs),
    count: entries.length,
    entries,
    categories: categories.sort((a, b) => b.totalMs - a.totalMs),
    tags: tags.sort((a, b) => b.totalMs - a.totalMs),
    uncategorizedMs,
    daily,
    tasks: (w.tasks || [])
      .map((t) => ({
        id: t.id,
        title: t.title,
        deletedAt: t.deletedAt,
        completedAt: t.completedAt,
        estimateMinutes: t.estimateMinutes,
        totalMs: taskTotals.get(t.id) || 0,
      }))
      .filter((t) => t.totalMs > 0)
      .sort((a, b) => b.totalMs - a.totalMs),
  };
}
