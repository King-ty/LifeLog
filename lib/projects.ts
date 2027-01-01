import { actionRule, hasActionEngine } from './action-engine.ts';
import { weekday } from './agenda-dates.ts';
import {
  clone,
  rangeBounds,
  shiftDate,
  uid,
  validDate,
  validateProject,
  validateProjectBudget,
  type Conflict,
  type Project,
  type ProjectBudget,
  type Workspace,
} from './core.ts';
import { taskOverdue } from './task-time.ts';
import { expandedPlans } from './recurrence.ts';

export type ProjectInput = Pick<Project, 'name'> &
  Partial<
    Pick<
      Project,
      'notes' | 'color' | 'totalBudgetMinutes' | 'defaultWeeklyBudgetMinutes'
    >
  >;

export function addProject(
  w: Workspace,
  input: ProjectInput,
  deviceId: string,
) {
  const at = new Date().toISOString();
  const project: Project = {
    schemaVersion: 1,
    id: uid(),
    name: input.name.trim(),
    notes: input.notes || '',
    defaultWeeklyBudgetMinutes: input.defaultWeeklyBudgetMinutes ?? null,
    color: input.color || '#5865ec',
    totalBudgetMinutes: input.totalBudgetMinutes ?? null,
    completedAt: null,
    archivedAt: null,
    deletedAt: null,
    createdAt: at,
    updatedAt: at,
    createdOnDeviceId: deviceId,
    extensions: {},
  };
  validateProject(project);
  w.projects ??= [];
  w.projectBudgets ??= [];
  w.projects.push(project);
  if (!w.manifest.requiredFeatures.includes('projects-v1'))
    w.manifest.requiredFeatures.push('projects-v1');
  return project;
}

export function updateProject(
  w: Workspace,
  id: string,
  patch: Partial<Project>,
) {
  const index = w.projects.findIndex((p) => p.id === id);
  if (index < 0) throw new Error('项目不存在');
  const original = w.projects[index];
  const project = {
    ...original,
    ...clone(patch),
    id,
    schemaVersion: original.schemaVersion,
    createdAt: original.createdAt,
    createdOnDeviceId: original.createdOnDeviceId,
    updatedAt: new Date().toISOString(),
  };
  project.name = project.name.trim();
  validateProject(project);
  w.projects[index] = project;
  return project;
}

export function projectWeekStart(date: string) {
  if (!validDate(date)) throw new Error('预算日期无效');
  return shiftDate(date, 1 - weekday(date));
}

/** One portable entity per project/week. Clearing leaves a tombstone. Zero is a budget. */
export function setProjectBudget(
  w: Workspace,
  projectId: string,
  date: string,
  minutes: number | null,
  deviceId: string,
) {
  const project = w.projects.find((p) => p.id === projectId);
  if (!project || project.deletedAt) throw new Error('项目已删除或不存在');
  const weekStart = projectWeekStart(date),
    id = `${projectId}-week-${weekStart}`;
  w.projectBudgets ??= [];
  const previous = w.projectBudgets.find((b) => b.id === id);
  const plan =
    minutes === null || Number.isFinite(minutes)
      ? actionRule('projectBudget', {
          project: projectId,
          week: weekStart,
          minutes,
          previous: previous?.minutes,
        })
      : undefined;
  if (plan === null || (!previous && minutes === null)) return null;
  const at = new Date().toISOString();
  const budget: ProjectBudget = {
    schemaVersion: 1,
    id: plan?.id ?? id,
    projectId,
    weekStart,
    minutes: plan?.minutes ?? minutes ?? previous!.minutes,
    deletedAt: (plan?.deleted ?? minutes === null) ? at : null,
    createdAt: previous?.createdAt || at,
    updatedAt: at,
    createdOnDeviceId: previous?.createdOnDeviceId || deviceId,
  };
  validateProjectBudget(budget, w);
  if (previous) w.projectBudgets[w.projectBudgets.indexOf(previous)] = budget;
  else w.projectBudgets.push(budget);
  return budget;
}

