import { createSubject, editSubject } from './catalog-commands.ts';
import { AppError } from './errors.ts';
import { request, runInline, type Operation } from './operation.ts';
import { taskInView } from './agenda-policy.ts';
import { recurrenceDates } from './agenda-dates.ts';
import {
  addEntryProgram,
  clone,
  ensureTags,
  uid,
  validateTask,
  dateKey,
  shiftDate,
  systemZone,
  categoryIncludes,
  type Workspace,
  type Task,
  type EntryInput,
  type RecurrenceRule,
} from './core.ts';
import { entryEffort } from './effort.ts';
import type { Entry } from './core.ts';
import {
  moveTaskInstant,
  taskDate,
  taskInstant,
  taskPlan,
} from './task-time.ts';

export type TaskInput = Pick<Task, 'title'> &
  Partial<
    Pick<
      Task,
      | 'notes'
      | 'projectId'
      | 'categoryId'
      | 'plannedDate'
      | 'deadlineDate'
      | 'estimateMinutes'
      | 'plannedAt'
      | 'deadlineAt'
      | 'reminder'
    >
  > & { tags?: string[]; repeat?: RecurrenceRule | null; timeZone?: string };

export function* addTaskProgram(
  w: Workspace,
  input: TaskInput,
  deviceId: string,
): Operation<Task> {
  const at = new Date().toISOString();
  const id = uid();
  const draft = { ...w, tags: [...w.tags] };
  const fields: Partial<Task> = {
    title: input.title,
    notes: input.notes || '',
    projectId: input.projectId || null,
    categoryId: input.categoryId || null,
    tagIds: ensureTags(draft, input.tags || []),
    plannedDate: input.plannedDate || null,
    deadlineDate: input.deadlineDate || null,
    estimateMinutes: input.estimateMinutes ?? null,
    ...(input.plannedAt ? { plannedAt: input.plannedAt } : {}),
    ...(input.deadlineAt ? { deadlineAt: input.deadlineAt } : {}),
    ...(input.reminder ? { reminder: input.reminder } : {}),
  };
  if (input.repeat)
    fields.recurrence = {
      ...input.repeat,
      seriesId: uid(),
      index: 0,
      anchorDate: fields.plannedDate || '',
      timeZone: input.timeZone || systemZone(),
    };
  const { row: task, feature } = yield* createSubject(
    { collection: 'tasks', id, at, device: deviceId, fields },
    (row) => validateTask(row, draft),
  );
  w.tags = draft.tags;
  w.tasks ??= [];
  w.tasks.push(task);
  enableTaskFeatures(w);
  if (!w.manifest.requiredFeatures.includes(feature))
    w.manifest.requiredFeatures.push(feature);
  return task;
}
export function* updateTaskProgram(
  w: Workspace,
  id: string,
  patch: Partial<Task>,
): Operation<Task> {
  const index = w.tasks.findIndex((t) => t.id === id);
  if (index < 0) throw new Error('任务不存在');
  const previous = w.tasks[index];
  if (
    taskPlan(w, previous) &&
    (patch.plannedAt ||
      (patch.plannedDate !== undefined &&
        patch.plannedDate !== previous.plannedDate))
  )
    throw new Error('待办已安排时段，请编辑原日程');
  const changes = clone(patch);
  // A cancelled block must not prevent choosing a fresh point/date.
  if (
    previous.scheduledPlanId &&
    !taskPlan(w, previous) &&
    (patch.plannedAt !== undefined || patch.plannedDate !== undefined) &&
    patch.scheduledPlanId === undefined
  )
    changes.scheduledPlanId = null;
  for (const [day, field] of [
    ['plannedDate', 'plannedAt'],
    ['deadlineDate', 'deadlineAt'],
  ] as const) {
    if (
      patch[day] !== undefined &&
      patch[field] === undefined &&
      previous[field]
    ) {
      const moved = patch[day]
        ? moveTaskInstant(previous[field]!, patch[day]!)
        : null;
      if (patch[day] && !moved)
        throw new Error('该日期的当地时间不存在，请另选时间');
      changes[field] = moved;
    }
  }
  const prepared = { ...previous, ...changes };
  if (
    (prepared.reminder?.basis === 'planned' && !prepared.plannedAt) ||
    (prepared.reminder?.basis === 'deadline' && !prepared.deadlineAt)
  ) {
    if (patch.reminder) throw new Error('请先设置提醒对应的具体时刻');
    changes.reminder = null;
  }
  const next = yield* editSubject(
    previous,
    changes,
    new Date().toISOString(),
    (row) => validateTask(row, w),
  );
  w.tasks[index] = next;
  enableTaskFeatures(w);
  return next;
}
function enableTaskFeatures(w: Workspace) {
  if (
    w.tasks.some(
      (t) => t.plannedAt || t.deadlineAt || t.reminder || t.scheduledPlanId,
    ) &&
    !w.manifest.requiredFeatures.includes('task-times-v1')
  )
    w.manifest.requiredFeatures.push('task-times-v1');
  if (
    w.tasks.some((t) => t.recurrence || t.nextTaskId) &&
    !w.manifest.requiredFeatures.includes('recurring-tasks-v1')
  )
    w.manifest.requiredFeatures.push('recurring-tasks-v1');
}
export function* setTaskRepeatProgram(
  w: Workspace,
  id: string,
  rule: RecurrenceRule | null,
  timeZone = systemZone(),
): Operation<Task> {
  const t = w.tasks.find((t) => t.id === id);
  if (!t) throw new Error('任务不存在');
  if (t.nextTaskId)
    throw new Error('下一次任务已生成，请在下一次任务中修改重复规则');
  return yield* updateTaskProgram(w, id, {
    recurrence: rule
      ? {
          ...rule,
          seriesId: uid(),
          index: 0,
          anchorDate: t.plannedDate || '',
          timeZone,
        }
      : null,
  });
}
export function nextTaskDate(task: Task, at: string, instant = task.plannedAt) {
  const r = task.recurrence;
  if (!r || !task.plannedDate) return null;
  const today = dateKey(at, r.timeZone);
  const scheduledDay = instant
    ? dateKey(instant.at, r.timeZone)
    : task.plannedDate;
  const after = [today, task.plannedDate, scheduledDay].sort().at(-1)!;
  const candidates = recurrenceDates(
    r,
    r.anchorDate,
    shiftDate(after, 1),
    shiftDate(after, 366),
  );
  for (const date of candidates)
    if (validNextTaskTimes(task, date, instant)) return date;
  return null;
}
function taskDateShift(task: Task, date: string) {
  return Math.round(
    (Date.parse(date + 'T12:00Z') - Date.parse(task.plannedDate + 'T12:00Z')) /
      86400000,
  );
}
function validNextTaskTimes(
  task: Task,
  date: string,
  instant = task.plannedAt,
) {
  if (instant && !moveTaskInstant(instant, date)) return false;
  const shift = taskDateShift(task, date);
  if (
    task.deadlineAt &&
    !moveTaskInstant(task.deadlineAt, shiftDate(task.deadlineDate!, shift))
  )
    return false;
  const reminder = task.reminder;
  return (
    reminder?.basis !== 'custom' ||
    !!moveTaskInstant(
      reminder,
      shiftDate(dateKey(reminder.at, reminder.timeZone), shift),
    )
  );
}
type Shifted = Pick<
  Task,
  'plannedDate' | 'plannedAt' | 'deadlineDate' | 'deadlineAt'
