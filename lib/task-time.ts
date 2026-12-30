import {
  dateKey,
  localInput,
  zonedInputToISO,
  type Task,
  type TaskInstant,
  type Workspace,
  type Plan,
} from './core.ts';
import { recurringInstant } from './recurrence.ts';

type TaskPlans = Pick<Workspace, 'plans'>;

export function taskPlan(w: TaskPlans, task: Task, index?: Map<string, Plan>) {
  if (!task.scheduledPlanId) return;
  const plan = index
    ? index.get(task.scheduledPlanId)
    : w.plans.find((p) => p.id === task.scheduledPlanId);
  return plan && plan.taskId === task.id && !plan.deletedAt ? plan : undefined;
}
export function taskInstant(
  w: TaskPlans,
  task: Task,
  index?: Map<string, Plan>,
): TaskInstant | null {
  const plan = taskPlan(w, task, index);
  return plan?.schedule.kind === 'timed'
    ? { at: plan.schedule.start, timeZone: plan.schedule.timeZone }
    : task.plannedAt || null;
}
export function taskDate(
  w: TaskPlans,
  task: Task,
  kind: 'planned' | 'deadline',
  zone: string,
  index?: Map<string, Plan>,
) {
  const instant =
    kind === 'planned' ? taskInstant(w, task, index) : task.deadlineAt;
  const plan = kind === 'planned' ? taskPlan(w, task, index) : undefined;
  return instant
    ? dateKey(instant.at, zone)
    : plan?.schedule.kind === 'all-day'
      ? plan.schedule.startDate
      : kind === 'planned'
        ? task.plannedDate
        : task.deadlineDate;
}
export function taskOverdue(task: Task, now: number, zone: string) {
  return (
    !task.completedAt &&
    !task.deletedAt &&
    (task.deadlineAt
      ? Date.parse(task.deadlineAt.at) < now
      : !!task.deadlineDate && task.deadlineDate < dateKey(now, zone))
  );
}
export function taskTimeInput(
  day: string,
  time: string,
  timeZone: string,
  previous?: TaskInstant | null,
): TaskInstant | null {
  if (!time) return null;
  if (!day) throw new Error('待办时刻需要有效的日期、时间和时区');
  const input = day + 'T' + time;
  // Preserve the second occurrence of an ambiguous DST hour when unchanged.
  if (previous && localInput(previous.at, timeZone) === input) return previous;
  return { at: zonedInputToISO(input, timeZone), timeZone };
}
export function moveTaskInstant(
  instant: TaskInstant,
  day: string,
): TaskInstant | null {
  const at = recurringInstant(
    day + 'T' + localInput(instant.at, instant.timeZone).slice(11),
    instant.timeZone,
  );
  return at ? { at, timeZone: instant.timeZone } : null;
}
export function taskReminderTime(task: Task) {
  const r = task.reminder;
  if (!r || task.completedAt || task.deletedAt) return null;
  if (r.basis === 'custom')
    return { due: Date.parse(r.at), startsAt: Date.parse(r.at) };
  const instant = r.basis === 'planned' ? task.plannedAt : task.deadlineAt;
  if (!instant) return null;
  const startsAt = Date.parse(instant.at);
  return { due: startsAt - r.minutesBefore * 60000, startsAt };
}