export type ProjectReportRow = {
  project: Project | null;
  actualMs: number;
  runningMs: number;
  plannedMs: number;
  allDayPlans: number;
  entryCount: number;
  totalActualMs: number;
  totalRunningMs: number;
  taskCount: number;
  completedTasks: number;
  completedInPeriod: number;
  overdueTasks: number;
  taskEstimateMs: number;
  totalBudgetMinutes: number | null;
  weeklyBudgetMinutes: number | null;
  budgetConflict: boolean;
};

/** Actual and scheduled time are clipped to the selected local dates, never inferred from task estimates. */
export function projectReport(
  w: Workspace,
  from: string,
  to: string,
  zone: string,
  now = Date.now(),
  conflicts: Conflict[] = [],
) {
  if (
    !validDate(from) ||
    !validDate(to) ||
    from > to ||
    (Date.parse(to) - Date.parse(from)) / 86400000 >= 366
  )
    throw new Error('项目复盘日期范围须在 366 天以内');
  const bounds = rangeBounds(from, to, zone);
  const isWeek = from === projectWeekStart(from) && to === shiftDate(from, 6);
  const locked = new Set(conflicts.map((c) => `${c.collection}:${c.entityId}`));
  const budgets = new Map(
    (w.projectBudgets || [])
      .filter((b) => b.weekStart === from)
      .map((b) => [b.projectId, b]),
  );
  const rows: ProjectReportRow[] = [...(w.projects || []), null].map(
    (project) => {
      const budget = project && budgets.get(project.id);
      const budgetConflict =
        !!project &&
        (locked.has('projects:' + project.id) ||
          (isWeek && !!budget && locked.has('projectBudgets:' + budget.id)));
      return {
        project,
        actualMs: 0,
        runningMs: 0,
        plannedMs: 0,
        allDayPlans: 0,
        entryCount: 0,
        totalActualMs: 0,
        totalRunningMs: 0,
        taskCount: 0,
        completedTasks: 0,
        completedInPeriod: 0,
        overdueTasks: 0,
        taskEstimateMs: 0,
        totalBudgetMinutes:
          project && !locked.has('projects:' + project.id)
            ? project.totalBudgetMinutes
            : null,
        weeklyBudgetMinutes:
          isWeek && project && !budgetConflict
            ? budget && !budget.deletedAt
              ? budget.minutes
              : project.defaultWeeklyBudgetMinutes
            : null,
        budgetConflict,
      };
    },
  );
  const byId = new Map(rows.map((row) => [row.project?.id || '', row]));
  const rowFor = (id?: string | null) => byId.get(id || '') || byId.get('')!;
  const clipped = (start: number, end: number) =>
    Math.max(0, Math.min(bounds.end, end) - Math.max(bounds.start, start));
  let excludedEntries = 0;
  const projectIndex = hasActionEngine()
    ? new Map(rows.map((r, i) => [r.project?.id || '', i]))
    : undefined;
  const page: [number, number, number | null][] = [];
  const flush = () => {
    if (!page.length) return;
    const totals = actionRule('effort', {
      rows: page,
      from: bounds.start,
      to: bounds.end,
      now,
    })!;
    for (const [index, delta] of Object.entries(totals)) {
      const row = rows[Number(index)];
      row.actualMs += delta.actualMs;
      row.runningMs += delta.runningMs;
      row.totalActualMs += delta.totalActualMs;
      row.totalRunningMs += delta.totalRunningMs;
      row.entryCount += delta.entryCount;
    }
    page.length = 0;
  };
  for (const entry of w.entries) {
    if (entry.deletedAt) continue;
    if (locked.has('entries:' + entry.id)) {
      excludedEntries++;
      continue;
    }
    if (projectIndex) {
      page.push([
        projectIndex.get(entry.projectId || '') ?? rows.length - 1,
        Date.parse(entry.startedAt),
        entry.endedAt ? Date.parse(entry.endedAt) : null,
      ]);
      if (page.length === 256) flush();
      continue;
    }
    const row = rowFor(entry.projectId),
      start = Date.parse(entry.startedAt);
    const end = entry.endedAt ? Date.parse(entry.endedAt) : now;
    const ms = Math.max(0, end - start),
      periodMs = clipped(start, end);
    if (entry.endedAt) {
      row.totalActualMs += ms;
      row.actualMs += periodMs;
      if (periodMs > 0) row.entryCount++;
    } else {
      row.totalRunningMs += ms;
      row.runningMs += periodMs;
    }
  }
  flush();
  for (const plan of expandedPlans(w, from, to, zone)) {
    if (
      plan.deletedAt ||
      plan.outcome?.status === 'skipped' ||
      locked.has('plans:' + plan.id) ||
      (plan.occurrence && locked.has('planSeries:' + plan.occurrence.seriesId))
    )
      continue;
    const row = rowFor(plan.projectId);
    if (plan.schedule.kind === 'timed')
      row.plannedMs += clipped(
        Date.parse(plan.schedule.start),
        Date.parse(plan.schedule.end),
      );
    else if (plan.schedule.startDate <= to && plan.schedule.endDate > from)
      row.allDayPlans++;
  }
  const cutoff = Math.min(now, bounds.end - 1);
  for (const task of w.tasks) {
    if (task.deletedAt || locked.has('tasks:' + task.id)) continue;
    const row = rowFor(task.projectId);
    row.taskCount++;
    row.taskEstimateMs += (task.estimateMinutes || 0) * 60000;
    if (task.completedAt) {
      row.completedTasks++;
      const at = Date.parse(task.completedAt);
      if (at >= bounds.start && at < bounds.end) row.completedInPeriod++;
    } else if (taskOverdue(task, cutoff, zone)) row.overdueTasks++;
  }
  rows.sort(
    (a, b) =>
      b.actualMs - a.actualMs ||
      (a.project?.name || '').localeCompare(b.project?.name || ''),
  );
  return {
    from,
    to,
    zone,
    isWeek,
    excludedEntries,
    rows,
    total: {
      actualMs: rows.reduce((sum, r) => sum + r.actualMs, 0),
      plannedMs: rows.reduce((sum, r) => sum + r.plannedMs, 0),
      runningMs: rows.reduce((sum, r) => sum + r.runningMs, 0),
      completedInPeriod: rows.reduce((sum, r) => sum + r.completedInPeriod, 0),
      overdueTasks: rows.reduce((sum, r) => sum + r.overdueTasks, 0),
    },
  };
}

