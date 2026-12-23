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
  private notBefore = 0;
  private timer: unknown = null;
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
  request() {
    if (this.disposed) return;
    if (this.requested === this.completed) this.firstPending = this.clock.now();
    this.requested++;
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
  }
  dispose() {
    this.disposed = true;
    this.cancelTimer();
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
      Math.min(this.clock.now() + 1000, this.firstPending + 10000),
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
    const generation = this.generation;
    this.onState({ phase: 'running' });
    // Defer run to a microtask so active is installed even with a synchronous throw.
    this.active = Promise.resolve()
      .then(() => this.run(automatic, this.requestedAt, forceJoin))
      .then((dirty) => {
        this.completed = seq;
        if (generation === this.generation)
          this.notBefore = this.clock.now() + 5000;
        if (dirty && this.requested <= this.completed) {
          this.requested++;
          this.firstPending = this.clock.now();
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
