import { COLORS, ICONS, uid, type Category, type Workspace } from './core.ts';

/** Create a top-level category from any picker with an automatic color.
 * Typing the name of an active top-level category reuses it instead of failing. */
export function addQuickCategory(
  w: Workspace,
  rawName: string,
  at = new Date().toISOString(),
): { category: Category; created: boolean } {
  const name = rawName.trim();
  if (!name) throw new Error('请填写分类名称');
  const existing = w.categories.find(
    (c) => c.parentId === null && c.name === name,
  );
  if (existing) {
    if (!existing.archivedAt) return { category: existing, created: false };
    throw new Error('该层级已经有同名分类');
  }
  const activeCount = w.categories.filter((c) => !c.archivedAt).length;
  const category: Category = {
    id: uid(),
    name,
    color: COLORS[activeCount % COLORS.length],
    icon: ICONS[0],
    style: 'soft',
    parentId: null,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
  };
  w.categories.push(category);
  return { category, created: true };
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