> & { reminder?: import('./core.ts').TaskInstant | null };
export type Completion = {
  task: Pick<
    Task,
    'recurrence' | 'reminder' | 'scheduledPlanId' | 'nextTaskId'
  >;
  at: string;
  shifted: Shifted | null;
  minutes?: number;
};

function shiftedTimes(
  task: Task,
  date: string,
  instant: Task['plannedAt'],
): Shifted {
  const shift = taskDateShift(task, date);
  const deadlineDate = task.deadlineDate
    ? shiftDate(task.deadlineDate, shift)
    : null;
  const result: Shifted = { plannedDate: date, deadlineDate };
  if (instant) result.plannedAt = moveTaskInstant(instant, date);
  if (task.deadlineAt && deadlineDate)
    result.deadlineAt = moveTaskInstant(task.deadlineAt, deadlineDate);
  if (task.reminder?.basis === 'custom') {
    const value = task.reminder;
    result.reminder = moveTaskInstant(
      value,
      shiftDate(dateKey(value.at, value.timeZone), shift),
    );
  }
  return result;
}
/** Completing never stops a timer or changes recorded effort. IDs are stable across devices. */
export function* completeTaskProgram(
  w: Workspace,
  id: string,
  at = new Date().toISOString(),
): Operation<Task> {
  const task = w.tasks.find((t) => t.id === id && !t.deletedAt);
  if (!task) throw new Error('任务已删除或不存在');
  if (!Number.isFinite(Date.parse(at))) throw new Error('完成时间无效');
  if (task.completedAt) return task;
  const instant = taskInstant(w, task);
  const plan = taskPlan(w, task);
  const date = task.nextTaskId ? null : nextTaskDate(task, at, instant);
  const { recurrence, reminder, scheduledPlanId, nextTaskId } = task;
  const result = yield* request('taskCompletion', {
    task: { recurrence, reminder, scheduledPlanId, nextTaskId },
    at,
    shifted: date ? shiftedTimes(task, date, instant) : null,
    minutes: plan?.reminder?.minutesBefore,
  });
  if (
    result?.current?.completedAt !== at ||
    (result.next &&
      (!result.next.id || result.next.id !== result.current.nextTaskId))
  )
    throw new AppError('core.command');
  let next: Task | undefined;
  if (result.next && !w.tasks.some((t) => t.id === result.next?.id)) {
    next = { ...clone(task), ...result.next };
    validateTask(next, w);
  }
  // Validate the link against both rows. A failed second command must not
  // leave an orphan successor in a widget or retried foreground edit.
  const draft = next ? { ...w, tasks: [...w.tasks, next] } : w;
  const completed = yield* updateTaskProgram(draft, id, result.current);
  if (next) w.tasks = draft.tasks;
  return completed;
}
export function* recordTaskProgram(
  w: Workspace,
  taskId: string,
  input: Omit<EntryInput, 'taskId'>,
  deviceId: string,
): Operation<Entry> {
  const task = w.tasks.find((t) => t.id === taskId && !t.deletedAt);
  if (!task) throw new Error('任务已删除或不存在');
  if (!input.endedAt && task.completedAt)
    throw new Error('请先重新打开已完成任务，再开始计时');
  return yield* addEntryProgram(
    w,
    {
      description: task.title,
      categoryId: task.categoryId,
      tags: task.tagIds.map((id) => w.tags.find((t) => t.id === id)!.name),
      ...input,
      taskId,
    },
    deviceId,
  );
}
export type TaskView =
  | 'today'
  | 'inbox'
  | 'upcoming'
  | 'all'
  | 'completed'
  | 'deleted';
