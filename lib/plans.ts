import { runInline, type Operation } from './operation.ts';
import { weekday } from './agenda-dates.ts';
import {
  expandedPlans,
  getPlan,
  materializePlan,
  enablePlanFeatures,
  type PlanCatalog,
} from './recurrence.ts';
import {
  addEntryProgram,
  clone,
  ensureTags,
  uid,
  validatePlan,
  validDate,
  dateKey,
  shiftDate,
  rangeBounds,
  type Workspace,
  type Plan,
  type PlanSchedule,
  type EntryInput,
  type Entry,
  type Task,
} from './core.ts';
import { entryEffort } from './effort.ts';
import { updateTaskProgram } from './tasks.ts';

export type PlanInput = Pick<Plan, 'title' | 'schedule'> &
  Partial<
    Pick<
      Plan,
      'notes' | 'categoryId' | 'taskId' | 'reminder' | 'projectId' | 'habitId'
    >
  > & {
    tags?: string[];
  };

export function addPlan(w: Workspace, input: PlanInput, deviceId: string) {
  const at = new Date().toISOString();
  const p: Plan = {
    schemaVersion: 1,
    id: uid(),
    title: input.title.trim(),
    notes: input.notes || '',
    schedule: clone(input.schedule),
    taskId: input.taskId || null,
    ...(input.habitId ? { habitId: input.habitId } : {}),
    projectId:
      input.projectId !== undefined
        ? input.projectId
        : (w.tasks.find((t) => t.id === input.taskId)?.projectId ?? null),
    categoryId: input.categoryId || null,
    tagIds: ensureTags(w, input.tags || []),
    createdAt: at,
    updatedAt: at,
    createdOnDeviceId: deviceId,
    deletedAt: null,
    extensions: {},
    ...(input.reminder ? { reminder: clone(input.reminder) } : {}),
  };
  validatePlan(p, w);
  w.plans ??= [];
  w.plans.push(p);
  if (!w.manifest.requiredFeatures.includes('plans-v1'))
    w.manifest.requiredFeatures.push('plans-v1');
  enablePlanFeatures(w);
  return p;
}

export function updatePlan(w: Workspace, id: string, patch: Partial<Plan>) {
  materializePlan(w, id);
  const index = w.plans.findIndex((p) => p.id === id);
  if (index < 0) throw new Error('日程不存在');
  const previous = w.plans[index];
  const p = {
    ...previous,
    ...clone(patch),
    id,
    schemaVersion: previous.schemaVersion,
    createdAt: previous.createdAt,
    createdOnDeviceId: previous.createdOnDeviceId,
    updatedAt: new Date().toISOString(),
  };
  if (previous.extensions.taskSchedule && p.taskId !== previous.taskId)
    throw new Error('待办关联的安排无效');
  p.title = p.title.trim();
  validatePlan(p, w);
  w.plans[index] = p;
  enablePlanFeatures(w);
  return p;
}

/** Replace a task point with one linked block, preserving task identity/history. */
export function* arrangeTaskProgram(
  w: Workspace,
  taskId: string,
  input: PlanInput,
  deviceId: string,
): Operation<Plan> {
  const task = w.tasks.find(
    (t) => t.id === taskId && !t.deletedAt && !t.completedAt,
  );
  if (!task) throw new Error('任务已删除或不存在');
  const existing = w.plans.find(
    (p) => p.id === task.scheduledPlanId && !p.deletedAt,
  );
  if (existing) throw new Error('待办已安排时段，请编辑原日程');
  // Two offline devices arranging the same task must create candidates for
  // one block, never two apparently independent appointments.
  const id = ('task-slot-' + task.id).slice(0, 80);
  const previous = w.plans.find((p) => p.id === id);
  if (
    previous &&
    (previous.taskId !== task.id || !previous.extensions.taskSchedule)
  )
    throw new Error('待办关联的安排无效');
  const fields = {
    ...input,
    taskId,
    reminder:
      input.reminder !== undefined
        ? input.reminder
        : task.reminder?.basis === 'planned'
          ? {
              minutesBefore: task.reminder.minutesBefore,
              timeZone:
                input.schedule.kind === 'timed'
                  ? input.schedule.timeZone
                  : task.plannedAt!.timeZone,
            }
          : null,
  };
  const plan = previous
    ? updatePlan(w, id, {
        ...fields,
        tagIds: ensureTags(w, input.tags || []),
        deletedAt: null,
        outcome: null,
      })
    : addPlan(w, fields, deviceId);
  if (!previous) plan.id = id;
  plan.extensions.taskSchedule = true;
  yield* updateTaskProgram(w, taskId, {
    plannedAt: null,
    plannedDate:
      plan.schedule.kind === 'timed'
        ? dateKey(plan.schedule.start, plan.schedule.timeZone)
        : plan.schedule.startDate,
    scheduledPlanId: plan.id,
    ...(task.reminder?.basis === 'planned' ? { reminder: null } : {}),
  });
  return plan;
}

