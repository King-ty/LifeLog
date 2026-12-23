import { COLORS, type Workspace } from './core.ts';

/** Default color for a new category, rotating through the palette so
 * consecutively created categories do not all look the same. */
export function nextCategoryColor(w: Pick<Workspace, 'categories'>) {
  const activeCount = w.categories.filter((c) => !c.archivedAt).length;
  return COLORS[activeCount % COLORS.length];
}

/** Entry counts per category (including descendants, matching categoryIncludes)
 * and per tag, computed in one pass over non-deleted entries. */
export function taxonomyCounts(w: Pick<Workspace, 'categories' | 'entries'>) {
  const parents = new Map(w.categories.map((c) => [c.id, c.parentId]));
  const categories = new Map<string, number>();
  const tags = new Map<string, number>();
  for (const entry of w.entries) {
    if (entry.deletedAt) continue;
    const seen = new Set<string>();
    let id = entry.categoryId;
    while (id && !seen.has(id)) {
      seen.add(id);
      categories.set(id, (categories.get(id) || 0) + 1);
      id = parents.get(id) || null;
    }
    for (const tagId of new Set(entry.tagIds))
      tags.set(tagId, (tags.get(tagId) || 0) + 1);
  }
  return { categories, tags };
}
