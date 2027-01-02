import { request, runInline, run, type Operation } from './operation.ts';
import {
  materializeTimer,
  type TimerCommand,
  type TimerResult,
} from './timer-command.ts';
import {
  addEntryProgram,
  validateEntry,
  clone,
  type Entry,
  type Workspace,
  type EntryInput,
} from './core.ts';
import { addNoteProgram } from './notes.ts';
import { type ShortChoice } from './entry-time.ts';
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

type TimerState = Pick<LocalState, 'deviceId' | 'conflicts' | 'entryUndo'>;
type Create = (ws: Workspace, at: string) => Operation<Entry>;
type QuickResult = { id: string; changed: boolean };

function* prepare(
  w: Workspace,
  state: TimerState,
  action: QuickAction,
  create?: Create,
): Operation<
  | QuickResult
  | { command: TimerCommand; finish: (response: TimerResult) => QuickResult }
> {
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
    const note = yield* addNoteProgram(
      w,
      action.date,
      action.text,
      state.deviceId,
      action.id,
    );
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

  const replay =
    action.kind !== 'stop' && w.entries.some((e) => e.id === action.id);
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
  let draft: Entry | undefined;
  if (!replay && action.kind !== 'stop') {
    if (action.input.endedAt) throw new Error('快捷计时必须从进行中开始');
    draft = create
      ? yield* create(next, at)
      : yield* addEntryProgram(
          next,
          { ...action.input, startedAt: at, endedAt: null, source: 'timer' },
          state.deviceId,
        );
    if (draft.endedAt || draft.deletedAt || draft.startedAt !== at)
      throw new AppError('timer.stale');
  }
  const selected = 'previous';
  const command: TimerCommand = {
    action: action.kind,
    id: action.id,
    workspaceId: action.workspaceId,
    deviceId: state.deviceId,
    at,
    savedAt: new Date().toISOString(),
    timeZone: zone,
    replay,
    expectedStart: action.expectedStart,
    shortChoice: action.shortChoice,
    expectedIdle: action.expectedIdle,
    running:
      !!action.expectedIdle &&
      w.entries.some((e) => !e.deletedAt && !e.endedAt),
    conflict:
      !!stopId &&
      state.conflicts.some(
        (c) => c.collection === 'entries' && c.entityId === stopId,
      ),
    targetId: stopId ? selected : undefined,
    target: target && {
      id: selected,
      startedAt: target.startedAt,
      endedAt: target.endedAt,
      deletedAt: target.deletedAt,
    },
    fields: draft && {
      categoryId: draft.categoryId,
      tagIds: [],
      planId: draft.planId,
      taskId: draft.taskId,
      projectId: draft.projectId,
      habitId: draft.habitId,
      source: draft.source,
    },
  };
  return {
    command,
    finish(response) {
      const edit = materializeTimer(command, response, target, draft);
      if (!edit.changed) return edit;
      if (edit.ended) validateEntry(edit.ended, next);
      if (edit.started) validateEntry(edit.started, next);
      if (edit.undo) state.entryUndo = clone(edit.undo);
      if (edit.ended) w.entries[targetIndex] = edit.ended;
      if (edit.started) w.entries.push(edit.started);
      if (w.tags.length !== next.tags.length) w.tags = next.tags;
      if (w.plans.length !== next.plans.length) w.plans = next.plans;
      if (
        w.manifest.requiredFeatures.length !==
        next.manifest.requiredFeatures.length
      )
        w.manifest = next.manifest;
      return { id: edit.id, changed: true };
    },
  };
}

// Native card engines expose synchronous calls. The GUI can cross an async
// bridge, but both paths use the same projection, command and receipt.
export function* quickActionProgram(
  w: Workspace,
  state: TimerState,
  action: QuickAction,
  create?: Create,
) {
  const pending = yield* prepare(w, state, action, create);
  if (!('command' in pending)) return pending;
  const response = yield* request('timer', { command: pending.command });
  if (!response) throw new AppError('core.command');
  return pending.finish(response);
}
export function applyQuickAction(
  ...args: Parameters<typeof quickActionProgram>
) {
  return runInline(quickActionProgram(...args));
}
export function runQuickAction(...args: Parameters<typeof quickActionProgram>) {
  return run(quickActionProgram(...args));
}