export function taskList(
  w: Pick<Workspace, 'tasks' | 'plans' | 'categories'>,
  view: TaskView,
  today: string,
  filters: {
    search?: string;
    categoryId?: string;
    tagId?: string;
    zone?: string;
  } = {},
) {
  const planIndex = new Map(w.plans.map((p) => [p.id, p]));
  const displayZone = filters.zone || systemZone();
  const days = new Map(
    w.tasks.map((t) => [
      t.id,
      {
        planned: taskDate(w, t, 'planned', displayZone, planIndex),
        deadline: taskDate(w, t, 'deadline', displayZone, planIndex),
      },
    ]),
  );
  const day = (t: Task, kind: 'planned' | 'deadline') => days.get(t.id)![kind];
  return (w.tasks || [])
    .filter((t) => {
      if (
        !taskInView(
          view,
          !!t.deletedAt,
          !!t.completedAt,
          day(t, 'planned'),
          day(t, 'deadline'),
          today,
        )
      )
        return false;
      if (
        filters.categoryId &&
        !categoryIncludes(w, filters.categoryId, t.categoryId)
      )
        return false;
      if (filters.tagId && !t.tagIds.includes(filters.tagId)) return false;
      if (
        filters.search &&
        ![t.title, t.notes]
          .join(' ')
          .toLowerCase()
          .includes(filters.search.toLowerCase())
      )
        return false;
      return true;
    })
    .sort((a, b) =>
      view === 'completed' || view === 'deleted'
        ? (b.deletedAt || b.completedAt || b.updatedAt).localeCompare(
            a.deletedAt || a.completedAt || a.updatedAt,
          )
        : (day(a, 'deadline') || '9999').localeCompare(
            day(b, 'deadline') || '9999',
          ) ||
          (day(a, 'planned') || '9999').localeCompare(
            day(b, 'planned') || '9999',
          ) ||
          (taskInstant(w, a, planIndex)?.at || '').localeCompare(
            taskInstant(w, b, planIndex)?.at || '',
          ) ||
          a.createdAt.localeCompare(b.createdAt) ||
          a.id.localeCompare(b.id),
    );
}
// Actual time is always derived from entries. Running time remains separate so
// completing, moving, deleting, and estimating tasks cannot manufacture history.
export function taskStats(
  w: Workspace,
  id: string,
  now = Date.now(),
  excludedIds: string[] = [],
  index?: Map<string, Entry[]>,
) {
  const entries = index
    ? index.get(id) || []
    : w.entries.filter(
        (e) => e.taskId === id && !e.deletedAt && !excludedIds.includes(e.id),
      );
  return entryEffort(entries, now);
}
export function completedToday(
  w: Pick<Workspace, 'tasks'>,
  today: string,
  zone: string,
) {
  return w.tasks.filter(
    (t) =>
      !t.deletedAt && t.completedAt && dateKey(t.completedAt, zone) === today,
  );
}

export function recordTask(...args: Parameters<typeof recordTaskProgram>) {
  return runInline(recordTaskProgram(...args));
}

export function addTask(...args: Parameters<typeof addTaskProgram>) {
  return runInline(addTaskProgram(...args));
}
export function updateTask(...args: Parameters<typeof updateTaskProgram>) {
  return runInline(updateTaskProgram(...args));
}
export function setTaskRepeat(
  ...args: Parameters<typeof setTaskRepeatProgram>
) {
  return runInline(setTaskRepeatProgram(...args));
}
export function completeTask(...args: Parameters<typeof completeTaskProgram>) {
  return runInline(completeTaskProgram(...args));
}
