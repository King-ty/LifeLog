import { AppError } from '../errors.ts';
import { initialState } from '../local-state.ts';
import { entryPath } from '../entry-path.ts';
import { inspectEntryLayout } from '../entry-upgrade.ts';
import { convertLocalBase } from '../entry-upgrade-base.ts';
import { emptyCatalog, indexEntryAt, monthCatalogs } from '../file-entries.ts';
import { decodeDesktopState, type DesktopSnapshot } from '../desktop-state.ts';
import type { NativeInvoke } from './native-store.ts';
import type { UpgradeReview } from './index.ts';

export async function reviewNativeUpgrade(
  invoke: NativeInvoke,
  text: string,
): Promise<UpgradeReview> {
  const source = await invoke<DesktopSnapshot>('workspace_read', {
    upgrade: true,
  });
  if (source.files['manifest.json'] !== text)
    throw new AppError('migration.changed');
  return {
    remote: !!source.meta?.remote,
    apply: () => convert(invoke, source),
  };
}

async function convert(invoke: NativeInvoke, source: DesktopSnapshot) {
  const meta = source.meta ?? {
    version: 1,
    deviceId: initialState().deviceId,
    revision: 0,
  };
  if (
    meta.flight ||
    meta.syncOwner ||
    meta.historyRemaining ||
    meta.recoveryPending ||
    (Array.isArray(meta.conflicts) && meta.conflicts.length)
  )
    throw new AppError('migration.pending');
  const plan = inspectEntryLayout(source.files);
  if (plan.duplicates.length) throw new AppError('migration.duplicates');
  if (plan.current || !plan.workspace || !plan.daily)
    throw new AppError('migration.invalid');
  const next = convertLocalBase(meta, plan.workspace);
  next.revision = Number(meta.revision ?? 0) + 1;
  next.localRevision = Number(meta.localRevision ?? meta.revision ?? 0) + 1;
  next.baselineHead = null;
  if (next.remote) next.autoSync = false;
  delete next.approvedTarget;
  // Validate recovery metadata before requesting the single durable write.
  decodeDesktopState(
    { ...source, files: plan.daily, meta: next },
    initialState,
  );
  const catalog = emptyCatalog();
  for (const entry of plan.workspace.entries)
    indexEntryAt(catalog, entry, entryPath(entry).slice(8, 18));
  const saved = await invoke<DesktopSnapshot | null>('workspace_commit', {
    expected: source.version,
    files: plan.daily,
    meta: next,
    upgrade: true,
    forceBackup: false,
    entryIndex: {
      catalog: JSON.stringify(catalog),
      monthCatalogs: monthCatalogs(catalog, Object.keys(catalog.months)),
    },
  });
  if (!saved) throw new AppError('migration.changed');
}
