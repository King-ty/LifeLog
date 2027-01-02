import type { RecurrenceRule } from './core.ts';
import type { TaskView } from './tasks.ts';
import { AppError } from './errors.ts';
import { actionRule } from './action-engine.ts';

export type AgendaPolicy = {
  recurrence: Record<RecurrenceRule['frequency'], boolean[]>;
  tasks: Record<TaskView, boolean[]>;
};
let active: AgendaPolicy | undefined;

export function checkedAgenda(value: AgendaPolicy | undefined): AgendaPolicy {
  function check(rows: boolean[] | undefined, size: number) {
    if (
      !Array.isArray(rows) ||
      rows.length !== size ||
      !rows.every((v) => typeof v === 'boolean')
    )
      throw new AppError('core.command');
    Object.freeze(rows);
  }
  if (!value) throw new AppError('core.command');
  for (const key of ['daily', 'weekdays', 'weekly', 'monthly'] as const)
    check(value.recurrence?.[key], 28);
  for (const key of [
    'today',
    'inbox',
    'upcoming',
    'all',
    'completed',
    'deleted',
  ] as const)
    check(value.tasks?.[key], 64);
  Object.freeze(value.recurrence);
  Object.freeze(value.tasks);
  return Object.freeze(value);
}

export function installAgenda(value: AgendaPolicy) {
  active = value;
}

// Native background widgets have a synchronous binding and no application
// mount. Both entry points read the same Rust-generated tables.
export function prepareWidgetAgenda() {
  if (!active) installAgenda(checkedAgenda(actionRule('agendaPolicy', {})));
}

function rules() {
  if (!active) throw new AppError('core.command');
  return active;
}

export const weekday = (date: string) =>
  new Date(date + 'T12:00Z').getUTCDay() || 7;
export function recurs(
  frequency: RecurrenceRule['frequency'],
  first: string,
  date: string,
) {
  const day = weekday(date);
  const key =
    (day - 1) * 4 +
    Number(weekday(first) === day) * 2 +
    Number(first.slice(8) === date.slice(8));
  return rules().recurrence[frequency][key];
}

// Order matches agenda::decisions. The host only classifies calendar facts.
export function taskInView(
  view: TaskView,
  deleted: boolean,
  complete: boolean,
  planned: string | null | undefined,
  deadline: string | null | undefined,
  today: string,
) {
  const order = (date: string | null | undefined) =>
    !date ? 0 : date < today ? 1 : date === today ? 2 : 3;
  const key =
    Number(deleted) * 32 +
    Number(complete) * 16 +
    order(planned) * 4 +
    order(deadline);
  return rules().tasks[view][key];
}
