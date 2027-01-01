import { calendarEngine, calendarNumber } from './calendar-engine.ts';
import { recurrenceDates } from './agenda-dates.ts';
import {
  addEntry,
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

export function addTask(w: Workspace, input: TaskInput, deviceId: string) {
  const at = new Date().toISOString();
  const task: Task = {
    schemaVersion: 1,
    id: uid(),
    title: input.title.trim(),
    notes: input.notes || '',
    projectId: input.projectId || null,
    categoryId: input.categoryId || null,
    tagIds: ensureTags(w, input.tags || []),
    plannedDate: input.plannedDate || null,
    deadlineDate: input.deadlineDate || null,
    estimateMinutes: input.estimateMinutes ?? null,
    completedAt: null,
    deletedAt: null,
    createdAt: at,
    updatedAt: at,
    createdOnDeviceId: deviceId,
    extensions: {},
    ...(input.plannedAt ? { plannedAt: clone(input.plannedAt) } : {}),
    ...(input.deadlineAt ? { deadlineAt: clone(input.deadlineAt) } : {}),
    ...(input.reminder ? { reminder: clone(input.reminder) } : {}),
  };
  if (input.repeat)
    task.recurrence = {
      ...input.repeat,
      seriesId: uid(),
      index: 0,
      anchorDate: task.plannedDate || '',
      timeZone: input.timeZone || systemZone(),
    };
  validateTask(task, w);
  w.tasks ??= [];
  w.tasks.push(task);
  enableTaskFeatures(w);
  if (!w.manifest.requiredFeatures.includes('tasks-v1'))
    w.manifest.requiredFeatures.push('tasks-v1');
  return task;
}
export function updateTask(w: Workspace, id: string, patch: Partial<Task>) {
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
  const next = {
    ...previous,
    ...clone(patch),
    id,
    createdAt: previous.createdAt,
    schemaVersion: previous.schemaVersion,
    createdOnDeviceId: previous.createdOnDeviceId,
    updatedAt: new Date().toISOString(),
  };
  next.title = next.title.trim();
  // A cancelled block must not prevent choosing a fresh point/date.
  if (
    previous.scheduledPlanId &&
    !taskPlan(w, previous) &&
    (patch.plannedAt !== undefined || patch.plannedDate !== undefined) &&
    patch.scheduledPlanId === undefined
  )
    next.scheduledPlanId = null;
  for (const [day, field] of [
    ['plannedDate', 'plannedAt'],
    ['deadlineDate', 'deadlineAt'],
  ] as const) {
    if (patch[day] !== undefined && patch[field] === undefined && next[field]) {
      const moved = next[day]
        ? moveTaskInstant(next[field]!, next[day]!)
        : null;
      if (next[day] && !moved)
        throw new Error('该日期的当地时间不存在，请另选时间');
      next[field] = moved;
    }
  }
  if (
    (next.reminder?.basis === 'planned' && !next.plannedAt) ||
    (next.reminder?.basis === 'deadline' && !next.deadlineAt)
  ) {
    if (patch.reminder) throw new Error('请先设置提醒对应的具体时刻');
    next.reminder = null;
  }
  validateTask(next, w);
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
export function setTaskRepeat(
  w: Workspace,
  id: string,
  rule: RecurrenceRule | null,
  timeZone = systemZone(),
) {
  const t = w.tasks.find((t) => t.id === id);
  if (!t) throw new Error('任务不存在');
  if (t.nextTaskId)
    throw new Error('下一次任务已生成，请在下一次任务中修改重复规则');
  return updateTask(w, id, {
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
  if (candidates)
    return (
      candidates.find((date) => validNextTaskTimes(task, date, instant)) ?? null
    );
  // A monthly day can be absent for one month (e.g. 31 January); skip that month.
  for (let i = 1; i <= 366; i++) {
    const date = shiftDate(after, i);
    if (r.until && date > r.until) return null;
    const day = new Date(date + 'T12:00Z').getUTCDay();
    const delta = Math.round(
      (Date.parse(date + 'T12:00Z') - Date.parse(r.anchorDate + 'T12:00Z')) /
        86400000,
    );
    if (
      r.frequency === 'daily' ||
      (r.frequency === 'weekdays' && day !== 0 && day !== 6) ||
      (r.frequency === 'weekly' && delta % 7 === 0) ||
      (r.frequency === 'monthly' && date.slice(8) === r.anchorDate.slice(8))
    )
      if (validNextTaskTimes(task, date, instant)) return date;
  }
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
/** Completing never stops a timer or changes recorded effort. IDs are stable across devices. */
export function completeTask(
  w: Workspace,
  id: string,
  at = new Date().toISOString(),
) {
  const task = w.tasks.find((t) => t.id === id && !t.deletedAt);
  if (!task) throw new Error('任务已删除或不存在');
  if (!Number.isFinite(Date.parse(at))) throw new Error('完成时间无效');
  if (task.completedAt) return task;
  const instant = taskInstant(w, task);
  const plan = taskPlan(w, task);
  const date = task.nextTaskId ? null : nextTaskDate(task, at, instant);
  let nextId = task.nextTaskId;
  if (date && task.recurrence) {
    nextId = `${task.recurrence.seriesId}-n-${task.recurrence.index + 1}`;
    if (!w.tasks.some((t) => t.id === nextId)) {
      const shift = taskDateShift(task, date);
      const next: Task = {
        ...clone(task),
        id: nextId,
        plannedDate: date,
        ...(instant ? { plannedAt: moveTaskInstant(instant, date) } : {}),
        ...(task.scheduledPlanId ? { scheduledPlanId: null } : {}),
        deadlineDate: task.deadlineDate
          ? shiftDate(task.deadlineDate, shift)
          : null,
        recurrence: { ...task.recurrence, index: task.recurrence.index + 1 },
        nextTaskId: null,
        completedAt: null,
        createdAt: at,
        updatedAt: at,
      };
      if (next.deadlineAt && next.deadlineDate) {
        next.deadlineAt = moveTaskInstant(next.deadlineAt, next.deadlineDate);
        if (!next.deadlineAt)
          throw new Error('该日期的当地时间不存在，请另选时间');
      }
      if (next.reminder?.basis === 'custom') {
        const moved = moveTaskInstant(
          next.reminder,
          shiftDate(dateKey(next.reminder.at, next.reminder.timeZone), shift),
        );
        if (!moved) throw new Error('该日期的当地时间不存在，请另选时间');
        next.reminder = { basis: 'custom', ...moved };
      } else if (!next.reminder && plan?.reminder && instant)
        next.reminder = {
          basis: 'planned',
          minutesBefore: plan.reminder.minutesBefore,
        };
      validateTask(next, w);
      w.tasks.push(next);
    }
  }
  return updateTask(w, id, {
    completedAt: at,
    ...(nextId ? { nextTaskId: nextId } : {}),
  });
}
export function recordTask(
  w: Workspace,
  taskId: string,
  input: Omit<EntryInput, 'taskId'>,
  deviceId: string,
) {
  const task = w.tasks.find((t) => t.id === taskId && !t.deletedAt);
  if (!task) throw new Error('任务已删除或不存在');
  if (!input.endedAt && task.completedAt)
    throw new Error('请先重新打开已完成任务，再开始计时');
  return addEntry(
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
  const engine = calendarEngine();
  const viewCode =
    { today: 0, inbox: 1, upcoming: 2, all: 3, completed: 4, deleted: 5 }[
      view
    ] ?? 3;
  const todayCode = calendarNumber(today);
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
      if (engine) {
        const planned = day(t, 'planned'),
          deadline = day(t, 'deadline');
        if (
          !engine.taskVisible(
            viewCode,
            !!t.deletedAt,
            !!t.completedAt,
            planned ? calendarNumber(planned) : 0,
            deadline ? calendarNumber(deadline) : 0,
            todayCode,
          )
        )
          return false;
      } else {
        if (view === 'deleted' ? !t.deletedAt : !!t.deletedAt) return false;
        if (
          view !== 'deleted' &&
          (view === 'completed' ? !t.completedAt : !!t.completedAt)
        )
          return false;
        if (
          view === 'today' &&
          !(day(t, 'planned') && day(t, 'planned')! <= today) &&
          !(day(t, 'deadline') && day(t, 'deadline')! <= today)
        )
          return false;
        if (view === 'inbox' && day(t, 'planned')) return false;
        if (
          view === 'upcoming' &&
          !(
            (day(t, 'planned') && day(t, 'planned')! > today) ||
            (day(t, 'deadline') && day(t, 'deadline')! > today)
          )
        )
          return false;
      }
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
