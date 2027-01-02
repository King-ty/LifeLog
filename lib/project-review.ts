import { request } from './operation.ts';
import { AppError } from './errors.ts';
import { dateKey, type Workspace, type Plan } from './core.ts';
import type { ProjectReportRow } from './projects.ts';

type Item =
  | {
      budget: {
        locked: boolean;
        conflict: boolean;
        total: number | null;
        default: number | null;
        weekly: number | null;
      };
    }
  | { timed: [number, number] }
  | { allDay: [string, string] }
  | {
      task: {
        estimate: number;
        completed: number | null;
        deadline: number | null;
        date?: string | null;
      };
    };

type Window = {
  start: number;
  end: number;
  from: string;
  to: string;
  weekly: boolean;
};
export type ReviewPage = {
  period: Window & { cutoff: number; today: string };
  items: [number, Item][];
};
const fields = [
  'plannedMs',
  'allDayPlans',
  'taskCount',
  'taskEstimateMs',
  'completedTasks',
  'completedInPeriod',
  'overdueTasks',
] as const;
export type Progress = Pick<ProjectReportRow, (typeof fields)[number]> & {
  budget?: Pick<
    ProjectReportRow,
    'totalBudgetMinutes' | 'weeklyBudgetMinutes' | 'budgetConflict'
  >;
};

export function* reviewProjects(
  w: Workspace,
  rows: ProjectReportRow[],
  positions: Map<string, number>,
  locked: Set<string>,
  plans: Iterable<Plan>,
  window: Window,
  now: number,
  zone: string,
) {
  const cutoff = Math.min(now, window.end - 1);
  const period = { ...window, cutoff, today: dateKey(cutoff, zone) };
  const items: ReviewPage['items'] = [];
  function* flush() {
    if (!items.length) return;
    const result = yield* request('projectReview', { period, items });
    for (const [i, progress] of Object.entries(result)) {
      const row = rows[Number(i)];
      if (!row || fields.some((key) => !Number.isFinite(progress[key])))
        throw new AppError('core.command');
      if (progress.budget) {
        const { totalBudgetMinutes, weeklyBudgetMinutes, budgetConflict } =
          progress.budget;
        if (typeof budgetConflict !== 'boolean')
          throw new AppError('core.command');
        Object.assign(row, {
          totalBudgetMinutes,
          weeklyBudgetMinutes,
          budgetConflict,
        });
      }
      for (const key of fields) row[key] += progress[key];
    }
    items.length = 0;
  }
  const position = (id?: string | null) =>
    positions.get(id || '') ?? rows.length - 1;
  const budgets = new Map(
    (w.projectBudgets || [])
      .filter((b) => b.weekStart === window.from)
      .map((b) => [b.projectId, b]),
  );
  for (const { project } of rows) {
    if (!project) continue;
    const b = budgets.get(project.id);
    items.push([
      position(project.id),
      {
        budget: {
          locked: locked.has('projects:' + project.id),
          conflict: !!b && locked.has('projectBudgets:' + b.id),
          total: project.totalBudgetMinutes,
          default: project.defaultWeeklyBudgetMinutes,
          weekly: b && !b.deletedAt ? b.minutes : null,
        },
      },
    ]);
    if (items.length === 1024) yield* flush();
  }
  for (const plan of plans) {
    if (
      plan.deletedAt ||
      plan.outcome?.status === 'skipped' ||
      locked.has('plans:' + plan.id) ||
      (plan.occurrence && locked.has('planSeries:' + plan.occurrence.seriesId))
    )
      continue;
    const s = plan.schedule;
    items.push([
      position(plan.projectId),
      s.kind === 'timed'
        ? { timed: [Date.parse(s.start), Date.parse(s.end)] }
        : { allDay: [s.startDate, s.endDate] },
    ]);
    if (items.length === 1024) yield* flush();
  }
  for (const task of w.tasks) {
    if (task.deletedAt || locked.has('tasks:' + task.id)) continue;
    items.push([
      position(task.projectId),
      {
        task: {
          estimate: task.estimateMinutes || 0,
          completed: task.completedAt ? Date.parse(task.completedAt) : null,
          deadline: task.deadlineAt ? Date.parse(task.deadlineAt.at) : null,
          date: task.deadlineDate,
        },
      },
    ]);
    if (items.length === 1024) yield* flush();
  }
  yield* flush();
}
