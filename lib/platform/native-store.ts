import { createFileEntries } from './native-entries.ts';
import { AppError } from '../errors.ts';
import { announceWorkspace } from './workspace-events.ts';
import { validateWorkspace } from '../core.ts';
import { initialState, type LocalState } from '../local-state.ts';
import { isBackupId, type BackupInfo } from '../local-backup.ts';
import { invokeDesktop, type DesktopSnapshot } from './native-bridge.ts';
import { decodeDesktopState, encodeDesktopState } from '../desktop-state.ts';
export type NativeInvoke = <T>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;
export function createNativeStore(invoke: NativeInvoke, fileEntries = false) {
  async function transact(
    change: (state: LocalState) => void,
    options: { forceBackup?: boolean } = {},
  ): Promise<LocalState> {
    // The callback is deliberately synchronous and may be retried after a CLI write.
    for (let attempt = 0; attempt < 20; attempt++) {
      const previous = await invoke<DesktopSnapshot>('workspace_read');
      const state = decodeDesktopState(previous, initialState);
      change(state);
      validateWorkspace(state.workspace);
      const next = encodeDesktopState(state, previous.meta);
      const saved = await invoke<DesktopSnapshot | null>('workspace_commit', {
        expected: previous.version,
        forceBackup: options.forceBackup === true,
        ...next,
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
  return {
    ...(fileEntries ? createFileEntries(invoke, readState) : {}),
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
export const nativeStore = createNativeStore(invokeDesktop, true);
export const transact = nativeStore.transact;
