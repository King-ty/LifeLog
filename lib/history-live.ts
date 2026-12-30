import { trackIssuedIds } from './core.ts';
import { AutoSyncQueue, queueEdits, syncActivity } from './auto-sync.ts';
import { readRecordingView, readState, integrate } from './browser-store.ts';
import { sameWorkspaceContent } from './content-equal.ts';
import type { LocalState } from './local-state.ts';
import { getPlatform } from './platform/index.ts';
import { SyncError } from './sync-error.ts';

// A partial receipt advances the verified projection only. Never advertise its
// head as a complete baseline or unlock full export before the final recheck.
export const integrateHistory: typeof integrate = (
  s,
  captured,
  confirmed,
  head,
  ack,
) => {
  const status = s.historyProgress,
    remaining = s.historyRemaining;
  if (!status?.ready || !remaining)
    throw new SyncError('sync.connectionChanged', 'blocked');
  integrate(s, captured, confirmed, head, ack);
  s.historyProgress = { ...status, head };
  s.historyRemaining = remaining;
  s.baselineHead = null;
  s.lastSyncedAt = null;
};

// The first sync already owns the device lock. Drive a single serialized
// sequence under that owner, even while an old immutable blob is stalled.
// Use the normal timers, debounce and lifecycle instead of another poll rate.
export async function whileDownloading(
  head: string,
  fetchHistory: () => Promise<void>,
  sync: (issued: ReadonlySet<string>) => Promise<LocalState>,
) {
  const initial = await readState();
  if (
    !initial.historyProgress?.ready ||
    !initial.baseline ||
    initial.autoSync === false
  )
    return fetchHistory();
  const platform = getPlatform();
  let previous = syncActivity(initial);
  let enabled = true,
    closed = false,
    problem: unknown;
  const session = trackIssuedIds();
  const queue = new AutoSyncQueue(
    async () => {
      try {
        await sync(session.ids);
        problem = undefined;
      } catch (error) {
        problem = error;
        throw error;
      }
      return false;
    },
    () =>
      !closed &&
      enabled &&
      platform.lifecycle.online() &&
      platform.lifecycle.active(),
    () => {},
  );
  const observe = (current: LocalState) => {
    if (closed || current.syncOwner !== initial.syncOwner) return;
    enabled = current.autoSync !== false;
    const next = syncActivity(current);
    queueEdits(queue, previous, next);
    previous = next;
    queue.watch(next.active);
  };
  const off = platform.observeWorkspace((current) => {
    if (current) observe(current);
    else void readRecordingView().then(observe, () => {});
  });
  const stop = platform.lifecycle.subscribe(() =>
    queue.watch(previous.active, true),
  );
  try {
    queue.watch(previous.active);
    // A timed-out history request may resume after another device already
    // ended a timer. Recheck the live projection immediately on a new head.
    if (
      head !== initial.historyProgress.head ||
      !sameWorkspaceContent(initial.workspace, initial.baseline)
    )
      queue.request(true);
    // Close the short interval between the initial read and subscription.
    observe(await readRecordingView());
    await fetchHistory();
  } finally {
    closed = true;
    off();
    stop();
    session.close();
    await queue.finish();
  }
  if (problem) throw problem;
}
