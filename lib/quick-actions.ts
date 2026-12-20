import {
  addEntry,
  updateEntry,
  validateWorkspace,
  type Workspace,
  type EntryInput,
} from './core.ts';
import { addNote } from './notes.ts';
import { autoTimerStop } from './entry-time.ts';
import type { LocalState } from './local-state.ts';

type Identity = { id: string; workspaceId: string };
export type QuickAction = Identity &
  (
    | { kind: 'start' | 'switch'; input: EntryInput; stopId?: string }
    | { kind: 'stop'; entryId: string; at: string; timeZone: string }
    | { kind: 'note'; date: string; text: string }
  );

/** Call inside the existing latest-state transaction, never on a cached snapshot.
 * A creation operation's UUID is its entity ID, so a retried request does not
 * create another entry, even after restart or after the original was deleted.
 */
export function applyQuickAction(
  w: Workspace,
  state: Pick<LocalState, 'deviceId' | 'conflicts'>,
  action: QuickAction,
) {
  if (w.manifest.workspaceId !== action.workspaceId)
    throw new Error('工作区已变化，请重新打开快捷记录');
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      action.id,
    )
  )
    throw new Error('快捷操作标识无效');
  const collection = action.kind === 'note' ? w.notes : w.entries;
  if (action.kind !== 'stop' && collection.some((e) => e.id === action.id))
    return { id: action.id, changed: false };
  const stopId =
    action.kind === 'stop'
      ? action.entryId
      : action.kind === 'switch'
        ? action.stopId
        : undefined;
  if (action.kind === 'switch' && !stopId)
    throw new Error('当前没有正在计时的记录');
  if (
    stopId &&
    state.conflicts.some(
      (c) => c.collection === 'entries' && c.entityId === stopId,
    )
  )
    throw new Error('此记录存在未解决冲突，请先在数据与设置中选择版本');
  const target = stopId ? w.entries.find((e) => e.id === stopId) : undefined;
  if (stopId && (!target || target.deletedAt)) throw new Error('记录不存在');
  if (action.kind === 'stop' && target?.endedAt)
    return { id: target.id, changed: false };
  if (
    action.kind === 'switch' &&
    (target?.endedAt || target?.createdOnDeviceId !== state.deviceId)
  )
    throw new Error('当前计时已变化，请重新选择');

  // Copy only the collections these operations can change. Validation failure
  // leaves the original untouched, including tags and an unfinished timer.
  const next: Workspace = {
    ...w,
    entries: [...w.entries],
    tags: [...w.tags],
    notes: [...w.notes],
    manifest: {
      ...w.manifest,
      requiredFeatures: [...w.manifest.requiredFeatures],
    },
  };
  if (action.kind === 'stop') {
    updateEntry(next, action.entryId, {
      endedAt: autoTimerStop(target!, Date.parse(action.at), action.at),
      endTimeZone: action.timeZone,
    });
  } else if (action.kind === 'note') {
    const note = addNote(next, action.date, action.text, state.deviceId);
    note.id = action.id;
  } else {
    if (action.input.endedAt) throw new Error('快捷计时必须从进行中开始');
    let startedAt = action.input.startedAt;
    if (action.kind === 'switch') {
      const atMs = Date.parse(action.input.startedAt);
      const endedAt = autoTimerStop(target!, atMs, action.input.startedAt);
      updateEntry(next, stopId!, {
        endedAt,
        endTimeZone: action.input.timeZone,
      });
      if (Number.isFinite(atMs) && Date.parse(endedAt) > atMs)
        startedAt = endedAt;
    }
    const entry = addEntry(
      next,
      { ...action.input, startedAt, endedAt: null, source: 'timer' },
      state.deviceId,
    );
    entry.id = action.id;
  }
  validateWorkspace(next);
  Object.assign(w, {
    entries: next.entries,
    tags: next.tags,
    notes: next.notes,
    manifest: next.manifest,
  });
  return {
    id: action.kind === 'stop' ? action.entryId : action.id,
    changed: true,
  };
}
