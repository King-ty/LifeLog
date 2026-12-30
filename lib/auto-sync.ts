import { errorDescriptor, type ErrorDescriptor } from './errors.ts';
import { SyncError } from './sync-error.ts';

export type SyncPhase = {
  phase: 'idle' | 'scheduled' | 'running' | 'retry' | 'blocked';
  message?: string;
  error?: ErrorDescriptor | null;
  retryAt?: number;
};
type Clock = {
  now: () => number;
  set: (fn: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
};
const realClock: Clock = {
  now: Date.now,
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

// Only explicit local edits / foreground events enqueue work. Sync's own
// persistence notifications never enqueue requests.
export class AutoSyncQueue {
  private requested = 0;
  private completed = 0;
  private firstPending = 0;
  private requestedAt = 0;
  private captured = 0;
  private urgentThrough = 0;
  private notBefore = 0;
  private timer: unknown = null;
  private poll: unknown = null;
  private runningTimer = false;
  private active: Promise<void> | null = null;
  private blocked = false;
  private disposed = false;
  private generation = 0;
  private run: (
    automatic: boolean,
    requestedAt: number,
    forceJoin: boolean,
  ) => Promise<boolean>;
  private allowed: () => boolean;
  private onState: (state: SyncPhase) => void;
  private clock: Clock;
  constructor(
    run: (
      automatic: boolean,
      requestedAt: number,
      forceJoin: boolean,
    ) => Promise<boolean>,
    allowed: () => boolean,
    onState: (state: SyncPhase) => void,
    clock: Clock = realClock,
  ) {
    this.run = run;
    this.allowed = allowed;
    this.onState = onState;
    this.clock = clock;
  }
  request(immediate = false) {
    if (this.disposed) return;
    if (this.requested === Math.max(this.completed, this.captured))
      this.firstPending = this.clock.now();
    this.requested++;
    if (immediate) this.urgentThrough = this.requested;
    this.requestedAt = this.clock.now();
    this.schedule();
  }
  reset() {
    this.generation++;
    this.blocked = false;
    this.notBefore = 0;
    this.cancelTimer();
  }
  pause() {
    this.cancelTimer();
    this.clearPoll();
  }
  private clearPoll() {
    if (this.poll !== null) this.clock.clear(this.poll);
    this.poll = null;
  }
  // Only a foreground device with an enabled, authenticated connection polls.
  // Re-rendering after an ordinary save must not restart the interval.
  watch(running = this.runningTimer, wake = false) {
    const changed = running !== this.runningTimer;
    this.runningTimer = running;
    if (this.disposed || !this.allowed() || this.blocked) {
      this.pause();
      return;
    }
    if (wake && !this.active) this.request(true);
    if (!changed && !wake && this.poll !== null) return;
    this.clearPoll();
    this.poll = this.clock.set(
      () => {
        this.poll = null;
        this.watch(this.runningTimer, true);
      },
      running ? 60_000 : 300_000,
    );
  }
  async finish() {
    this.dispose();
    await this.active?.catch(() => {});
  }
  dispose() {
    this.disposed = true;
    this.pause();
  }
  private cancelTimer() {
    if (this.timer !== null) this.clock.clear(this.timer);
    this.timer = null;
  }
  private schedule() {
    if (
      this.disposed ||
      this.active ||
      this.blocked ||
      !this.allowed() ||
      this.requested <= this.completed
    )
      return;
    this.cancelTimer();
    const at = Math.max(
      this.notBefore,
      this.urgentThrough > this.completed
        ? this.clock.now()
        : Math.min(
            this.requestedAt + 1000,
            this.firstPending + 10000,
            this.clock.now() + 1000,
          ),
    );
    this.onState({
      phase: at > this.clock.now() + 1000 ? 'retry' : 'scheduled',
      retryAt: at,
    });
    this.timer = this.clock.set(
      () => {
        this.timer = null;
        if (this.allowed()) void this.execute(true, false).catch(() => {});
      },
      Math.max(0, at - this.clock.now()),
    );
  }
  async syncNow(forceJoin = false) {
    this.reset();
    this.request();
    if (this.active) await this.active.catch(() => {});
    if (this.disposed) return;
    this.cancelTimer();
    await this.execute(false, forceJoin);
  }
  private execute(automatic: boolean, forceJoin: boolean) {
    if (this.active) return this.active;
    const seq = this.requested;
    this.captured = seq;
    const requestedAt = this.requestedAt;
    const generation = this.generation;
    this.onState({ phase: 'running' });
    // Defer run to a microtask so active is installed even with a synchronous throw.
    this.active = Promise.resolve()
      .then(() => this.run(automatic, requestedAt, forceJoin))
      .then((dirty) => {
        this.completed = seq;
        if (generation === this.generation) this.notBefore = 0;
        if (dirty && this.requested <= this.completed) {
          this.requested++;
          this.firstPending = this.requestedAt = this.clock.now();
        }
        if (!this.disposed) this.onState({ phase: 'idle' });
      })
      .catch((error) => {
        const failure =
          error instanceof SyncError
            ? error
            : new SyncError(
                errorDescriptor(error) ||
                  (error instanceof Error ? error.message : '同步失败'),
                'blocked',
              );
        // A superseded credential/connection attempt must not pause its
        // replacement, but it must still leave 'running': a reset triggered by
        // newly recorded conflicts starts no replacement, so skipping this
        // would leave the UI stuck on "syncing" until reload.
        if (generation !== this.generation) {
          if (!this.disposed) this.onState({ phase: 'idle' });
          throw failure;
        }
        this.blocked = failure.kind === 'blocked';
        if (this.blocked) this.clearPoll();
        this.notBefore =
          this.clock.now() +
          Math.max(failure.retryAfterMs, failure.kind === 'busy' ? 2000 : 5000);
        if (!this.disposed)
          this.onState({
            phase: this.blocked ? 'blocked' : 'retry',
            message: failure.message,
            error: errorDescriptor(failure),
            retryAt: this.notBefore,
          });
        throw failure;
      })
      .finally(() => {
        this.active = null;
        this.schedule();
      });
    return this.active;
  }
}

/** Every recording view includes all open entries, even across month boundaries.
 * Derive urgency from ids only. Editing a running description is a regular edit.
 * A remote pull changes the projection but never advances localRevision. */
export function syncActivity(state: {
  localRevision?: number;
  workspace: {
    manifest: { workspaceId: string };
    entries: ReadonlyArray<{
      id: string;
      endedAt?: string | null;
      deletedAt?: string | null;
    }>;
  };
}) {
  const running = state.workspace.entries
    .filter((e) => !e.deletedAt && !e.endedAt)
    .map((e) => e.id)
    .sort();
  return {
    workspace: state.workspace.manifest.workspaceId,
    revision: state.localRevision ?? 0,
    running: JSON.stringify(running),
    active: running.length > 0,
  };
}

export function queueEdits(
  queue: AutoSyncQueue,
  previous: ReturnType<typeof syncActivity> | null,
  current: ReturnType<typeof syncActivity>,
) {
  if (
    previous &&
    previous.workspace === current.workspace &&
    previous.revision !== current.revision
  )
    queue.request(previous.running !== current.running);
}
