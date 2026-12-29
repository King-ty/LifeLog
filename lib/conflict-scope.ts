import type { Collection, Conflict, Workspace } from './core.ts';
import { sameContent } from './content-equal.ts';
import { collections } from './merge-base.ts';
import { SyncError } from './sync-error.ts';

type Entity = Workspace[Collection][number];
const key = (name: Collection, id: string) => name + ':' + id;
function unsafe(): never {
  throw new SyncError('sync.conflictScope', 'blocked');
}

export function individualConflicts(conflicts: Conflict[]) {
  return conflicts.every(
    (c) =>
      c.collection !== 'preferences' &&
      collections.includes(c.collection) &&
      !!c.entityId &&
      !!c.local &&
      !!c.remote,
  );
}

// Collect dependents from all three versions. A local edit that drops a link
// must still be held with the conflicted record it originally referenced.
function affected(conflicts: Conflict[], versions: Workspace[]) {
  const held = new Set<string>();
  for (const c of conflicts) {
    if (c.collection === 'preferences') return unsafe();
    held.add(key(c.collection, c.entityId));
  }
  // Notes are leaves and have no inbound references.
  if (conflicts.every((c) => c.collection === 'notes')) return held;
  const dependents = new Map<string, Set<string>>();
  function link(parent: string, child: string) {
    let list = dependents.get(parent);
    if (!list) {
      list = new Set();
      dependents.set(parent, list);
    }
    list.add(child);
  }
  for (const w of versions)
    for (const name of collections)
      for (const e of w[name] || []) {
        const id = key(name, e.id);
        const ref = (
          collection: Collection,
          value?: string | null,
          paired = false,
        ) => {
          if (!value) return;
          const target = key(collection, value);
          link(target, id);
          if (paired) link(id, target);
        };
        if ('parentId' in e) ref('categories', e.parentId);
        if ('categoryId' in e) ref('categories', e.categoryId);
        if ('projectId' in e) ref('projects', e.projectId);
        if ('habitId' in e) ref('habits', e.habitId);
        if ('taskId' in e) ref('tasks', e.taskId, name === 'plans');
        if ('planId' in e) ref('plans', e.planId);
        if ('occurrence' in e) ref('planSeries', e.occurrence?.seriesId);
        if ('scheduledPlanId' in e) ref('plans', e.scheduledPlanId, true);
        if ('nextTaskId' in e) ref('tasks', e.nextTaskId, true);
        if ('tagIds' in e) for (const tag of e.tagIds) ref('tags', tag);
        if ('goals' in e)
          for (const goal of e.goals)
            if (goal.match)
              ref(
                goal.match.by === 'tag' ? 'tags' : 'categories',
                goal.match.id,
              );
        if ('extensions' in e && name === 'entries') {
          const marker = e.extensions?.['timeflow.entryEdit'] as
            | { members?: string[] }
            | undefined;
          if (marker)
            for (const member of marker.members ?? [])
              ref('entries', member, true);
        }
      }
  // Set iteration visits newly added keys and terminates even on cycles.
  for (const parent of held)
    for (const child of dependents.get(parent) ?? []) held.add(child);
  return held;
}

function selected(w: Workspace, held: Set<string>) {
  const rows = new Map<string, Entity>();
  for (const name of collections) {
    if (![...held].some((id) => id.startsWith(name + ':'))) continue;
    for (const item of w[name] || []) {
      const id = key(name, item.id);
      if (held.has(id)) rows.set(id, item);
    }
  }
  return rows;
}

// Substitute only in the transient capture. For a held row the captured
// version and the confirmed server version are identical. The normal
// three-way receipt then preserves local edits, including unsent additions.
// This same capture travels in the existing crash-recovery journal.
export function isolatedCapture(
  conflicts: Conflict[],
  base: Workspace | null,
  local: Workspace,
  remote: Workspace | null,
): Workspace {
  if (!conflicts.length) return local;
  if (
    !individualConflicts(conflicts) ||
    !base ||
    !remote ||
    base.manifest.workspaceId !== local.manifest.workspaceId ||
    remote.manifest.workspaceId !== local.manifest.workspaceId
  )
    return unsafe();
  const held = affected(conflicts, [base, local, remote]);
  const before = selected(base, held),
    current = selected(local, held),
    live = selected(remote, held);
  for (const c of conflicts) {
    if (c.collection === 'preferences') return unsafe();
    const id = key(c.collection, c.entityId);
    // Grouped splits can synthesize a deleted peer for an absent original.
    const absent =
      c.groupId &&
      !before.has(id) &&
      (c.remote as { deletedAt?: string })?.deletedAt;
    if (
      !sameContent(current.get(id), c.local) ||
      (!absent && !sameContent(before.get(id), c.remote))
    )
      return unsafe();
  }
  for (const id of held) {
    if (
      !sameContent(before.get(id), live.get(id)) ||
      (before.has(id) && !current.has(id))
    )
      return unsafe();
  }
  const masked = { ...local };
  for (const name of collections) {
    if (![...held].some((id) => id.startsWith(name + ':'))) continue;
    const rows: Entity[] = [];
    for (const row of local[name] || []) {
      const id = key(name, row.id);
      const value = held.has(id) ? before.get(id) : row;
      if (value) rows.push(value);
    }
    Object.assign(masked, { [name]: rows });
  }
  return masked;
}
