import type { Entry } from './core.ts';

export const MIN_ENTRY_MS = 60_000;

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

/** Whole-minute start for a new timer. When an entry already ends later in the
 * same whole minute (for example a short timer rounded up to one minute), start
 * at that end so consecutive timers stay back-to-back instead of overlapping. */
export function alignTimerStart(
  entries: Pick<Entry, 'id' | 'endedAt' | 'deletedAt'>[],
  atMs: number,
  excludeId?: string,
) {
  const base = floorMinute(atMs);
  let start = base;
  for (const entry of entries) {
    if (entry.deletedAt || !entry.endedAt || entry.id === excludeId) continue;
    const end = Date.parse(entry.endedAt);
    if (end > start && end <= base + MIN_ENTRY_MS && end % MIN_ENTRY_MS === 0)
      start = end;
  }
  return new Date(start).toISOString();
}

/** Timers are stored on a whole minute, but the live clock for a timer started
 * on this device counts from the actual click so a fresh timer begins at
 * 00:00:00 instead of showing seconds elapsed before the click. */
export function timerDisplayStart(
  entry: Pick<Entry, 'id' | 'startedAt'>,
  localStart?: { id: string; atMs: number } | null,
): string {
  if (!localStart || localStart.id !== entry.id) return entry.startedAt;
  const stored = Date.parse(entry.startedAt);
  return Number.isFinite(stored) &&
    Number.isFinite(localStart.atMs) &&
    localStart.atMs > stored
    ? new Date(localStart.atMs).toISOString()
    : entry.startedAt;
}

export type TimerStopPlan =
  | { kind: 'stop'; endedAt: string }
  | { kind: 'short'; roundUpAt: string | null; elapsedMs: number }
  | { kind: 'invalid' };

/** Finished timers end on a whole minute and last at least one minute. Stops
 * earlier than the start stay invalid so callers keep the existing validation
 * error instead of rounding a bad clock or stale request into a valid entry. */
export function planTimerStop(
  entry: Pick<Entry, 'startedAt'>,
  atMs: number,
): TimerStopPlan {
  const startMs = Date.parse(entry.startedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(atMs))
    return { kind: 'invalid' };
  const floored = floorMinute(atMs);
  if (atMs < startMs)
    // A timer clamped to the end of a just-rounded-up entry can start a few
    // seconds in the future. Stopping it before then is too short, not a bad
    // clock, and cannot be rounded up within validateEntry's future tolerance.
    return startMs <= floored + MIN_ENTRY_MS
      ? { kind: 'short', roundUpAt: null, elapsedMs: 0 }
      : { kind: 'invalid' };
  if (floored - startMs >= MIN_ENTRY_MS)
    return { kind: 'stop', endedAt: new Date(floored).toISOString() };
  return {
    kind: 'short',
    // startedAt <= atMs keeps roundUpAt within validateEntry's 60s future tolerance.
    roundUpAt: new Date(startMs + MIN_ENTRY_MS).toISOString(),
    elapsedMs: atMs - startMs,
  };
}

/** Non-interactive surfaces (widgets, quick switch) cannot ask, so short timers
 * round up to one minute when possible. Invalid times pass through unchanged. */
export function autoTimerStop(
  entry: Pick<Entry, 'startedAt'>,
  atMs: number,
  rawAt: string,
) {
  const plan = planTimerStop(entry, atMs);
  if (plan.kind === 'stop') return plan.endedAt;
  if (plan.kind === 'short' && plan.roundUpAt) return plan.roundUpAt;
  return rawAt;
}
