import { request, type Operation } from './operation.ts';
import { AppError } from './errors.ts';
import type { Entry } from './core.ts';

type Group = { id: string; totalMs: number };
type Day = { totalMs: number; categoryTotals: Record<string, number> };

// Send only positions, not names or raw records. Fold one page before
// preparing the next. Keep the original ordering of the public rows.
export function* sumReportPages(
  entries: Entry[],
  bounds: { start: number; end: number },
  dayBounds: { start: number; end: number }[],
  categories: (Group & { parentId: string | null })[],
  tags: Group[],
  daily: Day[],
  taskTotals: Map<string, number>,
): Operation<number> {
  const categoryIndex = new Map(categories.map((c, i) => [c.id, i]));
  const parents = categories.map(
    (c) => categoryIndex.get(c.parentId || '') ?? -1,
  );
  const tagIndex = new Map(tags.map((t, i) => [t.id, i]));
  const days = dayBounds.map(
    ({ start, end }) => [start, end] as [number, number],
  );
  let unassigned = 0;
  for (let i = 0; i < entries.length;) {
    // Bound both the count of entries and the total number of tag positions.
    let end = i,
      count = 0;
    while (end < entries.length && end - i < 256) {
      const size = entries[end].tagIds.length;
      if (end > i && count + size > 65536) break;
      count += size;
      end++;
    }
    const page = entries.slice(i, end);
    i = end;
    const taskIds: string[] = [];
    const rows = page.map(
      (entry): [number, number, number, number[], number] => [
        Math.max(bounds.start, Date.parse(entry.startedAt)),
        Math.min(bounds.end, Date.parse(entry.endedAt!)),
        categoryIndex.get(entry.categoryId || '') ?? -1,
        entry.tagIds.flatMap((id) => tagIndex.get(id) ?? []),
        entry.taskId ? taskIds.push(entry.taskId) - 1 : -1,
      ],
    );
    const totals = yield* request('breakdown', { rows, days, parents });
    if (
      !totals ||
      !Number.isFinite(totals.unassigned) ||
      !Array.isArray(totals.daily)
    )
      throw new AppError('core.command');
    for (const [pos, ms] of Object.entries(totals.categories))
      categories[Number(pos)].totalMs += ms;
    for (const [pos, ms] of Object.entries(totals.tags))
      tags[Number(pos)].totalMs += ms;
    for (const [pos, ms] of Object.entries(totals.tasks)) {
      const id = taskIds[Number(pos)];
      taskTotals.set(id, (taskTotals.get(id) ?? 0) + ms);
    }
    for (const [day, root, ms] of totals.daily) {
      const id = categories[root]?.id ?? 'none';
      daily[day].totalMs += ms;
      const bucket = daily[day].categoryTotals;
      bucket[id] = (bucket[id] ?? 0) + ms;
    }
    unassigned += totals.unassigned;
  }
  return unassigned;
}
