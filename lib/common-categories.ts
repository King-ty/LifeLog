import type { Category, Entry } from './core.ts';

/** Pins follow their local order. Rank the remaining active categories by
 * use in the last thirty days, recency, then stable catalog order. */
export function commonCategories(
  categories: readonly Category[],
  entries: readonly Entry[],
  pins: readonly string[],
  now: number,
) {
  const ranks = new Map(pins.map((id, i) => [id, i]));
  const uses = new Map<string, { count: number; at: number }>();
  const since = now - 30 * 86400000;
  for (const e of entries) {
    if (!e.categoryId || e.deletedAt) continue;
    const at = Date.parse(e.startedAt);
    if (at < since || at > now + 60000) continue;
    const prior = uses.get(e.categoryId);
    uses.set(e.categoryId, {
      count: (prior?.count ?? 0) + 1,
      at: Math.max(prior?.at ?? 0, at),
    });
  }
  return categories
    .filter((c) => !c.archivedAt)
    .sort((a, b) => {
      const left = uses.get(a.id),
        right = uses.get(b.id);
      return (
        (ranks.get(a.id) ?? pins.length) - (ranks.get(b.id) ?? pins.length) ||
        (right?.count ?? 0) - (left?.count ?? 0) ||
        (right?.at ?? 0) - (left?.at ?? 0)
      );
    });
}
