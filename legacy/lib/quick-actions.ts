import { actionRule, type Effect, type Transition } from '../../lib/action-engine.ts';
import { stoppedExtensions, switchedExtensions } from '../../lib/timer-origin.ts';
import {
  addEntry,
  updateEntry,
  clone,
  type Entry,
  type Workspace,
  type EntryInput,
} from '../../lib/core.ts';
import { addNote } from '../../lib/notes.ts';
import { MIN_ENTRY_MS, type ShortChoice } from '../../lib/entry-time.ts';
import { AppError } from '../../lib/errors.ts';
import type { LocalState } from '../../lib/local-state.ts';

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

// Retain the reference planner during the cross-platform comparison. The
// storage adapter supplies only the current target and replay observations.
export function planTransition(input: Transition): Effect {
  return actionRule('transition', input) ?? referenceTransition(input);
}

export function referenceTransition(input: Transition): Effect {
  if (input.action !== 'stop' && input.replay) return 'replay';
  if (input.action === 'start')
    return input.expectedIdle && input.running ? 'timer.stale' : 'create';
  if (!input.hasTarget)
    return input.action === 'switch' ? 'noTarget' : 'timer.stale';
  if (input.conflict) return 'conflict';
  if (!input.present) return 'missing';
  if (input.action === 'stop' && input.finished) return 'replay';
  if (input.finished || input.startChanged) return 'timer.stale';
  const elapsed = input.elapsed;
  if (elapsed === null || !Number.isFinite(elapsed) || elapsed < 0)
    return 'timer.reversed';
  if (elapsed >= MIN_ENTRY_MS) return 'finish';
  if (!input.shortChoice) return 'timer.short';
  if (input.shortChoice === 'discard') return 'discard';
  return elapsed === 0 ? 'timer.reversed' : 'finish';
}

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
  if (action.kind === 'note') {
    if (w.notes.some((e) => e.id === action.id))
      return { id: action.id, changed: false };
    const note = addNote(w, action.date, action.text, state.deviceId);
    note.id = action.id;
    return { id: note.id, changed: true };
  }
  const stopId =
    action.kind === 'stop'
      ? action.entryId
      : action.kind === 'switch'
        ? action.stopId
        : undefined;
  const targetIndex = stopId ? w.entries.findIndex((e) => e.id === stopId) : -1;
  const target = w.entries[targetIndex];
  const at = action.kind === 'stop' ? action.at : action.input.startedAt;
  const zone = action.kind === 'stop' ? action.timeZone : action.input.timeZone;
  const expectedIdle = action.kind === 'start' && !!action.expectedIdle;
  const elapsed = target ? Date.parse(at) - Date.parse(target.startedAt) : NaN;
  const effect = planTransition({
    action: action.kind,
    replay: action.kind !== 'stop' && w.entries.some((e) => e.id === action.id),
    expectedIdle,
    running: expectedIdle && w.entries.some((e) => !e.deletedAt && !e.endedAt),
    hasTarget: !!stopId,
    conflict:
      !!stopId &&
      state.conflicts.some(
        (c) => c.collection === 'entries' && c.entityId === stopId,
      ),
    present: !!target && !target.deletedAt,
    finished: !!target?.endedAt,
    startChanged:
      !!action.expectedStart && action.expectedStart !== target?.startedAt,
    elapsed: Number.isFinite(elapsed) ? elapsed : null,
    shortChoice: action.shortChoice,
  });
  switch (effect) {
    case 'replay':
      return {
        id: action.kind === 'stop' ? target.id : action.id,
        changed: false,
      };
    case 'noTarget':
      throw new Error('当前没有正在计时的记录');
    case 'conflict':
      throw new Error('此记录存在未解决冲突，请先在数据与设置中选择版本');
    case 'missing':
      throw new Error('记录不存在');
    case 'timer.stale':
    case 'timer.short':
    case 'timer.reversed':
      throw new AppError(effect);
    case 'create':
    case 'discard':
    case 'finish':
      break;
    default:
      throw new AppError('storage.journal');
  }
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
    if (effect === 'discard') {
      stopped = updateEntry(next, target.id, { deletedAt: at });
    } else {
      const endedAt = new Date(Date.parse(at)).toISOString();
      stopped = updateEntry(next, target.id, {
        endedAt,
        endTimeZone: zone,
        extensions: stoppedExtensions(target, action.id, endedAt, zone),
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
