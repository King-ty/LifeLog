import { AppError } from './errors.ts';
import { locationsOf } from './entry-path.ts';
import { parseBackup } from './backup-format.ts';
export { parseBackup };
import {
  uid,
  clone,
  requireComplete,
  mergeWorkspaces,
  type Workspace,
  type Conflict,
  combineConflicts,
} from './core.ts';
import { joinWorkspace } from './join-workspace.ts';
import { sameContent, sameWorkspaceContent } from './content-equal.ts';
export { resolveConflict as applyConflict } from './conflict-review.ts';
import { getPlatform } from './platform/index.ts';
import {
  initialState,
  type LocalState,
  type RemoteConfig,
} from './local-state.ts';
export { initialState };
export type { LocalState, RemoteConfig, Flight } from './local-state.ts';
export type StoreTransactOptions = {
  forceBackup?: boolean;
  withBaseline?: boolean;
  withJoinBackups?: boolean;
};
export const readState = (options?: {
  withBaseline?: boolean;
  withJoinBackups?: boolean;
}): Promise<LocalState> => getPlatform().workspace.read(options);
export const transact = (
  change: (state: LocalState) => void,
  options: StoreTransactOptions = {},
): Promise<LocalState> => getPlatform().workspace.transact(change, options);
export function readRecordingView(): Promise<LocalState> {
  return getPlatform().workspace.readView?.() ?? readState();
}
export const listLocalBackups = () => getPlatform().workspace.backups.list();
export const readLocalBackup = (id: string) =>
  getPlatform().workspace.backups.read(id);
export async function createLocalBackup() {
  if ((await readRecordingView()).historyRemaining)
    throw new AppError('storage.incomplete');
  return getPlatform().workspace.backups.create();
}
export async function mutateWorkspace(
  change: (w: Workspace, state: LocalState) => void,
  options: {
    forceBackup?: boolean;
    deferSync?: boolean;
    recording?: LocalState;
    scope?: import('./entry-transaction.ts').EntryScope;
  } = {},
) {
  const store = getPlatform().workspace;
  if (options.recording && store.record) {
    return store.record(
      options.recording,
      (s) => change(s.workspace, s),
      !!options.deferSync,
      options.forceBackup
        ? { running: !options.scope, ...options.scope, protect: true }
        : options.scope,
    );
  }
  return transact(
    (s) => {
      const guarded: {
        collection: Exclude<Conflict['collection'], 'preferences'>;
        entityId: string;
        previous: unknown;
      }[] = [];
      for (const c of s.conflicts) {
        if (c.collection === 'preferences') continue;
        guarded.push({
          collection: c.collection,
          entityId: c.entityId,
          previous: clone(
            s.workspace[c.collection].find((e) => e.id === c.entityId),
          ),
        });
      }
      // Running-timer drafts persist locally without requesting a sync per
      // keystroke pause; the next sync still sees them via workspaceDirty().
      const before = options.deferSync ? null : clone(s.workspace);
      change(s.workspace, s);
      for (const g of guarded) {
        const next = s.workspace[g.collection].find((e) => e.id === g.entityId);
        if (!sameContent(g.previous, next))
          throw new Error('此记录存在未解决冲突，请先在数据与设置中选择版本');
      }
      // Every platform store validates the mutated workspace before committing.
      s.revision++;
      if (options.deferSync || !before || !sameContent(before, s.workspace))
        s.dirty = true;
      if (before && !sameContent(before, s.workspace))
        s.localRevision = (s.localRevision || 0) + 1;
    },
    { forceBackup: options.forceBackup },
  );
}
export function finishHistory(s: LocalState) {
  delete s.historyRemaining;
  delete s.historyProgress;
}
export function integrate(
  s: LocalState,
  captured: Workspace,
  remote: Workspace,
  head: string,
  confirmed: boolean,
  locations = locationsOf(remote),
) {
  finishHistory(s);
  const next = mergeWorkspaces(captured, s.workspace, remote);
  s.workspace = next.workspace;
  s.conflicts = combineConflicts(s.conflicts, next.conflicts);
  s.baseline = clone(remote);
  s.baselineHead = head;
  s.baselineLocations = locations;
  s.linkedWorkspaceId = remote.manifest.workspaceId;
  s.linkedRemoteKey = remoteKey(s.remote);
  s.flight = null;
  delete s.dirty;
  if (confirmed) s.lastSyncedAt = new Date().toISOString();
  s.autoBlocked = null;
  s.autoBlockedError = null;
  s.autoFailures = 0;
  s.nextAutoAttemptAt = 0;
  s.revision++;
}
/** Always sample all recovery slots in the same transaction. A demo export
 * must never fall through to the real device workspace. */
