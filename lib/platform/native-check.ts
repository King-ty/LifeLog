import { AppError } from '../errors.ts';
import { fileBaseVersion } from '../file-base-version.ts';
import { emptyCatalog, indexEntryAt, monthCatalogs } from '../file-entries.ts';
import { collections, sparse } from '../merge-base.ts';
import { decodeDesktopState, encodeDesktopState } from '../desktop-state.ts';
import { initialState, type LocalState } from '../local-state.ts';
import type { NativeInvoke } from './native-store.ts';
import type { DesktopSnapshot } from './native-bridge.ts';
import { announceWorkspace } from './workspace-events.ts';

export type RecoverBase = (
  state: LocalState,
) => Promise<LocalState['baseline']>;

// Only an explicit check may reconcile out-of-band edits. A sparse base
// borrows unchanged rows from disk and therefore cannot by itself prove
// their previous values once someone has edited those files.
async function checkedState(snapshot: DesktopSnapshot, recover: RecoverBase) {
  const meta = snapshot.meta;
  try {
    return {
      state: decodeDesktopState(snapshot, initialState),
      external: false,
    };
  } catch (error) {
    if (
      !(error instanceof AppError && error.code === 'sync.baseInvalid') ||
      !meta ||
      !sparse(meta.baseline) ||
      !meta.baselineHead ||
      meta.recoveryPending ||
      meta.flight ||
      meta.syncOwner ||
      meta.historyRemaining ||
      meta.historyProgress ||
      !Array.isArray(meta.conflicts) ||
      meta.conflicts.length
    )
      throw error;
    const state = decodeDesktopState(
      { ...snapshot, meta: { ...meta, baseline: null } },
      initialState,
    );
    const stored = meta.baseline;
    if (stored.id !== state.workspace.manifest.workspaceId) throw error;
    const confirmed = await recover(state);
    if (
      !confirmed ||
      confirmed.manifest.workspaceId !== stored.id ||
      fileBaseVersion(confirmed) !== stored.checksum
    )
      throw error;
    // A missing file is not a deletion marker. Never turn a partially
    // copied directory into a destructive sync operation.
    for (const key of collections) {
      const present = new Set(state.workspace[key]?.map((row) => row.id));
      if (confirmed[key]?.some((row) => !present.has(row.id))) throw error;
    }
    state.baseline = confirmed;
    return { state, external: true };
  }
}
export async function checkNativeFiles(
  invoke: NativeInvoke,
  recover: RecoverBase,
) {
  const snapshot = await invoke<DesktopSnapshot>('workspace_read');
  if (!snapshot.meta) throw new AppError('storage.incomplete');
  const { state, external } = await checkedState(snapshot, recover);
  if (state.historyRemaining || state.historyProgress)
    throw new AppError('storage.incomplete');
  if (
    state.flight ||
    state.initialUpload?.publishing ||
    state.syncOwner ||
    state.recoveryPending
  )
    throw new AppError('sync.busy');
  if (external) {
    state.localRevision = (state.localRevision ?? state.revision) + 1;
    state.revision++;
    delete state.entryUndo;
    // A manual edit can remove a prior failure once the base is verified.
    if (state.autoBlockedError?.code === 'sync.baseInvalid') {
      state.autoBlocked = null;
      state.autoBlockedError = null;
      state.autoFailures = 0;
      state.nextAutoAttemptAt = 0;
    }
  }
  const catalog = emptyCatalog();
  const { meta } = encodeDesktopState(state, snapshot.meta, (entry, path) =>
    indexEntryAt(catalog, entry, path.slice(8, 18)),
  );
  const saved = await invoke<DesktopSnapshot | null>('workspace_commit', {
    expected: snapshot.version,
    files: snapshot.files,
    meta,
    forceBackup: false,
    entryIndex: {
      catalog: JSON.stringify(catalog),
      monthCatalogs: monthCatalogs(catalog, Object.keys(catalog.months)),
    },
  });
  if (!saved) throw new AppError('entryEdit.changed');
  announceWorkspace(state);
  return state;
}
