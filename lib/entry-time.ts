import { isFuture, minuteUnit, spanCode } from './time-policy.ts';
import type { Entry } from './core.ts';

export function clockAhead(
  entry: Pick<Entry, 'startedAt' | 'endedAt'>,
  now: number,
) {
  const end = Date.parse(entry.endedAt ?? entry.startedAt);
  return isFuture(end, now);
}

/** Null follows the current civil day, including changes to the report zone. */
export function selectedDay(pinned: string | null, today: string) {
  return pinned ?? today;
}

export function floorMinute(ms: number) {
  const minute = minuteUnit();
  return Math.floor(ms / minute) * minute;
}

/** All active entries, stable newest-first order across devices. */
export function runningTimers<
  T extends Pick<
    Entry,
    'id' | 'endedAt' | 'deletedAt' | 'createdOnDeviceId' | 'startedAt'
  >,
>(entries: readonly T[], deviceId?: string) {
  const all = entries
    .filter((e) => !e.deletedAt && !e.endedAt)
    .sort(
      (a, b) =>
        Date.parse(b.startedAt) - Date.parse(a.startedAt) ||
        a.id.localeCompare(b.id),
    );
  return {
    all,
    local: all.filter((e) => e.createdOnDeviceId === deviceId),
    remote: all.filter((e) => e.createdOnDeviceId !== deviceId),
  };
}

export type ShortChoice = 'keep' | 'discard';
export type TimerStopPlan =
  | { kind: 'stop'; endedAt: string }
  | { kind: 'short'; endedAt: string | null; elapsedMs: number }
  | { kind: 'invalid' };

/** Decide at the click, never at confirmation time. Zero duration can only
 * continue or be discarded. A reversed interval must be edited explicitly. */
export function planTimerStop(
  entry: Pick<Entry, 'startedAt'>,
  atMs: number,
): TimerStopPlan {
  const elapsedMs = atMs - Date.parse(entry.startedAt);
  const span = spanCode(elapsedMs);
  if (span < 0) return { kind: 'invalid' };
  const endedAt = new Date(atMs).toISOString();
  return span < 2
    ? { kind: 'short', elapsedMs, endedAt: elapsedMs ? endedAt : null }
    : { kind: 'stop', endedAt };
}
