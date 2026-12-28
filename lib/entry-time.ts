import type { Entry } from './core.ts';

export const MIN_ENTRY_MS = 60_000;

export const CLOCK_TOLERANCE_MS = 60_000;

export function clockAhead(
  entry: Pick<Entry, 'startedAt' | 'endedAt'>,
  now: number,
) {
  return (
    Date.parse(entry.endedAt ?? entry.startedAt) > now + CLOCK_TOLERANCE_MS
  );
}

/** Null follows the current civil day, including changes to the report zone. */
export function selectedDay(pinned: string | null, today: string) {
  return pinned ?? today;
}

export function floorMinute(ms: number) {
  return Math.floor(ms / MIN_ENTRY_MS) * MIN_ENTRY_MS;
}

/** Split running timers into this device's timer (at most one) and timers
 * synced from other devices, newest first. */
export function runningTimers<
  T extends Pick<
    Entry,
    'endedAt' | 'deletedAt' | 'createdOnDeviceId' | 'startedAt'
  >,
>(entries: T[], deviceId: string | undefined) {
  if (!deviceId)
    return { local: undefined as T | undefined, remote: [] as T[] };
  const running = entries.filter((e) => !e.deletedAt && !e.endedAt);
  return {
    local: running.find((e) => e.createdOnDeviceId === deviceId),
    remote: running
      .filter((e) => e.createdOnDeviceId !== deviceId)
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)),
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
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return { kind: 'invalid' };
  const endedAt = new Date(atMs).toISOString();
  return elapsedMs < MIN_ENTRY_MS
    ? { kind: 'short', elapsedMs, endedAt: elapsedMs ? endedAt : null }
    : { kind: 'stop', endedAt };
}
