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
  const { bounds, category, mode, tag } = filter;
  const query = filter.search.toLowerCase();
  const trash = mode === 'trash';
  const excluded =
    bounds && conflicts?.length
      ? new Set(
          conflicts
            .filter((c) => c.collection === 'entries')
            .map((c) => c.entityId),
        )
      : null;

  // An imported archive can be in any order. Parse once per candidate,
  // including when filtering a date range, and keep the source rows intact.
  const matches: { entry: Entry; start: number }[] = [];
  for (const entry of workspace.entries) {
    if (Boolean(entry.deletedAt) !== trash) continue;
    if (mode === 'incomplete' && entry.description.trim()) continue;
    if (query && !entry.description.toLowerCase().includes(query)) continue;
    if (
      category !== 'all' &&
      !categoryIncludes(workspace, category, entry.categoryId)
    )
      continue;
    if (tag !== 'all' && !entry.tagIds.includes(tag)) continue;
    const start = Date.parse(entry.startedAt);
    if (bounds) {
      if (!entry.endedAt || excluded?.has(entry.id)) continue;
      const overlaps =
        start < bounds.end && Date.parse(entry.endedAt) > bounds.start;
      if (!overlaps) continue;
    }
    matches.push({ entry, start });
  }
  return matches.sort((a, b) => b.start - a.start).map(({ entry }) => entry);
}
