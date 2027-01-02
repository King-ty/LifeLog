import { weekday } from './agenda-dates.ts';
import {
  dateKey,
  rangeBounds,
  shiftDate,
  validDate,
  type Workspace,
  type Conflict,
  type Entry,
} from './core.ts';
import { run, runInline, request, type Operation } from './operation.ts';
import { AppError } from './errors.ts';
import { timeGoalLookup } from './time-goals.ts';
import type { Habit, HabitLog, HabitGoal } from './habit-types.ts';
export const habitWeek = (date: string) => shiftDate(date, 1 - weekday(date));
export const habitGoal = (h: Habit, date: string) =>
  h.goals.findLast((g) => g.effectiveFrom <= date);
export const habitPaused = (h: Habit, date: string) =>
  h.pauses.some((p) => p.from <= date && (!p.to || p.to >= date));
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
  prepared?: Map<Habit, ProgressView>;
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

export type ProgressRange = { from: string; to: string; today: string };
type ProgressInput = Pick<DayValue, 'manual' | 'recorded' | 'skipped'> & {
  paused: boolean;
  goal?: Omit<HabitGoal, 'match'>;
};
export type ProgressSeries = {
  monday: string;
  days: ProgressInput[];
  range?: ProgressRange;
};
type Outcome = {
  day: {
    amount: number;
    due: boolean;
    complete: boolean;
    state: 'skipped' | 'rest' | 'complete' | 'partial' | 'empty';
  };
  period: {
    from: string;
    to: string;
    value: number;
    target: number;
    complete: boolean;
    days: number;
    eligible: number;
  };
  level: 'below' | 'within' | 'over';
};
export type ProgressReview = {
  rows: Outcome[];
  stats: {
    total: number;
    completedDays: number;
    skippedDays: number;
    unrecordedDays: number;
    periods: number;
    completed: number;
    rate: number | null;
    streak: number;
    longest: number;
  } | null;
};
type ProgressView = {
  days: Map<string, Outcome>;
  stats: ProgressReview['stats'];
  range?: ProgressRange;
};

export function rawDay(h: Habit, date: string, index: HabitIndex): DayValue {
  return (
    index.days.get(h.id)?.get(date) ?? {
      manual: 0,
      recorded: 0,
      logs: [],
      entries: [],
      skipped: false,
    }
  );
}

function observation(h: Habit, date: string, index: HabitIndex): ProgressInput {
  const { manual, recorded, skipped } = rawDay(h, date, index);
  const goal = habitGoal(h, date);
  const row: ProgressInput = {
    manual,
    recorded,
    skipped,
    paused: habitPaused(h, date),
  };
  if (goal) {
    const {
      effectiveFrom,
      period,
      weekdays,
      daysPerWeek,
      target,
      bound,
      upper,
    } = goal;
    row.goal = {
      effectiveFrom,
      period,
      weekdays,
      daysPerWeek,
      target,
      bound,
      upper,
    };
  }
  return row;
}

// One bridge round trip per bounded page, never per calendar cell. The index
// retains raw sources, so even multi-megabyte notes do not grow these frames.
export function* progressProgram(
  index: HabitIndex,
  habits: Habit[],
  from: string,
  to: string,
  summary?: { habit: Habit; range: ProgressRange },
): Operation<HabitIndex> {
  const prepared = new Map<Habit, ProgressView>();
  if (!habits.length) return { ...index, prepared };
  const monday = habitWeek(from);
  const last = shiftDate(habitWeek(to), 6);
  const dates: string[] = [];
  for (let d = monday; d <= last; d = shiftDate(d, 1)) {
    if (dates.length >= 399) throw new AppError('core.command');
    dates.push(d);
  }
  if (!dates.length) throw new AppError('core.command');
  const size = Math.floor(1024 / dates.length);
  for (let offset = 0; offset < habits.length; offset += size) {
    const page = habits.slice(offset, offset + size);
    const series = page.map((h) => ({
      monday,
      days: dates.map((d) => observation(h, d, index)),
      range: summary?.habit === h ? summary.range : undefined,
    }));
    const reviews = yield* request('habitProgress', { series });
    if (!Array.isArray(reviews) || reviews.length !== page.length)
      throw new AppError('core.command');
    for (const [i, h] of page.entries()) {
      const { rows, stats } = reviews[i];
      if (rows?.length !== dates.length || (series[i].range && !stats))
        throw new AppError('core.command');
      prepared.set(h, {
        days: new Map(dates.map((d, j) => [d, rows[j]])),
        stats,
        range: series[i].range,
      });
    }
  }
  return { ...index, prepared };
}
function outcome(h: Habit, date: string, index: HabitIndex) {
  const view =
    index.prepared ??
    runInline(progressProgram(index, [h], date, date)).prepared;
  const result = view?.get(h)?.days.get(date);
  if (!result) throw new AppError('core.command');
  return result;
}

export function habitDay(h: Habit, date: string, index: HabitIndex) {
  return {
    ...rawDay(h, date, index),
    date,
    goal: habitGoal(h, date),
    paused: habitPaused(h, date),
    ...outcome(h, date, index).day,
  };
}
export const habitPeriod = (h: Habit, date: string, index: HabitIndex) =>
  outcome(h, date, index).period;
export const periodLevel = (h: Habit, date: string, index: HabitIndex) =>
  outcome(h, date, index).level;

export function habitStatistics(
  h: Habit,
  from: string,
  to: string,
  index: HabitIndex,
  today: string,
) {
  const snapshot = index.prepared
    ? index
    : runInline(
        progressProgram(index, [h], from, to, {
          habit: h,
          range: { from, to, today },
        }),
      );
  const view = snapshot.prepared?.get(h);
  if (
    !view?.stats ||
    view.range?.from !== from ||
    view.range.to !== to ||
    view.range.today !== today
  )
    throw new AppError('core.command');
  const rows = [];
  for (let date = from; date <= to && date <= today; date = shiftDate(date, 1))
    rows.push(habitDay(h, date, snapshot));
  return { rows, ...view.stats };
}

export function* habitsCsvProgram(
  w: Workspace,
  from: string,
  to: string,
  conflicts: Conflict[] = [],
): Operation<string> {
  const index = yield* progressProgram(
    habitIndex(w, from, to, conflicts),
    (w.habits || []).filter((h) => !h.deletedAt),
    from,
    to,
  );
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

export const habitsCsv = (...args: Parameters<typeof habitsCsvProgram>) =>
  runInline(habitsCsvProgram(...args));
export const loadHabitsCsv = (...args: Parameters<typeof habitsCsvProgram>) =>
  run(habitsCsvProgram(...args));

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
