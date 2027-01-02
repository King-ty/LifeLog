import { run as runOperation } from './operation.ts';
import {
  mutateWorkspace,
  readRecordingView,
  type LocalState,
} from './browser-store.ts';
import { addEntryProgram, uid, systemZone, validZone } from './core.ts';
import { readDeviceName } from './device-settings.ts';
import { clockAhead, planTimerStop } from './entry-time.ts';
import { AppError } from './errors.ts';
import { getPlatform } from './platform/index.ts';

type TemporaryTimer = {
  id: string;
  startedAt: string;
  startTimeZone: string;
  endedAt: string | null;
  endTimeZone: string | null;
};
export type TemporaryBatch = {
  timers: TemporaryTimer[];
  confirm?: { at: number; zone: string };
  workspaceId?: string;
};
export type TemporaryAction =
  | { kind: 'start' }
  | { kind: 'correct'; id: string; startedAt: string; endedAt: string }
  | { kind: 'stop' | 'resume' | 'discard' | 'keep'; id: string };

export function waitingForRecent(state: LocalState, syncing: boolean) {
  return !!(
    syncing &&
    state.remote &&
    !state.historyProgress?.ready &&
    (state.historyProgress || !state.baselineHead)
  );
}

export function readTemporaryTimers(ready: boolean) {
  return getPlatform().temporaryTimers.update((batch) => {
    const active = batch.timers.find((t) => !t.endedAt);
    // A clock rollback between launches must not strand a running timer
    // behind the future-time guard on brand new workspace records.
    const now = Date.now();
    if (
      ready &&
      !batch.workspaceId &&
      !batch.confirm &&
      active &&
      clockAhead(active, now)
    )
      batch.confirm = { at: now, zone: systemZone() };
    return batch;
  });
}

export function editTemporaryTimer(
  action: TemporaryAction,
  at = Date.now(),
  zone = systemZone(),
) {
  return getPlatform().temporaryTimers.update((batch) => {
    const active = batch.timers.find((t) => !t.endedAt);
    if (batch.workspaceId || !validZone(zone))
      throw new AppError('timer.stale');
    if (action.kind === 'start') {
      if (active) throw new AppError('timer.stale');
      batch.timers.push({
        id: uid(),
        startedAt: new Date(at).toISOString(),
        startTimeZone: zone,
        endedAt: null,
        endTimeZone: null,
      });
      return batch;
    }
    if (
      !active ||
      active.id !== action.id ||
      (action.kind === 'stop') === !!batch.confirm
    )
      throw new AppError('timer.stale');
    const stop = batch.confirm ?? { at, zone };
    const plan = planTimerStop(active, stop.at);
    if (action.kind === 'stop' && plan.kind !== 'stop') {
      // Preserve the instant of the click even if startup finishes mid-choice.
      batch.confirm = stop;
      return batch;
    }
    if (action.kind === 'discard')
      batch.timers = batch.timers.filter((t) => t.id !== active.id);
    else if (action.kind === 'correct') {
      if (
        plan.kind !== 'invalid' ||
        !(Date.parse(action.endedAt) > Date.parse(action.startedAt)) ||
        clockAhead(action, at)
      )
        throw new AppError('timer.reversed');
      active.startedAt = action.startedAt;
      active.endedAt = action.endedAt;
      active.endTimeZone = stop.zone;
    } else if (action.kind !== 'resume') {
      if (plan.kind === 'invalid' || !plan.endedAt)
        throw new AppError('timer.reversed');
      active.endedAt = plan.endedAt;
      active.endTimeZone = stop.zone;
    }
    delete batch.confirm;
    return batch;
  });
}

// Bind only once the chosen workspace is usable. After a crash a retry must
// check that same workspace, including moved entries and deletion markers.
export async function transferTemporaryTimers(workspaceId: string) {
  const store = getPlatform().temporaryTimers;
  const batch = await store.update((pending) => {
    if (!pending.timers.length || pending.confirm) return null;
    if (pending.workspaceId && pending.workspaceId !== workspaceId)
      throw new AppError('timer.stale');
    pending.workspaceId = workspaceId;
    return pending;
  });
  if (!batch) return null;
  const probes = batch.timers.map((t) => t.id);
  const deviceName = readDeviceName();
  const replay = Symbol();
  let parallel = false;
  for (let attempt = 0; ; attempt++) {
    const recording = await readRecordingView(true);
    if (recording.workspace.manifest.workspaceId !== workspaceId)
      throw new AppError('timer.stale');
    try {
      await mutateWorkspace(
        async (w, state) => {
          if (w.manifest.workspaceId !== workspaceId)
            throw new AppError('timer.stale');
          const known = new Set(w.entries.map((e) => e.id));
          const fresh = batch.timers.filter((t) => !known.has(t.id));
          if (!fresh.length) throw replay;
          parallel =
            fresh.some((t) => !t.endedAt) &&
            w.entries.some((e) => !e.deletedAt && !e.endedAt);
          for (const t of fresh) {
            const entry = await runOperation(
              addEntryProgram(
                w,
                {
                  startedAt: t.startedAt,
                  endedAt: t.endedAt,
                  timeZone: t.startTimeZone,
                  source: 'timer',
                  ...(deviceName && { extensions: { deviceName } }),
                },
                state.deviceId,
              ),
            );
            entry.id = t.id;
            entry.endTimeZone = t.endTimeZone;
          }
        },
        { recording, scope: { running: true, probes } },
      );
      break;
    } catch (error) {
      if (error === replay) break;
      if (
        !(
          error instanceof AppError &&
          error.code === 'entryEdit.changed' &&
          attempt < 2
        )
      )
        throw error;
    }
  }
  // Removing the batch is the acknowledgement, never the start of a write.
  return store.update((current) => {
    if (
      current.workspaceId !== workspaceId ||
      current.timers.length !== probes.length ||
      current.timers.some((t, i) => t.id !== probes[i])
    )
      return null;
    current.timers = [];
    return { parallel };
  });
}
