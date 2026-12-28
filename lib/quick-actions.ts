import { stoppedExtensions, switchedExtensions } from './timer-origin.ts';
import {
  addEntry,
  updateEntry,
  clone,
  type Entry,
  type Workspace,
  type EntryInput,
} from './core.ts';
import { addNote } from './notes.ts';
import { planTimerStop, type ShortChoice } from './entry-time.ts';
import { AppError } from './errors.ts';
import type { LocalState } from './local-state.ts';

type Identity = {
  id: string;
  workspaceId: string;
  shortChoice?: ShortChoice;
  expectedStart?: string;
  expectedIdle?: boolean;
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
  state: Pick<LocalState, 'deviceId' | 'conflicts' | 'entryUndo'>,
  action: QuickAction,
  create?: (ws: Workspace, at: string) => Entry,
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
  // An ordinary start and an explicitly chosen parallel start are different
  // intents. Recheck after any intervening commit from another device or tab.
  if (
    action.kind === 'start' &&
    action.expectedIdle &&
    w.entries.some((e) => !e.deletedAt && !e.endedAt)
  )
    throw new AppError('timer.stale');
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
  if (action.kind === 'note') {
    const note = addNote(w, action.date, action.text, state.deviceId);
    note.id = action.id;
    return { id: note.id, changed: true };
  }
  const targetIndex = stopId ? w.entries.findIndex((e) => e.id === stopId) : -1;
  const target = w.entries[targetIndex];
  if (stopId && (!target || target.deletedAt)) throw new Error('记录不存在');
  if (action.kind === 'stop' && target?.endedAt)
    return { id: target.id, changed: false };
  if (
    action.kind !== 'start' &&
    (!target ||
      target.endedAt ||
      (action.expectedStart && action.expectedStart !== target.startedAt))
  )
    throw new AppError('timer.stale');
  const at = action.kind === 'stop' ? action.at : action.input.startedAt;
  const zone = action.kind === 'stop' ? action.timeZone : action.input.timeZone;
  // Keep the old record and all new tags isolated until the second half of
  // the switch has also passed validation. Never copy the historical list.
  const next: Workspace = {
    ...w,
    entries: target ? [target] : [],
    tags: [...w.tags],
    plans: create ? [...w.plans] : w.plans,
    manifest: {
      ...w.manifest,
      requiredFeatures: [...w.manifest.requiredFeatures],
    },
  };
  let stopped: Entry | undefined;
  if (target) {
    const plan = planTimerStop(target, Date.parse(at));
    if (plan.kind === 'invalid') throw new AppError('timer.reversed');
    if (plan.kind === 'short' && !action.shortChoice)
      throw new AppError('timer.short');
    if (plan.kind === 'short' && action.shortChoice === 'discard') {
      stopped = updateEntry(next, target.id, { deletedAt: at });
    } else {
      if (!plan.endedAt) throw new AppError('timer.reversed');
      stopped = updateEntry(next, target.id, {
        endedAt: plan.endedAt,
        endTimeZone: zone,
        extensions: stoppedExtensions(target, action.id, plan.endedAt, zone),
      });
    }
  }
  let created: Entry | undefined;
  if (action.kind !== 'stop') {
    if (action.input.endedAt) throw new Error('快捷计时必须从进行中开始');
    created = create
      ? create(next, at)
      : addEntry(
          next,
          { ...action.input, startedAt: at, endedAt: null, source: 'timer' },
          state.deviceId,
        );
    if (created.endedAt || created.deletedAt || created.startedAt !== at)
      throw new AppError('timer.stale');
    created.id = action.id;
    if (target) created.extensions = switchedExtensions(created, target);
  }
  if (stopped && created) {
    state.entryUndo = {
      kind: 'switch',
      workspaceId: action.workspaceId,
      at,
      before: [clone(target)],
      after: clone([stopped, created]),
    };
  }
  if (stopped) w.entries[targetIndex] = stopped;
  if (created) w.entries.push(created);
  if (w.tags.length !== next.tags.length) w.tags = next.tags;
  if (w.plans.length !== next.plans.length) w.plans = next.plans;
  if (
    w.manifest.requiredFeatures.length !== next.manifest.requiredFeatures.length
  )
    w.manifest = next.manifest;
  return { id: created?.id ?? target.id, changed: true };
}
