import {
  canonical,
  clone,
  mergeWorkspaces,
  validateWorkspace,
  type Workspace,
} from './core.ts';

// Only used when joining a selected repository for the first time. Normal sync
// continues to require a common workspace identity and a trusted baseline.
export function joinWorkspace(local: Workspace, remote: Workspace) {
  validateWorkspace(local);
  validateWorkspace(remote);
  const incoming = clone(local);
  const categoryIds = new Map<string, string>();
  const tagIds = new Map<string, string>();
  const semantic = (value: object) => {
    const {
      id: _id,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...fields
    } = value as Record<string, unknown>;
    return canonical(fields);
  };
  const categories = new Map<string, Workspace['categories'][number]>();
  function mapCategory(id: string): string {
    if (categoryIds.has(id)) return categoryIds.get(id)!;
    const source = local.categories.find((c) => c.id === id)!;
    const mapped = {
      ...source,
      parentId: source.parentId ? mapCategory(source.parentId) : null,
    };
    // Same ID keeps its history (including tombstones/conflicting edits).
    const candidates = remote.categories.some((c) => c.id === id)
      ? []
      : remote.categories.filter(
          (c) =>
            !local.categories.some((l) => l.id === c.id) &&
            semantic(c) === semantic(mapped),
        );
    const match = candidates.length === 1 ? candidates[0] : null;
    const targetId = match?.id || id;
    categoryIds.set(id, targetId);
    categories.set(targetId, clone(match || mapped));
    return targetId;
  }
  for (const c of local.categories) mapCategory(c.id);
  incoming.categories = [...categories.values()];
  const tags = new Map<string, Workspace['tags'][number]>();
  for (const tag of local.tags) {
    const candidates = remote.tags.some((t) => t.id === tag.id)
      ? []
      : remote.tags.filter(
          (t) =>
            !local.tags.some((l) => l.id === t.id) &&
            semantic(t) === semantic(tag),
        );
    const match = candidates.length === 1 ? candidates[0] : null;
    tagIds.set(tag.id, match?.id || tag.id);
    tags.set(match?.id || tag.id, clone(match || tag));
  }
  incoming.tags = [...tags.values()];
  incoming.entries = incoming.entries.map((e) => ({
    ...e,
    categoryId: e.categoryId ? categoryIds.get(e.categoryId)! : null,
    tagIds: [...new Set(e.tagIds.map((id) => tagIds.get(id)!))],
  }));
  incoming.templates = incoming.templates.map((t) => ({
    ...t,
    categoryId: t.categoryId ? categoryIds.get(t.categoryId)! : null,
    tagIds: [...new Set(t.tagIds.map((id) => tagIds.get(id)!))],
  }));
  incoming.tasks = incoming.tasks.map((t) => ({
    ...t,
    categoryId: t.categoryId ? categoryIds.get(t.categoryId)! : null,
    tagIds: [...new Set(t.tagIds.map((id) => tagIds.get(id)!))],
  }));
  incoming.plans = incoming.plans.map((p) => ({
    ...p,
    categoryId: p.categoryId ? categoryIds.get(p.categoryId)! : null,
    tagIds: [...new Set(p.tagIds.map((id) => tagIds.get(id)!))],
  }));
  incoming.planSeries = incoming.planSeries.map((p) => ({
    ...p,
    categoryId: p.categoryId ? categoryIds.get(p.categoryId)! : null,
    tagIds: [...new Set(p.tagIds.map((id) => tagIds.get(id)!))],
  }));
  incoming.habits = incoming.habits.map((h) => ({
    ...h,
    goals: h.goals.map((g) =>
      g.match
        ? {
            ...g,
            match: {
              ...g.match,
              id: (g.match.by === 'category' ? categoryIds : tagIds).get(
                g.match.id,
              )!,
            },
          }
        : g,
    ),
    categoryId: h.categoryId ? categoryIds.get(h.categoryId)! : null,
    tagIds: [...new Set(h.tagIds.map((id) => tagIds.get(id)!))],
  }));
  incoming.manifest = clone(remote.manifest);
  incoming.manifest.requiredFeatures = [
    ...new Set([
      ...local.manifest.requiredFeatures,
      ...remote.manifest.requiredFeatures,
    ]),
  ].sort();
  // Workspace preferences follow the repository. The complete pre-join copy
  // is retained locally by callers, including former preferences and IDs.
  incoming.preferences = clone(remote.preferences);
  return {
    ...mergeWorkspaces(null, incoming, remote),
    categoryIds: Object.fromEntries(categoryIds),
    tagIds: Object.fromEntries(tagIds),
  };
}
