import { coverageEngine } from './coverage-engine.ts';
import type { Entry } from './core.ts';

export type TimeBasis = 'recorded' | 'elapsed' | 'calendar';
export type Coverage = {
  totalMs: number;
  coveredMs: number;
  overlapMs: number;
  occupiedMs: number;
};

/** One sweep over sorted, clipped, half-open intervals. A triple overlap only
 * contributes once to simultaneous time. A running timer covers the tail
 * through the observation instant, but never adds to formal totals. */
export function intervalCoverage(
  intervals: readonly (readonly number[])[],
  runningFrom = Infinity,
  observedUntil = runningFrom,
): Coverage {
  const engine = coverageEngine();
  if (engine) return engine(intervals, runningFrom, observedUntil);
  let totalMs = 0,
    coveredMs = 0,
    overlapMs = 0,
    beforeRunning = 0;
  let right = -Infinity,
    sharedRight = -Infinity;
  for (const [start, end] of intervals) {
    if (end <= start) continue;
    totalMs += end - start;
    const newStart = Math.max(start, right);
    coveredMs += Math.max(0, end - newStart);
    beforeRunning += Math.max(0, Math.min(end, runningFrom) - newStart);
    if (start < right) {
      const sharedEnd = Math.min(right, end);
      overlapMs += Math.max(0, sharedEnd - Math.max(start, sharedRight));
      sharedRight = Math.max(sharedRight, sharedEnd);
    }
    right = Math.max(right, end);
  }
  return {
    totalMs,
    coveredMs,
    overlapMs,
    occupiedMs:
      beforeRunning +
      (Number.isFinite(runningFrom)
        ? Math.max(0, observedUntil - runningFrom)
        : 0),
  };
}

type Period = { totalMs: number; elapsedMs: number; calendarMs: number };
export function denominator(period: Period, basis: TimeBasis) {
  return basis === 'recorded'
    ? period.totalMs
    : basis === 'elapsed'
      ? period.elapsedMs
      : period.calendarMs;
}
export function share(ms: number, period: Period, basis: TimeBasis) {
  const base = denominator(period, basis);
  return base > 0 ? ms / base : 0;
}

/** The same ID remains editable from either end of a day boundary. */
export function dayPortion(
  entry: Pick<Entry, 'startedAt' | 'endedAt'>,
  bounds: { start: number; end: number },
  now: number,
) {
  const from = Date.parse(entry.startedAt),
    to = entry.endedAt ? Date.parse(entry.endedAt) : now;
  const start = Math.max(from, bounds.start),
    end = Math.min(to, bounds.end);
  const dayMs = Math.max(0, end - start),
    totalMs = Math.max(0, to - from);
  return { start, end, dayMs, totalMs, crosses: dayMs < totalMs };
}
