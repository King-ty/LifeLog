import { runInline, type Operation } from '../../lib/operation.ts';
import {
  dateKey,
  rangeBounds,
  shiftDate,
  type Conflict,
  type Workspace,
} from '../../lib/core.ts';
import {
  habitDay,
  progressProgram,
  habitIndex,
  habitPeriod,
  habitWeek,
} from '../../lib/habit-progress.ts';
import type { ReminderItem } from '../../lib/reminders.ts';

type Point = { at: number; rate: number; manual: number };
// Find the instant the raw accumulated milliseconds first reach a threshold.
// Concurrent intervals advance at their combined rate. Stopping one causes the
// next scheduling pass to replace the projected time under the same key.
function crossing(points: Point[], threshold: number) {
  let previous = 0,
    amount = 0,
    rate = 0;
  for (const p of points) {
    const progress = rate * (p.at - previous);
    if (rate > 0 && amount + progress >= threshold)
      return previous + Math.ceil((threshold - amount) / rate);
    amount += progress + p.manual;
    if (amount >= threshold) return p.at;
    rate += p.rate;
    previous = p.at;
  }
  return undefined;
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
    points.sort((a, b) => a.at - b.at);
    function notify(kind: 'goal' | 'limit', minutes: number) {
      const due = crossing(
        points,
        Math.round(minutes * 60000) + (kind === 'limit' ? 1 : 0),
      );
      if (due === undefined || due >= bounds(today, zone).end) return;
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
    if (goal.bound !== 'max') notify('goal', goal.target);
    if (goal.bound === 'max') notify('limit', goal.target);
    if (goal.bound === 'range') notify('limit', goal.upper!);
  }
  return result;
}

export const goalReminders = (
  ...args: Parameters<typeof goalRemindersProgram>
) => runInline(goalRemindersProgram(...args));
