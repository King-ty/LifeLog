import { runInline, type Operation } from './operation.ts';
import { execute } from './application.ts';
import { startActivityProgram } from './reusable-activity.ts';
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
export function* repeatEntryProgram(
  w: Workspace,
  id: string,
  deviceId: string,
  timeZone: string,
  at = new Date().toISOString(),
  conflicts: Conflict[] = [],
): Operation<Entry> {
  const [e] = selected(w, [id], conflicts);
  return yield* startActivityProgram(w, e, deviceId, timeZone, at, conflicts);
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
export async function entryEditPreview(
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
  const result = await execute('arrange', {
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
  if (!result || typeof result !== 'object') throw new AppError('core.command');
  if ('error' in result) throw new AppError(result.error);
  const { order, totalMs } = result;
  if (
    !Array.isArray(order) ||
    order.length !== rows.length ||
    new Set(order).size !== rows.length ||
    order.some((i) => !Number.isInteger(i) || !rows[i]) ||
    !Number.isFinite(totalMs)
  )
    throw new AppError('core.command');
  return { rows: order.map((i) => rows[i]), totalMs };
}

export async function organizeEntries(
  w: Workspace,
  state: EditState,
  request: EntryEdit,
  expected?: Entry[],
) {
  const { rows: before } = await entryEditPreview(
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
    // Names, descriptions and opaque extensions never cross the bridge.
    // Bound repeated tag IDs on both sides of a page, even when adding
    // a large common selection. Stage every page before updating the draft.
    const projected = before.map(({ id, categoryId, tagIds }) => ({
      id,
      categoryId,
      tagIds: request.tags ? tagIds : [],
    }));
    const patch = {
      categoryId: request.categoryId,
      tags: request.tags && { mode: request.tags.mode },
    };
    const selectedBytes = JSON.stringify(tagIds).length;
    let changed = false;
    after = [];
    for (let start = 0; start < before.length;) {
      let end = start,
        size = 0;
      do {
        const rowSize =
          JSON.stringify(projected[end]).length + selectedBytes + 80;
        if (end > start && size + rowSize > 768 * 1024) break;
        size += rowSize;
        end++;
      } while (end < before.length);
      const rows = projected.slice(start, end);
      const result = await execute('bulkEdit', {
        rows,
        patch,
        selected: tagIds,
        at,
      });
      if (
        !result ||
        typeof result.changed !== 'boolean' ||
        !Array.isArray(result.rows) ||
        result.rows.length !== rows.length
      )
        throw new AppError('core.command');
      changed ||= result.changed;
      for (const [index, row] of result.rows.entries()) {
        const entry = before[start + index];
        if (
          row?.id !== entry.id ||
          row.updatedAt !== at ||
          !Array.isArray(row.tagIds) ||
          row.tagIds.some((id) => typeof id !== 'string') ||
          row.categoryId !==
            (request.categoryId === undefined
              ? entry.categoryId
              : request.categoryId)
        )
          throw new AppError('core.command');
        after.push({
          ...clone(entry),
          updatedAt: row.updatedAt,
          categoryId: row.categoryId,
          tagIds: request.tags ? row.tagIds : [...entry.tagIds],
        });
      }
      start = end;
    }
    if (!changed) throw new AppError('entryEdit.noChange');
  } else {
    const outputs = Array.from(
      { length: request.kind === 'split' ? 2 : 1 },
      () => uid(),
    );
    const operation = uid();
    const result = await execute('replaceEntries', {
      rows: before.map(
        ({
          id,
          startedAt,
          endedAt,
          startTimeZone,
          endTimeZone,
          deletedAt,
        }) => ({
          id,
          startedAt,
          endedAt,
          startTimeZone,
          endTimeZone,
          deletedAt,
        }),
      ),
      cut:
        request.kind === 'split' ? [request.at, request.timeZone] : undefined,
      device: state.deviceId,
      at,
      operation,
      outputs,
    });
    if (
      !Array.isArray(result) ||
      result.length !== before.length + outputs.length
    )
      throw new AppError('core.command');
    const members = [...before.map((e) => e.id), ...outputs];
    const expectedMarker = canonical({
      id: operation,
      members: [...members].sort(),
    });
    after = result.map((delta, index) => {
      const original = before[index] ?? before[0];
      const marker = delta?.extensions?.[ENTRY_EDIT_KEY];
      if (
        delta?.id !== members[index] ||
        delta.updatedAt !== at ||
        (index < before.length
          ? delta.deletedAt !== at
          : delta.deletedAt !== null) ||
        canonical(marker) !== expectedMarker ||
        (index >= before.length &&
          (delta.createdAt !== at ||
            delta.createdOnDeviceId !== state.deviceId ||
            delta.source !== 'manual'))
      )
        throw new AppError('core.command');
      return {
        ...clone(original),
        id: delta.id,
        startedAt: delta.startedAt,
        endedAt: delta.endedAt,
        startTimeZone: delta.startTimeZone,
        endTimeZone: delta.endTimeZone,
        updatedAt: at,
        deletedAt: delta.deletedAt,
        ...(index < before.length
          ? {}
          : {
              createdAt: at,
              createdOnDeviceId: state.deviceId,
              source: 'manual' as const,
            }),
        extensions: { ...clone(original.extensions), [ENTRY_EDIT_KEY]: marker },
      };
    });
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
export async function undoEntryEdit(w: Workspace, state: EditState) {
  const undo = state.entryUndo;
  if (!undo || undo.workspaceId !== w.manifest.workspaceId)
    throw new AppError('entryEdit.noUndo');
  const index = new Map(w.entries.map((e) => [e.id, e]));
  const sources = await execute('undoEntries', {
    before: undo.before.map((row) => row.id),
    after: undo.after.map((row) => [
      row.id,
      canonical(index.get(row.id)) === canonical(row),
      !!state.conflicts?.some(
        (c) => c.collection === 'entries' && c.entityId === row.id,
      ),
    ]),
  });
  if (sources === null) throw new AppError('entryEdit.undoChanged');
  if (!Array.isArray(sources) || sources.length !== undo.after.length)
    throw new AppError('core.command');
  const at = new Date().toISOString();
  const after = new Map(
    undo.after.map((entry, i) => {
      const src = sources[i];
      if (src === null)
        return [
          entry.id,
          { ...clone(entry), updatedAt: at, deletedAt: at },
        ] as const;
      if (!Number.isInteger(src) || undo.before[src]?.id !== entry.id)
        throw new AppError('core.command');
      return [entry.id, { ...clone(undo.before[src]), updatedAt: at }] as const;
    }),
  );
  for (const e of after.values()) validateEntry(e, w);
  w.entries = w.entries.map((e) => after.get(e.id) || e);
  state.entryUndo = null;
}

export function repeatEntry(...args: Parameters<typeof repeatEntryProgram>) {
  return runInline(repeatEntryProgram(...args));
}