export function* recordPlanProgram(
  w: Workspace,
  id: string,
  input: Omit<EntryInput, 'planId'>,
  deviceId: string,
): Operation<Entry> {
  const p = materializePlan(w, id);
  if (!p || p.deletedAt) throw new Error('日程已取消或不存在');
  if (!input.endedAt && p.outcome)
    throw new Error('请先重新打开日程，再开始计时');
  return yield* addEntryProgram(
    w,
    {
      description: p.title,
      categoryId: p.categoryId,
      tags: p.tagIds.map((id) => w.tags.find((t) => t.id === id)!.name),
      taskId: p.taskId,
      ...input,
      planId: p.id,
    },
    deviceId,
  );
}

export function setPlanOutcome(
  w: Workspace,
  id: string,
  status: 'completed' | 'skipped' | null,
  at = new Date().toISOString(),
) {
  const plan = getPlan(w, id);
  if (!plan || plan.deletedAt) throw new Error('日程已取消或不存在');
  return updatePlan(w, id, { outcome: status ? { status, at } : null });
}

export function weekStart(date: string) {
  return shiftDate(date, 1 - weekday(date));
}
export function calendarDates(date: string, view: 'day' | 'week' | 'month') {
  if (!validDate(date)) throw new Error('请选择有效日期');
  const first =
    view === 'day'
      ? date
      : view === 'week'
        ? weekStart(date)
        : weekStart(date.slice(0, 8) + '01');
  return Array.from(
    { length: view === 'day' ? 1 : view === 'week' ? 7 : 42 },
    (_, i) => shiftDate(first, i),
  );
}
export function occursOn(schedule: PlanSchedule, date: string, zone: string) {
  return schedule.kind === 'all-day'
    ? schedule.startDate <= date && date < schedule.endDate
    : dateKey(schedule.start, zone) <= date &&
        date <= dateKey(Date.parse(schedule.end) - 1, zone);
}
export function planList(
  w: PlanCatalog,
  filters: {
    from?: string;
    to?: string;
    deleted?: boolean;
    search?: string;
  } = {},
  zone = 'UTC',
) {
  if (
    (filters.from && !validDate(filters.from)) ||
    (filters.to && !validDate(filters.to)) ||
    (filters.from && filters.to && filters.from > filters.to)
  )
    throw new Error('日程查询日期范围无效');
  const query = filters.search?.trim().toLocaleLowerCase();
  const from =
    filters.from ||
    (filters.to ? shiftDate(filters.to, -30) : dateKey(Date.now(), zone));
  const to = filters.to || shiftDate(from, 30);
  const savedIds = new Set(w.plans.map((p) => p.id));
  return expandedPlans(w, from, to, zone)
    .filter((p) => {
      if (filters.deleted ? !p.deletedAt : !!p.deletedAt) return false;
      const start =
        p.schedule.kind === 'all-day'
          ? p.schedule.startDate
          : dateKey(p.schedule.start, zone);
      const end =
        p.schedule.kind === 'all-day'
          ? shiftDate(p.schedule.endDate, -1)
          : dateKey(Date.parse(p.schedule.end) - 1, zone);
      return (
        (!(p.occurrence && !savedIds.has(p.id)) ||
          (end >= from && start <= to)) &&
        (!filters.from || end >= filters.from) &&
        (!filters.to || start <= filters.to) &&
        (!query ||
          (p.title + '\n' + p.notes).toLocaleLowerCase().includes(query))
      );
    })
    .sort((a, b) => {
      const key = (p: Plan) =>
        p.schedule.kind === 'timed' ? p.schedule.start : p.schedule.startDate;
      return key(a).localeCompare(key(b)) || a.id.localeCompare(b.id);
    });
}
/** Timed plans conflict when their instants overlap. All-day plans are date
 * banners (trips, birthdays, leave) and coexist with timed or all-day plans. */
