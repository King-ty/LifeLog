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

export function planTimerStop(
  entry: Pick<Entry, 'startedAt'>,
  atMs: number,
): TimerStopPlan {
  const startMs = Date.parse(entry.startedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(atMs))
    return { kind: 'invalid' };
  if (atMs < startMs) return { kind: 'invalid' };
  if (atMs - startMs >= MIN_ENTRY_MS)
    return { kind: 'stop', endedAt: new Date(atMs).toISOString() };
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
