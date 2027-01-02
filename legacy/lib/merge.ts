// Comparison only. Keep the former row-selection algorithm outside the app.
import {
  canonical,
  clone,
  requireComplete,
  finishSteps,
  storedEntryValidator,
  validateWorkspace,
  type Workspace,
  type Conflict,
  type Entry,
} from '../../lib/core.ts';
import { groupEntryConflicts } from '../../lib/entry-edit-conflicts.ts';
import { reconcileStops } from '../../lib/timer-origin.ts';
export function mergeWorkspaces(
  base: Workspace | null,
  local: Workspace,
  remote: Workspace,
) {
  return finishSteps(mergeWorkspaceSteps(base, local, remote));
}
export function* mergeWorkspaceSteps(
  base: Workspace | null,
  local: Workspace,
  remote: Workspace,
) {
  requireComplete(local);
  requireComplete(remote);
  if (base) requireComplete(base);
  if (local.manifest.workspaceId !== remote.manifest.workspaceId)
    throw new Error('仓库属于另一个工作区，请先导出本地备份，再载入仓库');
  if (base) {
    for (const name of [
      'entries',
      'categories',
      'tags',
      'tasks',
      'notes',
      'plans',
      'planSeries',
      'projects',
      'projectBudgets',
      'habits',
      'habitLogs',
      'templates',
    ] as const) {
      const localIds = new Set((local[name] || []).map((item) => item.id)),
        remoteIds = new Set((remote[name] || []).map((item) => item.id));
      for (const item of base[name] || []) {
        yield 0;
        if (!localIds.has(item.id) || !remoteIds.has(item.id))
          throw new Error(
            '检测到手工移除的数据文件。预览版已停止同步，请恢复文件后用应用或 CLI 删除／归档，保留删除标记。',
          );
      }
    }
  }
  // Every collection and preferences are rebuilt below. Do not clone all
  // remote rows twice before merging the first one.
  const result = { ...remote, manifest: clone(remote.manifest) },
    conflicts: Conflict[] = [];
  function conflict<T>(
    collection: Conflict['collection'],
    id: string,
    b: T | undefined,
    l: T | undefined,
    r: T | undefined,
  ) {
    conflicts.push({
      id: collection + ':' + id,
      collection,
      entityId: id,
      base: clone(b ?? null),
      local: clone(l ?? null),
      remote: clone(r ?? null),
    });
    return clone(l ?? r);
  }
  function merge<T extends object>(
    collection: Conflict['collection'],
    id: string,
    baseValue: T | undefined,
    localValue: T | undefined,
    remoteValue: T | undefined,
  ): T | undefined {
    const b = baseValue as Record<string, unknown> | undefined;
    let l = localValue as Record<string, unknown> | undefined,
      r = remoteValue as Record<string, unknown> | undefined;
    if (canonical(l) === canonical(r)) return clone(localValue);
    if (b !== undefined && canonical(l) === canonical(b))
      return clone(remoteValue);
    if (b !== undefined && canonical(r) === canonical(b))
      return clone(localValue);
    if (l === undefined || r === undefined)
      return b === undefined
        ? clone(localValue ?? remoteValue)
        : conflict(collection, id, baseValue, localValue, remoteValue);
    if (
      collection === 'habitLogs' &&
      !b &&
      !l.deletedAt &&
      !r.deletedAt &&
      /-(day|skip|total)-\d{4}-\d{2}-\d{2}$/.test(id)
    ) {
      const logical = (v: Record<string, unknown>) => [
        v.habitId,
        v.date,
        v.status,
        v.amount,
        v.note,
      ];
      if (canonical(logical(l)) === canonical(logical(r)))
        return clone(
          String(l.createdAt) < String(r.createdAt) ||
            (l.createdAt === r.createdAt &&
              String(l.createdOnDeviceId) < String(r.createdOnDeviceId))
            ? localValue
            : remoteValue,
        );
    }
    if (!b || !!l.deletedAt !== !!r.deletedAt)
      return conflict(collection, id, baseValue, localValue, remoteValue);
    if (collection === 'entries') {
      const pair = reconcileStops(b as Entry, l as Entry, r as Entry);
      if (pair) [l, r] = pair;
    }
    if (collection === 'tasks') {
      // Dates, instants and reminder anchors form one semantic edit. Do not
      // splice a new date into another device's reminder or time-zone choice.
      const keys = [
        'plannedDate',
        'plannedAt',
        'deadlineDate',
        'deadlineAt',
        'reminder',
        'scheduledPlanId',
      ];
      const timing = (v: Record<string, unknown>) =>
        keys.map((key) => v[key] ?? null);
      if (
        canonical(timing(l)) !== canonical(timing(b)) &&
        canonical(timing(r)) !== canonical(timing(b)) &&
        canonical(timing(l)) !== canonical(timing(r))
      )
        return conflict(collection, id, baseValue, localValue, remoteValue);
    }
    const merged: Record<string, unknown> = { ...r };
    let bad = false;
    for (const k of new Set([
      ...Object.keys(b),
      ...Object.keys(l),
      ...Object.keys(r),
    ])) {
      if (k === 'updatedAt') {
        merged[k] = [l[k], r[k]]
          .filter((value): value is string => typeof value === 'string')
          .sort()
          .at(-1);
        continue;
      }
      if (k === 'tagIds') {
        const bs = new Set((b[k] as string[] | undefined) || []),
          ls = new Set((l[k] as string[] | undefined) || []),
          rs = new Set((r[k] as string[] | undefined) || []);
        merged[k] = [...new Set([...ls, ...rs])]
          .filter((t) => !bs.has(t) || (ls.has(t) && rs.has(t)))
          .sort();
        continue;
      }
      if (canonical(l[k]) === canonical(r[k])) merged[k] = clone(l[k]);
      else if (canonical(l[k]) === canonical(b[k])) merged[k] = clone(r[k]);
      else if (canonical(r[k]) === canonical(b[k])) merged[k] = clone(l[k]);
      else bad = true;
    }
    return bad
      ? conflict(collection, id, baseValue, localValue, remoteValue)
      : (merged as T);
  }
  for (const name of [
    'categories',
    'tags',
    'tasks',
    'notes',
    'plans',
    'planSeries',
    'projects',
    'projectBudgets',
    'habits',
    'habitLogs',
    'templates',
    'entries',
  ] as const) {
    const bm = new Map(base?.[name]?.map((e) => [e.id, e]) || []),
      lm = new Map((local[name] || []).map((e) => [e.id, e])),
      rm = new Map((remote[name] || []).map((e) => [e.id, e]));
    const entities = [];
    for (const id of new Set([...bm.keys(), ...lm.keys(), ...rm.keys()])) {
      const entity = merge(name, id, bm.get(id), lm.get(id), rm.get(id));
      if (entity !== undefined) entities.push(entity);
      yield 0;
    }
    Object.assign(result, { [name]: entities });
  }
  // A path-only move must not cause a later sync to rewrite an unchanged
  // manifest just to reorder capability names.
  const advertised = new Set(remote.manifest.requiredFeatures);
  result.manifest.requiredFeatures = [
    ...remote.manifest.requiredFeatures,
    ...[...new Set(local.manifest.requiredFeatures)]
      .filter((name) => !advertised.has(name))
      .sort(),
  ];
  result.preferences = merge(
    'preferences',
    'preferences',
    base?.preferences,
    local.preferences,
    remote.preferences,
  )!;
  const validate = storedEntryValidator(result);
  for (const e of result.entries) {
    yield 0;
    try {
      validate(e);
    } catch {
      const l = local.entries.find((x) => x.id === e.id),
        r = remote.entries.find((x) => x.id === e.id);
      if (!conflicts.some((c) => c.entityId === e.id))
        conflict(
          'entries',
          e.id,
          base?.entries.find((x) => x.id === e.id),
          l,
          r,
        );
      if (l) Object.assign(e, l);
    }
  }
  groupEntryConflicts(base, local, remote, result, conflicts);
  try {
    validateWorkspace(result);
  } catch (error) {
    throw new Error(
      '合并后的分类关系或数据无效，已停止同步，双方原始内容仍保留。' +
        (error instanceof Error ? error.message : ''),
    );
  }
  return { workspace: result, conflicts };
}
