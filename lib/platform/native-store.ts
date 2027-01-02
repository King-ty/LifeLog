import type { StateEdit } from '../entry-transaction.ts';
import { DAY_FEATURE } from '../entry-path.ts';
import { createFileEntries } from './native-entries.ts';
import { AppError } from '../errors.ts';
import { announceWorkspace } from './workspace-events.ts';
import { emptyCatalog, indexEntryAt, monthCatalogs } from '../file-entries.ts';
import { initialState, type LocalState } from '../local-state.ts';
import { isBackupId, type BackupInfo } from '../local-backup.ts';
import { invokeDesktop, type DesktopSnapshot } from './native-bridge.ts';
import { decodeDesktopState, encodeDesktopState } from '../desktop-state.ts';
export type NativeInvoke = <T>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;
export function createNativeStore(
  invoke: NativeInvoke,
  fileEntries = false,
  transfers = false,
) {
  async function transact(
    change: StateEdit,
    options: { forceBackup?: boolean } = {},
  ): Promise<LocalState> {
    // A rejected version discards the entire edit before retrying on a fresh snapshot.
    for (let attempt = 0; attempt < 20; attempt++) {
      const previous = await invoke<DesktopSnapshot>('workspace_read');
      const state = decodeDesktopState(previous, initialState);
      await change(state);
      // Accumulate the index during the existing validated serialization.
      // A rejected version discards both the payload and this attempt's index.
      const catalog = fileEntries ? emptyCatalog() : undefined;
      const next = encodeDesktopState(
        state,
        previous.meta,
        catalog
          ? (entry, path) => indexEntryAt(catalog, entry, path.slice(8, 18))
          : undefined,
      );
      const saved = await invoke<DesktopSnapshot | null>('workspace_commit', {
        expected: previous.version,
        forceBackup: options.forceBackup === true,
        ...next,
        ...(catalog && {
          entryIndex: {
            catalog: JSON.stringify(catalog),
            monthCatalogs: monthCatalogs(catalog, Object.keys(catalog.months)),
          },
        }),
      });
      if (saved) {
        const committed = decodeDesktopState(saved, initialState);
        announceWorkspace(committed);
        return committed;
      }
    }
    throw new AppError('storage.busy');
  }
  async function readState(): Promise<LocalState> {
    const saved = await invoke<DesktopSnapshot>('workspace_read');
    if (!saved.meta || !saved.files['manifest.json']) return transact(() => {});
    return decodeDesktopState(saved, initialState);
  }
  const projection = fileEntries
    ? createFileEntries(invoke, readState)
    : undefined;
  const recent = () => projection?.readView(true) ?? readState();
  return {
    ...(transfers && projection
      ? {
          bulk: async () =>
            (await import('./native-bulk.ts')).fileTransfer(invoke, recent),
          syncStatus: async (
            change: (s: LocalState) => void,
            mode?: 'connect',
          ) =>
            (await import('./native-bulk.ts')).fileStatus(
              invoke,
              recent,
              change,
              mode,
            ),
        }
      : {}),
    ...(fileEntries
      ? {
          checkFiles: async (
            recover: import('./native-check.ts').RecoverBase,
          ) =>
            (await import('./native-check.ts')).checkNativeFiles(
              invoke,
              recover,
            ),
        }
      : {}),
    reviewUpgrade: async () => {
      const text = await invoke<string | null>('workspace_manifest');
      if (text === null) return null;
      const manifest = JSON.parse(text);
      if (!Array.isArray(manifest?.requiredFeatures))
        throw new AppError('migration.invalid');
      if (manifest.requiredFeatures.includes(DAY_FEATURE)) return null;
      const { reviewNativeUpgrade } = await import('./native-upgrade.ts');
      return reviewNativeUpgrade(invoke, text);
    },
    ...projection,
    read: readState,
    transact,
    backups: {
      list: () => invoke<BackupInfo[]>('backups_list'),
      read: async (id: string) => {
        if (!isBackupId(id)) throw new AppError('backup.invalid');
        return invoke<string>('backups_read', { id });
      },
      create: () => invoke<void>('backups_create'),
    },
  };
}
export const nativeStore = createNativeStore(invokeDesktop, true, true);
export const transact = nativeStore.transact;
