import { actionRule } from './action-engine.ts';
import { startActivity } from './reusable-activity.ts';
import {
  canonical,
  clone,
  ensureTags,
  uid,
  validateEntry,
  type Entry,
  type Workspace,
  type Conflict,
} from './core.ts';
import { AppError } from './errors.ts';
export const ENTRY_EDIT_KEY = 'timeflow.entryEdit';
export type EntryUndo = {
  workspaceId: string;
  at: string;
  kind: EntryEdit['kind'] | 'switch' | 'edit' | 'manual';
  before: Entry[];
  after: Entry[];
};
type EditState = {
  deviceId: string;
  conflicts?: Conflict[];
  entryUndo?: EntryUndo | null;
};
export type EntryEdit =
  | { kind: 'split'; ids: string[]; at: string; timeZone: string }
  | { kind: 'merge'; ids: string[] }
  | {
      kind: 'bulk';
      ids: string[];
      categoryId?: string | null;
      tags?: { mode: 'add' | 'remove' | 'replace'; names: string[] };
    };

function selected(
  w: Workspace,
  ids: string[],
  conflicts: Conflict[] = [],
  expected?: Entry[],
) {
  if (!ids.length || ids.length > 100 || new Set(ids).size !== ids.length)
    throw new AppError('entryEdit.selection');
  const index =
    ids.length > 1 ? new Map(w.entries.map((e) => [e.id, e])) : null;
  const rows = ids.map((id) =>
    index ? index.get(id) : w.entries.find((e) => e.id === id),
  );
  if (rows.some((e) => !e || e.deletedAt || !e.endedAt))
    throw new AppError('entryEdit.finished');
  if (
    conflicts.some(
      (c) => c.collection === 'entries' && ids.includes(c.entityId),
    )
  )
    throw new AppError('entryEdit.conflict');
  if (
    expected &&
    (expected.length !== ids.length ||
      rows.some(
        (e) => canonical(e) !== canonical(expected.find((x) => x.id === e!.id)),
      ))
  )
    throw new AppError('entryEdit.changed');
  return rows as Entry[];
}
export function repeatEntry(
  w: Workspace,
  id: string,
  deviceId: string,
  timeZone: string,
  at = new Date().toISOString(),
  conflicts: Conflict[] = [],
) {
  const [e] = selected(w, [id], conflicts);
  return startActivity(w, e, deviceId, timeZone, at, conflicts);
}
function attributes(e: Entry) {
  const extensions = { ...e.extensions };
  delete extensions[ENTRY_EDIT_KEY];
  return canonical({
    description: e.description,
    categoryId: e.categoryId,
    tagIds: [...e.tagIds].sort(),
    taskId: e.taskId,
    planId: e.planId,
    projectId: e.projectId || null,
    habitId: e.habitId || null,
    extensions,
  });
}
/** Builds a reviewable result without changing the workspace or generating tag IDs. */
export function entryEditPreview(
  w: Workspace,
  request: EntryEdit,
  conflicts: Conflict[] = [],
  expected?: Entry[],
) {
  const rows = selected(w, request.ids, conflicts, expected).map(clone);
  const bulk = request.kind === 'bulk' ? request : undefined;
  const validNames =
    Array.isArray(bulk?.tags?.names) &&
    bulk.tags.names.every((n) => typeof n === 'string');
  const same =
    request.kind !== 'merge' ||
    rows.every((e) => attributes(e) === attributes(rows[0]));
  const categoryValid =
    !bulk?.categoryId ||
    w.categories.some((c) => c.id === bulk.categoryId && !c.archivedAt);
  const hasName = validNames && !!bulk?.tags?.names.some((n) => n.trim());
  const result = actionRule('arrange', {
    mode: request.kind,
    intervals: rows.map((e) => [
      Date.parse(e.startedAt),
      Date.parse(e.endedAt!),
    ]),
    at: request.kind === 'split' ? Date.parse(request.at) : null,
    same,
    hasCategory: bulk?.categoryId !== undefined,
    categoryValid,
    tags: bulk?.tags ? (bulk.tags.mode ?? '') : undefined,
    validNames,
    hasName,
  });
  if (result) {
    if ('error' in result) throw new AppError(result.error);
    return { rows: result.order.map((i) => rows[i]), totalMs: result.totalMs };
  }
  rows.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  if (request.kind === 'split') {
    if (
      rows.length !== 1 ||
      !Number.isFinite(Date.parse(request.at)) ||
      Date.parse(request.at) <= Date.parse(rows[0].startedAt) ||
      Date.parse(request.at) >= Date.parse(rows[0].endedAt!)
    )
      throw new AppError('entryEdit.splitTime');
  } else if (request.kind === 'merge') {
    if (rows.length < 2) throw new AppError('entryEdit.mergeCount');
    if (!same) throw new AppError('entryEdit.attributes');
    if (
      rows.some(
        (e, i) =>
          i > 0 && Date.parse(rows[i - 1].endedAt!) !== Date.parse(e.startedAt),
      )
    )
      throw new AppError('entryEdit.adjacent');
  } else {
    if (request.categoryId === undefined && !request.tags)
      throw new AppError('entryEdit.empty');
    if (!categoryValid) throw new AppError('entryEdit.category');
    if (
      request.tags &&
      (!['add', 'remove', 'replace'].includes(request.tags.mode) ||
        !validNames ||
        (request.tags.mode !== 'replace' && !hasName))
    )
      throw new AppError('entryEdit.tags');
  }
  return {
    rows,
    totalMs: rows.reduce(
      (n, e) => n + Date.parse(e.endedAt!) - Date.parse(e.startedAt),
      0,
    ),
  };
}
export function organizeEntries(
  w: Workspace,
  state: EditState,
  request: EntryEdit,
  expected?: Entry[],
) {
  const { rows: before } = entryEditPreview(
    w,
    request,
    state.conflicts,
    expected,
  );
  const at = new Date().toISOString();
  const tagsWorkspace = { ...w, tags: [...w.tags] };
  let after: Entry[];
  if (request.kind === 'bulk') {
    const names =
      request.tags?.names.map((n) => n.trim()).filter(Boolean) || [];
    const tagIds =
      request.tags?.mode === 'remove'
        ? w.tags.filter((t) => names.includes(t.name)).map((t) => t.id)
        : ensureTags(tagsWorkspace, names);
    after = before.map((e) => ({
      ...clone(e),
      updatedAt: at,
      ...(request.categoryId !== undefined
        ? { categoryId: request.categoryId }
        : {}),
      ...(request.tags
        ? {
            tagIds:
              actionRule('tags', {
                mode: request.tags.mode,
                current: e.tagIds,
                selected: tagIds,
              }) ??
              (request.tags.mode === 'replace'
                ? tagIds
                : request.tags.mode === 'remove'
                  ? e.tagIds.filter((id) => !tagIds.includes(id))
                  : [...new Set([...e.tagIds, ...tagIds])].sort()),
          }
        : {}),
    }));
    if (
      after.every(
        (e, i) =>
          canonical({ ...e, updatedAt: before[i].updatedAt }) ===
          canonical(before[i]),
      )
    )
      throw new AppError('entryEdit.noChange');
  } else {
    const make = (e: Entry): Entry => ({
      ...clone(e),
      id: uid(),
      createdAt: at,
      updatedAt: at,
      createdOnDeviceId: state.deviceId,
      source: 'manual',
    });
    const outputs =
      request.kind === 'split'
        ? [
            {
              ...make(before[0]),
              endedAt: request.at,
              endTimeZone: request.timeZone,
            },
            {
              ...make(before[0]),
              startedAt: request.at,
              startTimeZone: request.timeZone,
            },
          ]
        : [
            {
              ...make(before[0]),
              endedAt: before.at(-1)!.endedAt,
              endTimeZone: before.at(-1)!.endTimeZone,
            },
          ];
    const marker = {
      id: uid(),
      members: [...before, ...outputs].map((e) => e.id).sort(),
    };
    after = [
      ...before.map((e) => ({ ...clone(e), deletedAt: at, updatedAt: at })),
      ...outputs,
    ].map((e) => ({
      ...e,
      extensions: { ...e.extensions, [ENTRY_EDIT_KEY]: marker },
    }));
  }
  for (const e of after) validateEntry(e, tagsWorkspace);
  const replacements = new Map(after.map((e) => [e.id, e]));
  w.entries = w.entries
    .map((e) => {
      const next = replacements.get(e.id);
      replacements.delete(e.id);
      return next || e;
    })
    .concat([...replacements.values()]);
  w.tags = tagsWorkspace.tags;
  if (
    request.kind !== 'bulk' &&
    !w.manifest.requiredFeatures.includes('entry-organization-v1')
  )
    w.manifest.requiredFeatures.push('entry-organization-v1');
  state.entryUndo = {
    workspaceId: w.manifest.workspaceId,
    at,
    kind: request.kind,
    before,
    after: clone(after),
  };
  return after.filter((e) => !e.deletedAt);
}
export function undoEntryEdit(w: Workspace, state: EditState) {
  const undo = state.entryUndo;
  if (!undo || undo.workspaceId !== w.manifest.workspaceId)
    throw new AppError('entryEdit.noUndo');
  const index = new Map(w.entries.map((e) => [e.id, e]));
  if (
    undo.after.some((e) => canonical(index.get(e.id)) !== canonical(e)) ||
    state.conflicts?.some(
      (c) =>
        c.collection === 'entries' &&
        undo.after.some((e) => e.id === c.entityId),
    )
  )
    throw new AppError('entryEdit.undoChanged');
  const before = new Map(undo.before.map((e) => [e.id, e])),
    at = new Date().toISOString();
  const after = new Map(
    undo.after.map((e) => [
      e.id,
      {
        ...clone(before.get(e.id) || e),
        updatedAt: at,
        ...(before.has(e.id) ? {} : { deletedAt: at }),
      },
    ]),
  );
  for (const e of after.values()) validateEntry(e, w);
  w.entries = w.entries.map((e) => after.get(e.id) || e);
  state.entryUndo = null;
}
