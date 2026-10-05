import {
  canonical,
  clone,
  type Entry,
  type Workspace,
  type Conflict,
} from './core.ts';
// Kept separate from the organizer to avoid importing platform or error services.
export const entryEditMarker = (e: Entry) =>
  e.extensions?.['timeflow.entryEdit'] as
    | { id: string; members: string[] }
    | undefined;

/** Promote any member conflict to an all-or-nothing structural edit conflict. */
export function groupEntryConflicts(
  base: Workspace | null,
  local: Workspace,
  remote: Workspace,
  result: Workspace,
  conflicts: Conflict[],
) {
  if (!conflicts.some((c) => c.collection === 'entries')) return;
  const parent = new Map<string, string>();
  function root(id: string): string {
    const p = parent.get(id);
    if (!p) {
      parent.set(id, id);
      return id;
    }
    if (p === id) return id;
    const r = root(p);
    parent.set(id, r);
    return r;
  }
  for (const w of [base, local, remote])
    for (const e of w?.entries || []) {
      const marker = entryEditMarker(e);
      if (!marker) continue;
      for (const id of marker.members) {
        const a = root(e.id),
          b = root(id);
        if (a !== b) parent.set(b, a);
      }
    }
  const groups = new Map<string, string[]>();
  for (const id of parent.keys()) {
    const r = root(id);
    const list = groups.get(r) || [];
    list.push(id);
    groups.set(r, list);
  }
  const bm = new Map(base?.entries.map((e) => [e.id, e])),
    lm = new Map(local.entries.map((e) => [e.id, e])),
    rm = new Map(remote.entries.map((e) => [e.id, e]));
  const merged = new Map(result.entries.map((e) => [e.id, e]));
  for (const ids of groups.values()) {
    const members = new Set(ids);
    if (
      !conflicts.some(
        (c) => c.collection === 'entries' && members.has(c.entityId),
      )
    )
      continue;
    const groupId = 'entry-edit:' + ids.sort()[0];
    for (let i = conflicts.length - 1; i >= 0; i--)
      if (
        conflicts[i].collection === 'entries' &&
        members.has(conflicts[i].entityId)
      )
        conflicts.splice(i, 1);
    for (const id of ids) {
      const original = lm.get(id) || rm.get(id) || bm.get(id);
      if (!original) continue;
      const absent = { ...clone(original), deletedAt: original.updatedAt };
      const l = clone(lm.get(id) || absent),
        r = clone(rm.get(id) || absent);
      conflicts.push({
        id: 'entries:' + id,
        collection: 'entries',
        entityId: id,
        groupId,
        base: clone(bm.get(id) || null),
        local: l,
        remote: r,
      });
      merged.set(id, clone(l));
    }
  }
  result.entries = [...merged.values()];
}

export function resolveEntryGroup(
  w: Workspace,
  conflicts: Conflict[],
  id: string,
  choice: 'local' | 'remote',
) {
  const selected = conflicts.find((c) => c.id === id);
  if (!selected?.groupId) return null;
  const group = conflicts.filter((c) => c.groupId === selected.groupId);
  let changed = false;
  for (const c of group) {
    const current = w.entries.find((e) => e.id === c.entityId);
    if (canonical(current) !== canonical(c.local)) {
      c.previousLocal = [...(c.previousLocal || []), clone(c.local)];
      c.local = clone(current || null);
      changed = true;
    }
  }
  if (changed) return { resolved: false, conflicts };
  const replacements = new Map(
    group.map((c) => [c.entityId, clone(c[choice]) as Entry]),
  );
  w.entries = w.entries.map((e) => replacements.get(e.id) || e);
  return {
    resolved: true,
    conflicts: conflicts.filter((c) => c.groupId !== selected.groupId),
  };
}
