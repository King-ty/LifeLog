import { AppError } from './errors.ts';
import { request, runInline, type Operation } from './operation.ts';
import {
  dateKey,
  rangeBounds,
  shiftDate,
  type Conflict,
  type Workspace,
} from './core.ts';
import {
  habitDay,
  progressProgram,
  habitIndex,
  habitPeriod,
  habitWeek,
} from './habit-progress.ts';
import type { ReminderItem } from './reminders.ts';

type Point = { at: number; rate: number; manual: number };
export type AlertCursor = {
  at: number;
  amount: number;
  rate: number;
  goal: number | null;
  limit: number | null;
};
export type AlertPage = {
  points: [number, number, number][];
  cursor: AlertCursor | null;
  bound: 'min' | 'max' | 'range';
  target: number;
  upper?: number;
};

function* scan(
  points: Point[],
  goal: import('./habit-types.ts').HabitGoal,
): Operation<AlertCursor | null> {
  let cursor: AlertCursor | null = null;
  const rows = 4096;
  points.sort((a, b) => a.at - b.at);
  for (let i = 0; i < points.length; i += rows) {
    const page = points.slice(i, i + rows);
    const value: AlertCursor = yield* request('goalAlerts', {
      cursor,
      bound: goal.bound ?? 'min',
      target: goal.target,
      upper: goal.upper,
      points: page.map((p) => [p.at, p.rate, p.manual]),
    });
    if (
      !value ||
      value.at !== page.at(-1)!.at ||
      !Number.isFinite(value.amount) ||
      value.amount < 0 ||
      !Number.isSafeInteger(value.rate) ||
      value.rate < 0 ||
      ![value.goal, value.limit].every(
        (t) => t === null || Number.isSafeInteger(t),
      )
    )
      throw new AppError('core.command');
    cursor = value;
  }
  return cursor;
}
export function* goalRemindersProgram(
  w: Workspace,
  now: number,
  zone: string,
  conflicts: Conflict[] = [],
): Operation<ReminderItem[]> {
  const targets = (w.habits || []).filter(
    (h) =>
      h.kind === 'duration' &&
      h.progressReminder &&
      !h.deletedAt &&
      !h.archivedAt,
  );
  if (!targets.length) return [];
  const today = dateKey(now, zone);
  const index = yield* progressProgram(
    habitIndex(w, habitWeek(today), today, conflicts, now + 1),
    targets,
    today,
    today,
  );
  const result: ReminderItem[] = [];
  const calendar = new Map<string, ReturnType<typeof rangeBounds>>();
  function bounds(date: string, tz: string) {
    const key = date + '/' + tz;
    let bounds = calendar.get(key);
    if (!bounds) {
      bounds = rangeBounds(date, date, tz);
      calendar.set(key, bounds);
    }
    return bounds;
  }
  for (const h of targets) {
    const day = habitDay(h, today, index);
    const goal = day.goal;
    if (!goal || index.blocked.has(h.id) || day.skipped || !day.due) continue;
    const period = habitPeriod(h, today, index);
    const start = goal.daysPerWeek ? today : period.from;
    const points: Point[] = [];
    for (let date = start; date <= today; date = shiftDate(date, 1)) {
      const d = habitDay(h, date, index);
      if (d.goal?.effectiveFrom !== goal.effectiveFrom) continue;
      for (const log of d.logs)
        if (log.status === 'progress') {
          const b = bounds(date, zone);
          points.push({
            at: Math.max(
              b.start,
              Math.min(b.end - 1, Date.parse(log.createdAt)),
            ),
            rate: 0,
            manual: log.amount * 60000,
          });
        }
      for (const entry of d.entries) {
        const b = bounds(date, entry.startTimeZone);
        const left = Math.max(b.start, Date.parse(entry.startedAt));
        const right = Math.min(
          b.end,
          entry.endedAt ? Date.parse(entry.endedAt) : bounds(today, zone).end,
        );
        if (right <= left) continue;
        points.push(
          { at: left, rate: 1, manual: 0 },
          { at: right, rate: -1, manual: 0 },
        );
      }
    }
    const times = yield* scan(points, goal);
    if (!times) continue;
    for (const kind of ['goal', 'limit'] as const) {
      const due = times[kind];
      if (due === null || due >= bounds(today, zone).end) continue;
      result.push({
        basis: kind,
        habitId: h.id,
        key: [kind, h.id, start].join(':'),
        planId: '',
        title: h.name,
        due,
        startsAt: due,
      });
    }
  }
  return result;
}

export const goalReminders = (
  ...args: Parameters<typeof goalRemindersProgram>
) => runInline(goalRemindersProgram(...args));