export function projectReportCsv(report: ReturnType<typeof projectReport>) {
  const cell = (value: string | number | null | undefined) => {
    const text = String(value ?? '');
    return (
      '"' +
      (/^[\s]*[=+@-]|^[\t\r]/.test(text) ? "'" : '') +
      text.replaceAll('"', '""') +
      '"'
    );
  };
  return (
    '\ufeff' +
    [
      [
        'project_id',
        'project',
        'from',
        'to',
        'time_zone',
        'actual_minutes',
        'scheduled_minutes',
        'running_minutes',
        'weekly_budget_minutes',
        'weekly_remaining_minutes',
        'total_actual_minutes',
        'total_budget_minutes',
        'current_tasks',
        'current_completed_tasks',
        'completed_in_period',
        'current_overdue_tasks',
        'all_day_events',
        'budget_conflict',
      ],
      ...report.rows.map((r) => [
        r.project?.id || '',
        r.project?.name || '',
        report.from,
        report.to,
        report.zone,
        r.actualMs / 60000,
        r.plannedMs / 60000,
        r.runningMs / 60000,
        r.weeklyBudgetMinutes,
        r.weeklyBudgetMinutes === null
          ? null
          : r.weeklyBudgetMinutes - r.actualMs / 60000,
        r.totalActualMs / 60000,
        r.totalBudgetMinutes,
        r.taskCount,
        r.completedTasks,
        r.completedInPeriod,
        r.overdueTasks,
        r.allDayPlans,
        r.budgetConflict ? 1 : 0,
      ]),
    ]
      .map((row) => row.map(cell).join(','))
      .join('\r\n') +
    '\r\n'
  );
}
