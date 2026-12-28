import { mergeWorkspaces, type Workspace } from './core.ts';
import { locationsOf } from './entry-path.ts';
import type { DownloadProgress, LocalState } from './local-state.ts';
import { joinRemoteState, remoteKey } from './browser-store.ts';
import { SyncError } from './sync-error.ts';

export function downloadProgress(
  s: LocalState,
  status: DownloadProgress,
  partial?: Workspace,
) {
  if (
    s.flight ||
    status.key !== remoteKey(s.remote) ||
    (s.historyProgress && s.historyProgress.key !== status.key)
  )
    throw new SyncError('sync.connectionChanged', 'blocked');
  const already = !!s.historyProgress?.ready && !!s.baseline;
  let ready = already;
  if (partial) {
    const target = partial.manifest.workspaceId;
    if (s.linkedWorkspaceId && s.linkedWorkspaceId !== target)
      throw new SyncError('sync.connectionChanged', 'blocked');
    if (
      !already &&
      !s.baseline &&
      target !== s.workspace.manifest.workspaceId
    ) {
      // Adopt the remote identity and references once. If this would create
      // conflicts, defer the join until all the candidates are available.
      const next = { ...s };
      const joined = joinRemoteState(next, partial, status.head);
      if (!joined.conflicts.length) {
        Object.assign(s, next);
        ready = true;
      }
    } else if (target === s.workspace.manifest.workspaceId) {
      // A revised head may no longer contain an earlier preview row. Only
      // a validated full tree is allowed to assert such an absence.
      const ids = new Set(partial.entries.map((e) => e.id));
      if (
        !s.baseline ||
        (s.historyProgress?.head === status.head &&
          s.baseline.entries.every((entry) => ids.has(entry.id)))
      ) {
        const next = mergeWorkspaces(s.baseline, s.workspace, partial);
        if (!next.conflicts.length) {
          s.workspace = next.workspace;
          s.baseline = partial;
          s.baselineLocations = locationsOf(partial);
          s.linkedWorkspaceId = target;
          s.linkedRemoteKey = status.key;
          ready = true;
        }
      }
    }
  }
  // This projection can be used for recording, never as a confirmed head.
  s.historyProgress = { ...status, ready };
  s.historyRemaining = status.total - status.downloaded;
  s.baselineHead = null;
  s.lastSyncedAt = null;
  s.revision++;
}