export function planOverlaps(
  w: Workspace,
  schedule: PlanSchedule,
  zone: string,
  excludeId?: string,
) {
  if (schedule.kind !== 'timed') return [];
  const from = dateKey(schedule.start, zone);
  const to = dateKey(schedule.end, zone);
  return expandedPlans(w, from, to, zone).filter((p) => {
    if (p.deletedAt || p.id === excludeId || p.schedule.kind !== 'timed')
      return false;
    const s = p.schedule;
    return (
      Date.parse(s.start) < Date.parse(schedule.end) &&
      Date.parse(schedule.start) < Date.parse(s.end)
    );
  });
}
export function planStats(
  w: Workspace,
  id: string,
  now = Date.now(),
  excludedIds: string[] = [],
) {
  const p = getPlan(w, id);
  const entries = w.entries.filter(
    (e) => e.planId === id && !e.deletedAt && !excludedIds.includes(e.id),
  );
  return planEffort(p, entries, now);
}
export function planEffort(p: Plan | undefined, entries: Entry[], now: number) {
  const { actualMs, runningMs, entries: sorted } = entryEffort(entries, now);
  return {
    plannedMs:
      p?.schedule.kind === 'timed'
        ? Date.parse(p.schedule.end) - Date.parse(p.schedule.start)
        : null,
    actualMs,
    runningMs,
    entries: sorted,
  };
}

// Real elapsed time keeps both occurrences of a repeated DST hour selectable.
// Each day carries its own labels and may have 23, 24, or 25 hours.
export function calendarDay(date: string, zone: string) {
  const { start, end } = rangeBounds(date, date, zone);
  const slots: number[] = [];
  for (let at = start; at < end; at += 30 * 60000) slots.push(at);
  return { date, start, end, slots, minutes: (end - start) / 60000 };
}
export type CalendarItem = {
  id: string;
  kind: 'plan' | 'entry' | 'task';
  title: string;
  start: number;
  end: number;
  categoryId: string | null;
  plan?: Plan;
  entry?: Entry;
  task?: Task;
};
export function calendarItems(
  w: Workspace,
  now: number,
  includeActual: boolean,
  excludedEntryIds: string[] = [],
): CalendarItem[] {
  const owners = new Map(w.tasks.map((t) => [t.id, t.scheduledPlanId]));
  return [
    ...w.tasks
      .filter((t) => !t.deletedAt && !!t.plannedAt)
      .map((t) => ({
        id: t.id,
        kind: 'task' as const,
        title: t.title,
        start: Date.parse(t.plannedAt!.at),
        end: Date.parse(t.plannedAt!.at),
        categoryId: t.categoryId,
        task: t,
      })),
    ...w.plans
      .filter(
        (p) =>
          !p.deletedAt &&
          p.schedule.kind === 'timed' &&
          (!p.extensions.taskSchedule || owners.get(p.taskId || '') === p.id),
      )
      .map((p) => {
        const s = p.schedule as Extract<PlanSchedule, { kind: 'timed' }>;
        return {
          id: p.id,
          kind: 'plan' as const,
          title: p.title,
          start: Date.parse(s.start),
          end: Date.parse(s.end),
          categoryId: p.categoryId,
          plan: p,
        };
      }),
    ...(includeActual
      ? w.entries
          .filter((e) => !e.deletedAt && !excludedEntryIds.includes(e.id))
          .map((e) => ({
            id: e.id,
            kind: 'entry' as const,
            title: e.description || '未填写内容',
            start: Date.parse(e.startedAt),
            end: e.endedAt ? Date.parse(e.endedAt) : now,
            categoryId: e.categoryId,
            entry: e,
          }))
      : []),
  ];
}
export function layoutDay(items: CalendarItem[], start: number, end: number) {
  const clipped = items
    .filter(
      (i) =>
        i.start < end && (i.kind === 'task' ? i.start >= start : i.end > start),
    )
    .map((i) => ({
      ...i,
      top: (Math.max(start, i.start) - start) / 60000,
      // Point height is layout-only; its data duration remains zero.
      height:
        i.kind === 'task'
          ? 32
          : (Math.min(end, i.end) - Math.max(start, i.start)) / 60000,
      lane: 0,
      lanes: 1,
    }))
    .sort(
      (a, b) =>
        a.top - b.top || b.height - a.height || a.id.localeCompare(b.id),
    );
  let group: typeof clipped = [],
    until = -1,
    laneEnds: number[] = [];
  const finish = () => {
    for (const i of group) i.lanes = laneEnds.length;
    group = [];
    laneEnds = [];
  };
  for (const i of clipped) {
    if (i.top >= until) finish();
    let lane = laneEnds.findIndex((end) => end <= i.top);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = i.top + i.height;
    i.lane = lane;
    group.push(i);
    until = Math.max(...laneEnds);
  }
  finish();
  return clipped;
}

export function recordPlan(...args: Parameters<typeof recordPlanProgram>) {
  return runInline(recordPlanProgram(...args));
}

export function arrangeTask(...args: Parameters<typeof arrangeTaskProgram>) {
  return runInline(arrangeTaskProgram(...args));
}
