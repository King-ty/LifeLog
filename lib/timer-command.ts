import type { Entry } from './core.ts';
import type { EntryUndo } from './entry-organizer.ts';
import type { ShortChoice } from './entry-time.ts';
import { AppError } from './errors.ts';

// A host supplies one selected row and a snapshot of the links resolved by
// its form or template. No workspace, description or opaque extension crosses
// the rule bridge. The selected row has a request-local handle.
export type TimerCommand = {
  action: 'start' | 'stop' | 'switch';
  id: string;
  workspaceId: string;
  deviceId: string;
  at: string;
  savedAt: string;
  timeZone: string;
  expectedStart?: string;
  shortChoice?: ShortChoice;
  expectedIdle?: boolean;
  replay: boolean;
  running: boolean;
  conflict: boolean;
  targetId?: string;
  target?: Pick<Entry, 'id' | 'startedAt' | 'endedAt' | 'deletedAt'>;
  fields?: Pick<
    Entry,
    'categoryId' | 'planId' | 'taskId' | 'projectId' | 'habitId' | 'source'
  > & { tagIds: string[] };
};

type Stop = Pick<
  Entry,
  | 'id'
  | 'startedAt'
  | 'endedAt'
  | 'endTimeZone'
  | 'updatedAt'
  | 'deletedAt'
  | 'extensions'
>;
export type TimerResult =
  | { error: string }
  | { id: string; changed: false }
  | {
      id: string;
      changed: true;
      stopped?: Stop;
      created?: Entry;
      undo?: EntryUndo;
    };

function reject(code: string): never {
  switch (code) {
    case 'noTarget':
      throw new Error('当前没有正在计时的记录');
    case 'conflict':
      throw new Error('此记录存在未解决冲突，请先在数据与设置中选择版本');
    case 'missing':
      throw new Error('记录不存在');
    case 'timer.stale':
    case 'timer.short':
    case 'timer.reversed':
      throw new AppError(code);
    default:
      throw new AppError('core.command');
  }
}

// Reattach the exact private values kept by this host, including unknown
// extensions. A partial, out-of-scope or malformed reply can never be staged.
export function materializeTimer(
  command: TimerCommand,
  result: TimerResult,
  previous?: Entry,
  draft?: Entry,
) {
  if (!result || typeof result !== 'object') throw new AppError('core.command');
  if ('error' in result) reject(result.error);
  const { action } = command;
  if (result.id !== (action === 'stop' ? command.targetId : command.id))
    throw new AppError('core.command');
  const id = action === 'stop' ? previous?.id : command.id;
  if (!id) throw new AppError('core.command');
  if (result.changed === false) return { id, changed: false as const };
  const { stopped, created, undo } = result;
  if (
    result.changed !== true ||
    !!stopped !== (action !== 'start') ||
    !!created !== (action !== 'stop') ||
    !!undo !== (action === 'switch') ||
    (stopped &&
      (!previous ||
        stopped.id !== command.targetId ||
        stopped.startedAt !== previous.startedAt ||
        stopped.updatedAt !== command.savedAt ||
        (stopped.deletedAt
          ? stopped.deletedAt !== command.at || stopped.endedAt !== null
          : !stopped.endedAt ||
            Date.parse(stopped.endedAt) !== Date.parse(command.at) ||
            stopped.endTimeZone !== command.timeZone))) ||
    (created &&
      (!draft ||
        created.id !== command.id ||
        created.startedAt !== command.at ||
        created.createdAt !== command.savedAt ||
        created.updatedAt !== command.savedAt ||
        created.createdOnDeviceId !== command.deviceId ||
        created.startTimeZone !== command.timeZone ||
        created.endedAt ||
        created.deletedAt)) ||
    (undo &&
      (undo.kind !== 'switch' ||
        undo.workspaceId !== command.workspaceId ||
        undo.at !== command.at))
  )
    throw new AppError('core.command');

  let ended: Entry | undefined;
  if (stopped && previous) {
    const extensions = { ...previous.extensions };
    if (!stopped.deletedAt) {
      const proof = stopped.extensions?.['lifelog.timerStop'];
      if (
        !proof ||
        typeof proof !== 'object' ||
        !('operation' in proof) ||
        proof.operation !== command.id
      )
        throw new AppError('core.command');
      extensions['lifelog.timerStop'] = { ...proof, entry: previous.id };
    }
    ended = {
      ...previous,
      updatedAt: stopped.updatedAt,
      deletedAt: stopped.deletedAt,
      ...(stopped.deletedAt
        ? {}
        : { endedAt: stopped.endedAt, endTimeZone: stopped.endTimeZone }),
      extensions,
    };
  }
  let started: Entry | undefined;
  if (created && draft) {
    const extensions = { ...draft.extensions };
    if (previous) {
      const proof = created.extensions?.['lifelog.switchedFrom'];
      if (
        !proof ||
        typeof proof !== 'object' ||
        !('operation' in proof) ||
        proof.operation !== command.id
      )
        throw new AppError('core.command');
      extensions['lifelog.switchedFrom'] = { ...proof, entry: previous.id };
    }
    started = {
      ...created,
      tagIds: draft.tagIds,
      description: draft.description,
      extensions,
    };
  }
  return {
    id,
    changed: true as const,
    ended,
    started,
    undo:
      undo && previous && ended && started
        ? { ...undo, before: [previous], after: [ended, started] }
        : undefined,
  };
}
