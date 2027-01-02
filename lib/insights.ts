import { runInline, run } from './operation.ts';
import {
  categoryBreakdown,
  dateKey,
  localInput,
  rangeBounds,
  reportProgram,
  shiftDate,
  type Conflict,
  type Workspace,
} from './core.ts';
import { recurringInstant } from './recurrence.ts';

export type InsightReport = ReturnType<typeof import('./core.ts').report>;
export type ComparisonMode = 'aligned' | 'full';

/** Calendar-based previous period, with an explicit elapsed-time cutoff. */
export function previousPeriod(
  period: string,
  from: string,
  to: string,
  zone: string,
  now: number,
  mode: ComparisonMode = 'aligned',
) {
  if (!Number.isFinite(now)) throw new Error('无效时间');
  const current = rangeBounds(from, to, zone);
  const days =
    Math.round(
      (Date.parse(to + 'T12:00Z') - Date.parse(from + 'T12:00Z')) / 86400000,
    ) + 1;
  if (days > 366) throw new Error('一次分析最多支持 366 天');
  let previousFrom: string, previousTo: string;
  if (period === 'month') {
    previousTo = shiftDate(from.slice(0, 8) + '01', -1);
    previousFrom = previousTo.slice(0, 8) + '01';
  } else if (period === 'week') {
    previousFrom = shiftDate(from, -7);
    previousTo = shiftDate(from, -1);
  } else {
    previousFrom = shiftDate(from, -days);
    previousTo = shiftDate(from, -1);
  }
  const bounds = rangeBounds(previousFrom, previousTo, zone);
  let endAt = Math.min(bounds.end, now),
    shorter = false,
    clockAdjusted = false;
  if (mode === 'aligned' && now >= current.start && now < current.end) {
    const local = localInput(now, zone);
    const previousDate =
      period === 'month'
        ? previousFrom.slice(0, 8) + local.slice(8, 10)
        : shiftDate(dateKey(now, zone), -(period === 'week' ? 7 : days));
    if (previousDate > previousTo) {
      endAt = bounds.end;
      shorter = true;
    } else {
      const value = previousDate + local.slice(10);
      let instant = recurringInstant(value, zone);
      // Repeated hours use the first occurrence, as calendar recurrence does.
      // A missing wall-clock minute advances to the first valid minute, and the
      // UI states that it adjusted the cutoff instead of pretending equal hours.
      if (!instant) {
        clockAdjusted = true;
        for (let minutes = 1; minutes <= 1440 && !instant; minutes++) {
          const next = new Date(Date.parse(value + ':00Z') + minutes * 60000)
            .toISOString()
            .slice(0, 16);
          instant = recurringInstant(next, zone);
        }
      }
      if (!instant) throw new Error('无效时间');
      endAt = Math.min(
        bounds.end,
        Date.parse(instant) +
          (clockAdjusted ? 0 : ((now % 60000) + 60000) % 60000),
      );
      previousTo = dateKey(Math.max(bounds.start, endAt - 1), zone);
    }
  }
  endAt = Math.max(bounds.start, Math.min(endAt, now));
  return { from: previousFrom, to: previousTo, endAt, shorter, clockAdjusted };
}

export function changeInTime(current: number, previous: number) {
  return {
    deltaMs: current - previous,
    percent: previous > 0 ? ((current - previous) / previous) * 100 : null,
    state:
      previous > 0
        ? ('change' as const)
        : current > 0
          ? ('new' as const)
          : ('empty' as const),
  };
}

export function comparisonRows(
  current: InsightReport,
  previous: InsightReport,
) {
  const rows = new Map<
    string,
    {
      id: string;
      name: string;
      color: string;
      currentMs: number;
      previousMs: number;
    }
  >();
  for (const [key, r] of [
    ['currentMs', current],
    ['previousMs', previous],
  ] as const) {
    for (const c of categoryBreakdown(r)) {
      const row = rows.get(c.id) || {
        id: c.id,
        name: c.name,
        color: c.color,
        currentMs: 0,
        previousMs: 0,
      };
      row[key] = c.totalMs;
      rows.set(c.id, row);
    }
  }
  return [...rows.values()].sort(
    (a, b) =>
      b.currentMs + b.previousMs - (a.currentMs + a.previousMs) ||
      a.id.localeCompare(b.id),
  );
}

/** A date-only note remains on its chosen date when the display time zone moves. */
export function* dailyReviewProgram(
  w: Workspace,
  date: string,
  zone: string,
  now: number,
  conflicts: Conflict[] = [],
) {
  const excluded = new Set(
    conflicts.filter((c) => c.collection === 'entries').map((c) => c.entityId),
  );
  const r = yield* reportProgram(w, date, date, zone, {
    excludedIds: [...excluded],
    endAt: now,
  });
  const entries = w.entries
    .filter(
      (e) =>
        r.endAt > r.startAt &&
        !e.deletedAt &&
        Date.parse(e.startedAt) < r.endAt &&
        (e.endedAt ? Date.parse(e.endedAt) : now) > r.startAt,
    )
    .sort(
      (a, b) =>
        Date.parse(a.startedAt) - Date.parse(b.startedAt) ||
        a.id.localeCompare(b.id),
    );
  const noteConflicts = new Set(
    conflicts.filter((c) => c.collection === 'notes').map((c) => c.entityId),
  );
  const notes = (w.notes || [])
    .filter((n) => !n.deletedAt && n.date === date)
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  return {
    report: r,
    entries,
    notes,
    excluded,
    noteConflicts,
    unrecordedMs: r.unrecordedMs,
  };
}

export function dailyReview(...args: Parameters<typeof dailyReviewProgram>) {
  return runInline(dailyReviewProgram(...args));
}
export function loadDailyReview(
  ...args: Parameters<typeof dailyReviewProgram>
) {
  return run(dailyReviewProgram(...args));
}
