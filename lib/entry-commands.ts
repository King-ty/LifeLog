import {
  ensureTags,
  uid,
  validateStoredEntry,
  type Entry,
  type EntryInput,
  type Workspace,
} from './core.ts';
import { AppError } from './errors.ts';
import { request, type Operation, runInline } from './operation.ts';

const receipt = 'lifelog.timerStop';
type Times = Pick<
  Entry,
  'startedAt' | 'endedAt' | 'startTimeZone' | 'endTimeZone' | 'deletedAt'
>;
type Fields = Omit<EntryInput, 'description' | 'tags' | 'extensions'> & {
  tagIds: string[];
  planProject?: string | null;
  taskProject?: string | null;
  planHabit?: string | null;
  duration: boolean;
};
type Revision = Times &
  Pick<Entry, 'id' | 'createdAt' | 'updatedAt'> & {
    extensions: Record<string, boolean>;
  };
export type EntryWrite =
  | { kind: 'create'; fields: Fields; id: string; device: string; at: string }
  | { kind: 'edit'; row: Revision; patch: Partial<Times>; at: string };
export type WriteResult<T> =
  | { row: T }
  | { error: 'start' | 'order' | 'futureStart' | 'futureEnd' };

function accepted<T extends { id: string; updatedAt: string }>(
  result: WriteResult<T>,
  id: string,
  at: string,
): T {
  if (!result || typeof result !== 'object') throw new AppError('core.command');
  if ('error' in result) {
    switch (result.error) {
      case 'start':
        throw new Error('记录格式或开始时间无效');
      case 'order':
        throw new Error('结束时间必须晚于开始时间');
      case 'futureStart':
        throw new AppError('entry.futureStart');
      case 'futureEnd':
        throw new Error('实际记录的结束时间不能在未来');
    }
  }
  if (
    !('row' in result) ||
    result.row?.id !== id ||
    result.row.updatedAt !== at
  )
    throw new AppError('core.command');
  return result.row;
}

// The store keeps unbounded text, tag arrays and arbitrary extensions local.
// Tag creation is staged until both Rust planning and reference checks pass.
export function* addEntryProgram(
  w: Workspace,
  input: EntryInput,
  deviceId: string,
): Operation<Entry> {
  const at = new Date(Date.now()).toISOString(),
    id = uid();
  const plan = w.plans.find((p) => p.id === input.planId);
  const task = input.taskId
    ? w.tasks.find((t) => t.id === input.taskId)
    : undefined;
  const duration =
    !!plan?.habitId &&
    w.habits.some((h) => h.id === plan.habitId && h.kind === 'duration');
  const fields: Fields = {
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    timeZone: input.timeZone,
    source: input.source,
    categoryId: input.categoryId || null,
    tagIds: [],
    taskId: input.taskId || null,
    planId: input.planId || null,
    projectId: input.projectId,
    habitId: input.habitId,
    planProject: plan?.projectId,
    taskProject: task?.projectId,
    planHabit: plan?.habitId,
    duration,
  };
  const result = yield* request('entryWrite', {
    command: { kind: 'create', fields, id, device: deviceId, at },
  });
  const row = accepted(result, id, at);
  const draft = input.tags?.length ? { ...w, tags: [...w.tags] } : w;
  const entry: Entry = {
    ...row,
    description: (input.description || '').trim(),
    tagIds: ensureTags(draft, input.tags || []),
    extensions: { ...input.extensions },
  };
  validateStoredEntry(entry, draft);
  if (draft !== w) w.tags = draft.tags;
  w.entries.push(entry);
  return entry;
}

function times(row: Partial<Entry>): Partial<Times> {
  const { startedAt, endedAt, startTimeZone, endTimeZone, deletedAt } = row;
  return { startedAt, endedAt, startTimeZone, endTimeZone, deletedAt };
}
export function* updateEntryProgram(
  w: Workspace,
  id: string,
  patch: Partial<Entry>,
): Operation<Entry> {
  const index = w.entries.findIndex((e) => e.id === id);
  if (index < 0) throw new Error('记录不存在');
  const prev = w.entries[index],
    at = new Date(Date.now()).toISOString();
  const row: Revision = {
    id,
    createdAt: prev.createdAt,
    updatedAt: prev.updatedAt,
    startedAt: prev.startedAt,
    endedAt: prev.endedAt,
    startTimeZone: prev.startTimeZone,
    endTimeZone: prev.endTimeZone,
    deletedAt: prev.deletedAt,
    extensions: prev.extensions?.[receipt] ? { [receipt]: true } : {},
  };
  const result = yield* request('entryWrite', {
    command: { kind: 'edit', row, patch: times(patch), at },
  });
  const change = accepted(result, id, at);
  if (change.createdAt !== prev.createdAt || !change.extensions)
    throw new AppError('core.command');
  const next: Entry = {
    ...prev,
    ...patch,
    id,
    createdAt: change.createdAt,
    updatedAt: change.updatedAt,
    ...times(change),
  };
  if (row.extensions[receipt] && !change.extensions[receipt]) {
    next.extensions = { ...next.extensions };
    delete next.extensions[receipt];
  }
  validateStoredEntry(next, w);
  w.entries[index] = next;
  return next;
}

export const addEntry = (...args: Parameters<typeof addEntryProgram>) =>
  runInline(addEntryProgram(...args));
export const updateEntry = (...args: Parameters<typeof updateEntryProgram>) =>
  runInline(updateEntryProgram(...args));
