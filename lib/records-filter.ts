import {
  categoryIncludes,
  rangeBounds,
  type Conflict,
  type Entry,
  type Workspace,
} from './core.ts';

export type RecordRange = { from: string; to: string } | null;

export type RecordFilter = {
  mode: string;
  search: string;
  category: string;
  tag: string;
  bounds: { start: number; end: number } | null;
};

export function recordRangeBounds(
  range: RecordRange,
  zone: string,
): { start: number; end: number } | null {
  return range ? rangeBounds(range.from, range.to, zone) : null;
}

/**
 * Records list filtering. A date range only lists finished entries whose
 * interval overlaps the range and are not awaiting conflict resolution, so
 * period totals stay consistent with the analytics page.
 */
export function filterRecords(
  workspace: Workspace,
  filter: RecordFilter,
  conflicts?: Conflict[],
): Entry[] {
  const query = filter.search.toLowerCase();
  return workspace.entries
    .filter(
      (entry) =>
        (filter.mode === 'trash' ? !!entry.deletedAt : !entry.deletedAt) &&
        (filter.mode !== 'incomplete' || !entry.description.trim()) &&
        (!query || entry.description.toLowerCase().includes(query)) &&
        (filter.category === 'all' ||
          categoryIncludes(workspace, filter.category, entry.categoryId)) &&
        (filter.tag === 'all' || entry.tagIds.includes(filter.tag)) &&
        (!filter.bounds ||
          (entry.endedAt &&
            Date.parse(entry.startedAt) < filter.bounds.end &&
            Date.parse(entry.endedAt) > filter.bounds.start &&
            !conflicts?.some(
              (c) => c.collection === 'entries' && c.entityId === entry.id,
            ))),
    )
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}
