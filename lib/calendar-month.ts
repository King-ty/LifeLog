import {
  dateKey,
  shiftDate,
  type Plan,
  type Task,
  type Workspace,
} from './core.ts';
import { taskPlan } from './task-time.ts';

// Resolve ownership against saved plans, before expanding recurring occurrences.
export function dateOnlyCalendarTasks(w: Workspace) {
  const plans = new Map(w.plans.map((plan) => [plan.id, plan]));
  return w.tasks.filter(
    (t) =>
      !t.deletedAt &&
      !t.completedAt &&
      !t.plannedAt &&
      t.plannedDate &&
      !taskPlan(w, t, plans),
  );
}

/** Group a consecutive calendarDates() range without rescanning history per cell. */
export function calendarMonth(
  w: Workspace,
  dates: string[],
  zone: string,
  now: number,
  options: { actual: boolean; excluded: string[]; dateOnly: Task[] },
) {
  const cells = dates.map((day) => ({
    day,
    plans: [] as Plan[],
    tasks: [] as Task[],
    recordCount: 0,
  }));
  if (!dates.length) return cells;
  const first = dates[0];
  const last = dates.at(-1)!;
  const index = new Map(dates.map((day, i) => [day, i]));

  // This padded UTC window only rejects distant history. Project both ends
  // in the display zone to handle DST, skipped midnights and the date line.
  const lower = Date.parse(shiftDate(first, -2) + 'T00:00Z');
  const upper = Date.parse(shiftDate(last, 3) + 'T00:00Z');
  function visit(
    start: string,
    end: string,
    apply: (from: number, to: number) => void,
  ) {
    if (start > last || end < first || start > end) return;
    apply(
      start <= first ? 0 : index.get(start)!,
      end >= last ? dates.length - 1 : index.get(end)!,
    );
  }
  function timed(
    start: number,
    end: number,
    apply: (from: number, to: number) => void,
  ) {
    if (start >= upper || end <= lower) return;
    visit(dateKey(start, zone), dateKey(end - 1, zone), apply);
  }

  for (const plan of w.plans) {
    if (plan.deletedAt) continue;
    const add = (from: number, to: number) => {
      for (let i = from; i <= to; i++) cells[i].plans.push(plan);
    };
    const s = plan.schedule;
    if (s.kind === 'all-day') visit(s.startDate, shiftDate(s.endDate, -1), add);
    else timed(Date.parse(s.start), Date.parse(s.end), add);
  }
  // Points take precedence over date-only tasks when the cell is full.
  for (const task of w.tasks) {
    if (task.deletedAt || !task.plannedAt) continue;
    const at = Date.parse(task.plannedAt.at);
    if (at < lower || at >= upper) continue;
    const i = index.get(dateKey(at, zone));
    if (i !== undefined) cells[i].tasks.push(task);
  }
  for (const task of options.dateOnly) {
    const i = index.get(task.plannedDate!);
    if (i !== undefined) cells[i].tasks.push(task);
  }
  if (options.actual) {
    const excluded = new Set(options.excluded);
    // Count even a long-running timer with just two boundary updates.
    const changes = new Int32Array(dates.length + 1);
    const count = (from: number, to: number) => {
      changes[from]++;
      changes[to + 1]--;
    };
    for (const entry of w.entries) {
      if (entry.deletedAt || excluded.has(entry.id)) continue;
      timed(
        Date.parse(entry.startedAt),
        entry.endedAt ? Date.parse(entry.endedAt) : now,
        count,
      );
    }
    let active = 0;
    for (const [i, cell] of cells.entries()) {
      active += changes[i];
      cell.recordCount = active;
    }
  }
  return cells;
}
