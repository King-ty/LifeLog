import {
  canonical,
  clone,
  validateWorkspace,
  type Conflict,
  type Workspace,
} from './core.ts';
import { resolveEntryGroup } from './entry-edit-conflicts.ts';
import type { LocalState } from './local-state.ts';

export type Side = 'local' | 'remote';
export type Resolution = Side | { fields: Record<string, Side>; text?: string };

/** Copy plain data properties only, leaving lazy accessors (such as an
 * unloaded baseline slot in the web store) untouched on the original object. */
function shallowState(s: LocalState): LocalState {
  const next = {} as LocalState;
  for (const [key, desc] of Object.entries(
    Object.getOwnPropertyDescriptors(s),
  )) {
    if ('value' in desc)
      (next as unknown as Record<string, unknown>)[key] = desc.value;
  }
  return next;
}
const identity = new Set([
  'id',
  'schemaVersion',
  'createdAt',
  'createdOnDeviceId',
]);
export const reviewFields = (c: Conflict) =>
  [
    ...new Set(
      [c.base, c.local, c.remote].flatMap((v) =>
        v && typeof v === 'object' ? Object.keys(v) : [],
      ),
    ),
  ].filter((k) => !identity.has(k) && k !== 'updatedAt');
export const conflictGroup = (conflicts: Conflict[], c: Conflict) =>
  c.groupId ? conflicts.filter((x) => x.groupId === c.groupId) : [c];
export const conflictSnapshot = (conflicts: Conflict[], c: Conflict) =>
  canonical(conflictGroup(conflicts, c));
const record = (v: unknown) => v as Record<string, unknown>;
export function canMergeFields(c: Conflict) {
  if (
    c.groupId ||
    !c.local ||
    !c.remote ||
    typeof c.local !== 'object' ||
    typeof c.remote !== 'object'
  )
    return false;
  const l = record(c.local),
    r = record(c.remote);
  return (
    !!l.deletedAt === !!r.deletedAt &&
    [...identity].every((k) => canonical(l[k]) === canonical(r[k]))
  );
}
export function fieldDecision(
  c: Conflict,
  key: string,
): { resolved: boolean; value?: unknown } {
  const l = record(c.local)?.[key],
    r = record(c.remote)?.[key],
    b = record(c.base)?.[key];
  if (canonical(l) === canonical(r)) return { resolved: true, value: l };
  if (c.base) {
    if (key === 'tagIds' && Array.isArray(l) && Array.isArray(r)) {
      const base = new Set(Array.isArray(b) ? b : []);
      return {
        resolved: true,
        value: [...new Set([...l, ...r])]
          .filter((t) => !base.has(t) || (l.includes(t) && r.includes(t)))
          .sort((a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)),
      };
    }
    if (canonical(l) === canonical(b)) return { resolved: true, value: r };
    if (canonical(r) === canonical(b)) return { resolved: true, value: l };
  }
  return { resolved: false };
}
export function mergedCandidate(
  c: Conflict,
  resolution: Resolution,
  now = new Date().toISOString(),
): unknown {
  if (typeof resolution === 'string') return clone(c[resolution]);
  if (!canMergeFields(c)) throw new Error('这处冲突需要整条选择版本');
  const value = clone(record(c.local));
  for (const key of reviewFields(c)) {
    if (
      key === 'text' &&
      c.collection === 'notes' &&
      resolution.text !== undefined
    ) {
      value[key] = resolution.text;
      continue;
    }
    const decision = fieldDecision(c, key),
      side = resolution.fields[key];
    if (side !== undefined && side !== 'local' && side !== 'remote')
      throw new Error('请选择每个冲突字段的版本');
    if (!decision.resolved && !side)
      throw new Error('请选择每个冲突字段的版本');
    const next = side ? record(c[side])[key] : decision.value;
    if (next === undefined) delete value[key];
    else value[key] = clone(next);
  }
  if ('updatedAt' in value) value.updatedAt = now;
  return value;
}
function replace(w: Workspace, c: Conflict, value: unknown) {
  if (c.collection === 'preferences') {
    w.preferences = value as Workspace['preferences'];
    return;
  }
  const list = w[c.collection] as { id: string }[],
    at = list.findIndex((x) => x.id === c.entityId);
  if (value) {
    if (record(value).id !== c.entityId) throw new Error('冲突已变化，请刷新');
    if (at < 0) list.push(value as { id: string });
    else list[at] = value as { id: string };
  } else if (at >= 0) list.splice(at, 1);
}
/** Resolves against the exact candidates the user reviewed. All edits validate
 * on a clone; even direct callers never observe a partially applied decision. */
export function resolveConflict(
  s: LocalState,
  id: string,
  resolution: Resolution,
  expected?: string,
) {
  const c = s.conflicts.find((x) => x.id === id);
  if (
    !c ||
    (expected !== undefined && conflictSnapshot(s.conflicts, c) !== expected)
  )
    throw new Error('冲突候选已更新，请关闭后重新查看；当前输入尚未保存');
  const next = shallowState(s);
  next.workspace = clone(s.workspace);
  next.conflicts = clone(s.conflicts);
  const target = next.conflicts.find((x) => x.id === id)!;
  let resolved = true;
  if (target.groupId) {
    if (typeof resolution !== 'string')
      throw new Error('这处冲突需要整条选择版本');
    const result = resolveEntryGroup(
      next.workspace,
      next.conflicts,
      id,
      resolution,
    )!;
    next.conflicts = result.conflicts;
    resolved = result.resolved;
  } else {
    const current =
      target.collection === 'preferences'
        ? next.workspace.preferences
        : (next.workspace[target.collection].find(
            (e) => e.id === target.entityId,
          ) ?? null);
    if (canonical(current) !== canonical(target.local)) {
      target.previousLocal = [
        ...(target.previousLocal || []),
        clone(target.local),
      ];
      target.local = clone(current);
      resolved = false;
    } else {
      replace(next.workspace, target, mergedCandidate(target, resolution));
      next.conflicts = next.conflicts.filter((x) => x.id !== id);
    }
  }
  validateWorkspace(next.workspace);
  next.revision++;
  if (resolved) next.localRevision = (next.localRevision || 0) + 1;
  if (!next.conflicts.length) {
    next.autoBlocked = null;
    next.autoBlockedError = null;
  }
  Object.assign(s, next);
  return resolved;
}
export function conflictPreview(
  s: LocalState,
  id: string,
  resolution: Resolution,
  expected: string,
) {
  const next = shallowState(s);
  if (!resolveConflict(next, id, resolution, expected))
    throw new Error('当前内容已变化，新的本机候选已保留，请重新查看后选择');
  return next.workspace;
}

/** Reopening a review refreshes external/CLI edits without choosing a winner. */
export function refreshConflictCandidates(s: LocalState, id: string) {
  const target = s.conflicts.find((c) => c.id === id);
  if (!target) throw new Error('冲突已变化，请刷新');
  let changed = false;
  for (const c of conflictGroup(s.conflicts, target)) {
    const current =
      c.collection === 'preferences'
        ? s.workspace.preferences
        : (s.workspace[c.collection].find((e) => e.id === c.entityId) ?? null);
    if (canonical(current) !== canonical(c.local)) {
      c.previousLocal = [...(c.previousLocal || []), clone(c.local)];
      c.local = clone(current);
      changed = true;
    }
  }
  if (changed) s.revision++;
}
