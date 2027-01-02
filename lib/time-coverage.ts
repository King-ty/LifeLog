import { request, runInline, type Operation } from './operation.ts';
import { AppError } from './errors.ts';
import type { Entry } from './core.ts';

export type TimeBasis = 'recorded' | 'elapsed' | 'calendar';
export type Coverage = {
  totalMs: number;
  coveredMs: number;
  overlapMs: number;
  occupiedMs: number;
};

export type CoverageCursor = {
  right: number | null;
  shared: number | null;
  total: number;
  covered: number;
  overlap: number;
  before: number;
};

// The CLI, Agent and all application targets use the same Rust sweep. Only
// sorted interval endpoints and a constant-sized cursor cross the boundary.
export function* coveragePages(
  intervals: readonly (readonly number[])[],
  runningFrom = Infinity,
  observedUntil = runningFrom,
): Operation<Coverage> {
  let cursor: CoverageCursor | null = null;
  const capacity = 8192;
  for (let start = 0; ; start += capacity) {
    const result: Coverage & { cursor: CoverageCursor } = yield* request(
      'coverage',
      {
        rows: intervals.slice(start, start + capacity),
        from: Number.isFinite(runningFrom) ? runningFrom : null,
        until: Number.isFinite(observedUntil) ? observedUntil : null,
        cursor,
      },
    );
    if (
      !result?.cursor ||
      ![
        result.totalMs,
        result.coveredMs,
        result.overlapMs,
        result.occupiedMs,
      ].every(Number.isFinite)
    )
      throw new AppError('core.command');
    cursor = result.cursor;
    if (start + capacity >= intervals.length) {
      const { totalMs, coveredMs, overlapMs, occupiedMs } = result;
      return { totalMs, coveredMs, overlapMs, occupiedMs };
    }
  }
}
export function intervalCoverage(...args: Parameters<typeof coveragePages>) {
  return runInline(coveragePages(...args));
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
