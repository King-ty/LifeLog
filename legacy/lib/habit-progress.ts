/// <reference lib="es2023.array" />
import { rangeBounds } from './clock.ts';
import {
  dateKey,
  shiftDate,
  validDate,
  type Workspace,
  type Conflict,
  type Entry,
} from '../../lib/core.ts';
import { goalResult, timeGoalLookup } from './time-goals.ts';
import type { Habit, HabitLog } from '../../lib/habit-types.ts';
export const habitWeek = (date: string) =>
  shiftDate(date, -((new Date(date + 'T12:00Z').getUTCDay() + 6) % 7));
export const habitGoal = (h: Habit, date: string) =>
  h.goals.findLast((g) => g.effectiveFrom <= date);
export const habitPaused = (h: Habit, date: string) =>
  h.pauses.some((p) => p.from <= date && (!p.to || p.to >= date));
export function habitDue(h: Habit, date: string) {
  const g = habitGoal(h, date);
  return (
    !!g &&
    !habitPaused(h, date) &&
    g.weekdays.includes(new Date(date + 'T12:00Z').getUTCDay() || 7)
  );
}
type DayValue = {
  manual: number;
  recorded: number;
  logs: HabitLog[];
  entries: Entry[];
  skipped: boolean;
};
export type HabitIndex = {
  days: Map<string, Map<string, DayValue>>;
  blocked: Set<string>;
};
/** One indexed pass for all visible habits. No per-card rescanning of the archive. */
export function habitIndex(
  w: Workspace,
  from: string,
  to: string,
  conflicts: Conflict[] = [],
  liveUntil?: number,
): HabitIndex {
  if (
    !validDate(from) ||
    !validDate(to) ||
    from > to ||
    Date.parse(to) - Date.parse(from) > 380 * 86400000
  )
    throw new Error('习惯统计范围须在一年以内');
  const days: HabitIndex['days'] = new Map(),
    blocked = new Set<string>();
  const lookup = timeGoalLookup(w);
  const locked = new Set(conflicts.map((c) => `${c.collection}:${c.entityId}`));
  for (const c of conflicts) {
    if (c.collection === 'habits') blocked.add(c.entityId);
    if (c.collection === 'habitLogs' || c.collection === 'entries')
      for (const v of [c.local, c.remote, c.base]) {
        const id = (v as { habitId?: string } | null)?.habitId;
        if (id) blocked.add(id);
        if (c.collection === 'entries' && v)
          for (const candidate of lookup.candidates(v as Entry))
            blocked.add(candidate);
      }
  }
  const get = (id: string, date: string) => {
    let map = days.get(id);
    if (!map) {
      map = new Map();
      days.set(id, map);
    }
    let day = map.get(date);
    if (!day) {
      day = { manual: 0, recorded: 0, logs: [], entries: [], skipped: false };
      map.set(date, day);
    }
    return day;
  };
  for (const log of w.habitLogs || []) {
    if (
      log.deletedAt ||
      log.date < from ||
      log.date > to ||
      locked.has('habitLogs:' + log.id)
    )
      continue;
    const day = get(log.habitId, log.date);
    day.logs.push(log);
    if (log.status === 'skipped') day.skipped = true;
    else day.manual += log.amount;
  }
  const bounds = new Map<string, { start: number; end: number }>();
  for (const e of w.entries) {
    if (
      e.deletedAt ||
      (!e.endedAt && liveUntil === undefined) ||
      locked.has('entries:' + e.id)
    )
      continue;
    const candidates = lookup.candidates(e);
    if (!candidates.length) continue;
    const start = Date.parse(e.startedAt),
      end = e.endedAt ? Date.parse(e.endedAt) : liveUntil!;
    if (end <= start) continue;
    const first = dateKey(start, e.startTimeZone),
      last = dateKey(end - 1, e.startTimeZone);
    if (last < from || first > to) continue;
    for (
      let date = first < from ? from : first;
      date <= last && date <= to;
      date = shiftDate(date, 1)
    ) {
      const key = `${e.startTimeZone}:${date}`;
      let b = bounds.get(key);
      if (!b) {
        b = rangeBounds(date, date, e.startTimeZone);
        bounds.set(key, b);
      }
      const amount =
        Math.max(0, Math.min(end, b.end) - Math.max(start, b.start)) / 60000;
      if (amount <= 0) continue;
      for (const id of candidates) {
        const h = lookup.habits.get(id);
        if (!h || !lookup.matches(e, h, habitGoal(h, date))) continue;
        const day = get(id, date);
        day.recorded += amount;
        day.entries.push(e);
      }
    }
  }
  return { days, blocked };
}
export function habitDay(h: Habit, date: string, index: HabitIndex) {
  const raw = index.days.get(h.id)?.get(date) || {
    manual: 0,
    recorded: 0,
    logs: [],
    entries: [],
    skipped: false,
  };
  const goal = habitGoal(h, date),
    due = habitDue(h, date),
    amount = raw.manual + raw.recorded;
  const complete =
    !!goal && !raw.skipped && goalResult(goal, amount) === 'within';
  return {
    ...raw,
    date,
    amount,
    goal,
    due,
    complete,
    paused: habitPaused(h, date),
    state: (raw.skipped
      ? 'skipped'
      : !due
        ? 'rest'
        : complete
          ? 'complete'
          : amount > 0
            ? 'partial'
            : 'empty') as 'skipped' | 'rest' | 'complete' | 'partial' | 'empty',
  };
}
export function habitPeriod(h: Habit, date: string, index: HabitIndex) {
  const goal = habitGoal(h, date);
  if (!goal)
    return {
      from: date,
      to: date,
      value: 0,
      target: 1,
      complete: false,
      days: 0,
      eligible: 0,
    };
  const from = goal.period === 'week' ? habitWeek(date) : date,
    to = goal.period === 'week' ? shiftDate(from, 6) : date;
  let amount = 0,
    days = 0,
    eligible = 0;
  for (let d = from; d <= to; d = shiftDate(d, 1)) {
    const row = habitDay(h, d, index);
    if (!row.goal || row.goal.effectiveFrom !== goal.effectiveFrom) continue;
    amount += row.amount;
    if (row.due) {
      eligible++;
      if (row.complete) days++;
    }
  }
  const target = goal.daysPerWeek ?? goal.target,
    value = goal.daysPerWeek !== null ? days : amount;
  if (goal.period === 'day')
    return {
      from,
      to,
      value,
      target,
      complete: eligible > 0 && habitDay(h, date, index).complete,
      days,
      eligible,
    };
  return {
    from,
    to,
    value,
    target,
    complete:
      eligible > 0 &&
      (goal.daysPerWeek !== null
        ? value >= target
        : goalResult(goal, value) === 'within'),
    days,
    eligible,
  };
}
export function habitStatistics(
  h: Habit,
  from: string,
  to: string,
  index: HabitIndex,
  today: string,
) {
  const rows = [],
    periods = new Map<string, ReturnType<typeof habitPeriod>>();
  let total = 0,
    completedDays = 0,
    skippedDays = 0,
    unrecordedDays = 0;
  for (
    let date = from;
    date <= to && date <= today;
    date = shiftDate(date, 1)
  ) {
    const day = habitDay(h, date, index);
    rows.push(day);
    total += day.amount;
    if (day.due) {
      if (day.complete) completedDays++;
      if (day.skipped) skippedDays++;
      if (!day.skipped && day.amount === 0 && date < today) unrecordedDays++;
    }
    const p = habitPeriod(h, date, index);
    if (p.eligible && p.from >= from && p.to <= to && p.to < today)
      periods.set(p.from, p);
  }
  let streak = 0,
    longest = 0;
  for (const p of periods.values()) {
    streak = p.complete ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }
  const values = [...periods.values()],
    completed = values.filter((p) => p.complete).length;
  return {
    rows,
    total,
    completedDays,
    skippedDays,
    unrecordedDays,
    periods: values.length,
    completed,
    rate: values.length ? completed / values.length : null,
    streak,
    longest,
  };
}
export function habitsCsv(
  w: Workspace,
  from: string,
  to: string,
  conflicts: Conflict[] = [],
) {
  const index = habitIndex(w, from, to, conflicts);
  const rows: (string | number)[][] = [
    [
      'habit_id',
      'habit',
      'date',
      'unit',
      'manual',
      'recorded_minutes',
      'total',
      'target',
      'period',
      'days_per_week',
      'status',
      'notes',
      'bound',
      'upper',
      'source',
      'source_id',
    ],
  ];
  for (const h of w.habits || []) {
    if (h.deletedAt || index.blocked.has(h.id)) continue;
    for (let date = from; date <= to; date = shiftDate(date, 1)) {
      const d = habitDay(h, date, index);
      if (!d.goal) continue;
      rows.push([
        h.id,
        h.name,
        date,
        h.unit,
        d.manual,
        d.recorded,
        d.amount,
        d.goal.target,
        d.goal.period,
        d.goal.daysPerWeek ?? '',
        d.state,
        d.logs
          .map((l) => l.note)
          .filter(Boolean)
          .join('\n'),
        d.goal.bound || 'min',
        d.goal.upper ?? '',
        d.goal.match?.by || 'direct',
        d.goal.match?.id || '',
      ]);
    }
  }
  const cell = (v: string | number) => {
    const s = String(v);
    return (
      '"' +
      (/^[\s]*[=+@-]|^[\t\r]/.test(s) ? "'" : '') +
      s.replaceAll('"', '""') +
      '"'
    );
  };
  return (
    '\ufeff' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
  );
}

/** Only merge the active intervals. Reports, exports and corrections keep
 * their shared immutable finished-only index. */
export function withRunningTime(
  index: HabitIndex,
  active: Workspace,
  from: string,
  to: string,
  conflicts: Conflict[],
  now: number,
): HabitIndex {
  if (!active.entries.length) return index;
  const live = habitIndex(
    { ...active, habitLogs: [] },
    from,
    to,
    conflicts,
    now,
  );
  const days = new Map(index.days);
  for (const [id, values] of live.days) {
    const merged = new Map(days.get(id));
    for (const [date, row] of values) {
      const prior = merged.get(date);
      merged.set(
        date,
        prior
          ? {
              ...prior,
              recorded: prior.recorded + row.recorded,
              entries: [...prior.entries, ...row.entries],
            }
          : row,
      );
    }
    days.set(id, merged);
  }
  return { days, blocked: index.blocked };
}
