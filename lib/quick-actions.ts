import {
  addEntry,
  updateEntry,
  validateWorkspace,
  type Workspace,
  type EntryInput,
} from './core.ts';
import { addNote } from './notes.ts';
import { AppError } from './errors.ts';
import { planTimerStop, type ShortChoice } from './entry-time.ts';
import type { LocalState } from './local-state.ts';

type Identity = {
  id: string;
  workspaceId: string;
  shortChoice?: ShortChoice;
  expectedStart?: string;
};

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
  if (target && (action.kind === 'stop' || action.kind === 'switch')) {
    if (action.expectedStart && action.expectedStart !== target.startedAt)
      throw new AppError('timer.stale');
    const instant = action.kind === 'stop' ? action.at : action.input.startedAt;
    const plan = planTimerStop(target, Date.parse(instant));
    if (plan.kind === 'invalid') throw new AppError('timer.reversed');
    if (plan.kind === 'short' && !action.shortChoice)
      throw new AppError('timer.short');
    if (plan.kind === 'short' && action.shortChoice === 'discard')
      updateEntry(next, target.id, { deletedAt: instant });
    else {
      if (!plan.endedAt) throw new AppError('timer.reversed');
      updateEntry(next, target.id, {
        endedAt: plan.endedAt,
        endTimeZone:
          action.kind === 'stop' ? action.timeZone : action.input.timeZone,
      });
    }
  }
  if (action.kind === 'note') {
    const note = addNote(next, action.date, action.text, state.deviceId);
    note.id = action.id;
  } else if (action.kind !== 'stop') {
    if (action.input.endedAt) throw new Error('快捷计时必须从进行中开始');
    const startedAt = action.input.startedAt;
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