export async function exportBackup(demo?: LocalState) {
  return backup(
    demo ?? (await readState({ withBaseline: true, withJoinBackups: true })),
  );
}

export function backup(s: LocalState) {
  if (s.historyRemaining) throw new AppError('storage.incomplete');
  requireComplete(s.workspace);
  return {
    format: 'timeflow-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    workspace: s.workspace,
    recovery: {
      baseline: s.baseline,
      baselineHead: s.baselineHead,
      conflicts: s.conflicts,
      flight: s.flight,
      joinBackups: s.joinBackups || [],
      linkedWorkspaceId:
        s.linkedWorkspaceId || s.baseline?.manifest.workspaceId || null,
      linkedRemoteKey:
        s.linkedRemoteKey || (s.baseline ? remoteKey(s.remote) : null),
    },
  };
}
export function joinRemoteState(
  s: LocalState,
  remote: Workspace,
  head: string,
  explicit = false,
) {
  if (s.flight || s.conflicts.length)
    throw new Error('请先处理待确认提交或冲突，再连接工作区');
  if (!explicit && (s.linkedWorkspaceId || s.baseline))
    throw new Error(
      '已连接的仓库工作区发生变化。请确认仓库后使用“合并本机与仓库”，原始数据会自动保留恢复副本。',
    );
  const joined = joinWorkspace(s.workspace, remote);
  s.joinBackups = [
    ...(s.joinBackups || []),
    {
      id: uid(),
      createdAt: new Date().toISOString(),
      workspace: clone(s.workspace),
      baseline: clone(s.baseline),
      targetWorkspaceId: remote.manifest.workspaceId,
    },
  ];
  s.workspace = joined.workspace;
  s.conflicts = combineConflicts(s.conflicts, joined.conflicts);
  s.baseline = clone(remote);
  s.baselineHead = head;
  s.baselineLocations = locationsOf(remote);
  s.linkedWorkspaceId = remote.manifest.workspaceId;
  s.linkedRemoteKey = remoteKey(s.remote);
  delete s.dirty;
  s.revision++;
  return joined;
}
export const workspaceDirty = (s: LocalState) =>
  !!s.historyRemaining ||
  !!s.flight ||
  (typeof s.dirty === 'boolean'
    ? s.dirty
    : !s.baseline || !sameWorkspaceContent(s.workspace, s.baseline));
export function remoteKey(c: RemoteConfig | null) {
  return c
    ? `${c.provider}:${c.owner.toLowerCase()}/${c.repo.toLowerCase()}:${c.branch}`
    : '';
}
export function restoreBackupState(s: LocalState, value: unknown) {
  const parsed = parseBackup(value),
    recovery = parsed.recovery;
  finishHistory(s);
  s.workspace = clone(parsed.workspace);
  s.entryUndo = null;
  s.baseline = null;
  delete s.baselineLocations;
  s.dirty = true;
  s.baselineHead = null;
  s.remote = null;
  s.nativeRemoteUrl = undefined;
  s.flight = null;
  s.linkedWorkspaceId =
    recovery?.linkedWorkspaceId ||
    recovery?.baseline?.manifest.workspaceId ||
    null;
  s.linkedRemoteKey = recovery?.linkedRemoteKey || null;
  const snapshots = new Map(
    [...(s.joinBackups || []), ...(recovery?.joinBackups || [])].map(
      (snapshot) => [snapshot.id, snapshot],
    ),
  );
  s.joinBackups = clone([...snapshots.values()]);
  s.conflicts = clone(recovery?.conflicts || []);
  s.lastSyncedAt = null;
  s.autoBlocked = null;
  s.autoBlockedError = null;
  s.nextAutoAttemptAt = 0;
  s.connectionRevision = (s.connectionRevision || 0) + 1;
  s.localRevision = (s.localRevision || 0) + 1;
  s.revision++;
}
