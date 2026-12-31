import { createNativeGit } from './native-git.ts';
import { nativeArchives } from './archive-files.ts';
import { createNativeStore } from './native-store.ts';
import { createNativeCredentials } from './credentials.ts';
import { createLifecycle } from './lifecycle.ts';
import { observeWorkspace } from './workspace-events.ts';
import { temporaryTimers } from './temporary-timers.ts';
import { reminderTransaction } from './reminder-store.ts';
import { syncCache } from './sync-cache.ts';
import { invokeHarmony, harmonyFetch } from './harmony-bridge.ts';
import { createHarmonyNetwork } from './harmony-network.ts';
import { createNativeNavigation } from './navigation.ts';
import { decodeDesktopState, type DesktopSnapshot } from '../desktop-state.ts';
import { initialState } from '../local-state.ts';
import { localBackup } from '../local-backup.ts';
import { harmonyNotifications } from './harmony-notifications.ts';
import { SyncError } from '../sync-error.ts';
import type { Platform } from './index.ts';
import { createQuickEntry } from './quick-entry.ts';

const workspace = createNativeStore(
  async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    if (command === 'workspace_transfer')
      return invokeHarmony<T>(command, { transfer: args?.step });
    if (command === 'backups_read') {
      const snapshot = await invokeHarmony<DesktopSnapshot>(command, args);
      const state = decodeDesktopState(snapshot, initialState);
      return JSON.stringify(localBackup(state.workspace, state)) as T;
    }
    return invokeHarmony<T>(command, args);
  },
  true,
  true,
);
const lifecycle = createLifecycle(false);
const network = createHarmonyNetwork(() => invokeHarmony('network_status'));
let suspended = false;
let preparedWindow: Window | undefined;
export const harmonyPlatform: Platform = {
  kind: 'harmonyos',
  git: createNativeGit(invokeHarmony),
  quickEntry: createQuickEntry((name, payload) => invokeHarmony(name, payload)),
  navigation: createNativeNavigation(() =>
    invokeHarmony<void>('app_background'),
  ),
  workspace,
  archives: nativeArchives(invokeHarmony, true),
  credentials: createNativeCredentials(invokeHarmony, true),
  observeWorkspace,
  temporaryTimers,
  reminderTransaction,
  syncCache,
  // No service worker or desktop tray. ArkWeb loads packaged resources.
  prepare() {
    if (preparedWindow === window) return;
    preparedWindow = window;
    suspended = false;
    window.addEventListener('pagehide', () => {
      suspended = true;
    });
    window.addEventListener('pageshow', () => {
      suspended = false;
    });
    network.prepare(window);
  },
  lifecycle: {
    ...lifecycle,
    online: network.online,
    active: () => !suspended && lifecycle.active(),
    subscribe(wake, onError) {
      const stopLifecycle = lifecycle.subscribe(wake, onError);
      const stopNetwork = network.subscribe(wake);
      return () => {
        stopLifecycle();
        stopNetwork();
      };
    },
  },
  fetch: harmonyFetch,
  openExternal: (url) => invokeHarmony('open_external', { url }),
  importFile: () => invokeHarmony<string | null>('import_file'),
  exportFile: (name, contents) =>
    invokeHarmony('export_file', { name, contents }),
  notifications: harmonyNotifications,
  syncLock: {
    supported: () => true,
    async run(work) {
      const lease = await invokeHarmony<string | null>('sync_acquire');
      if (!lease) throw new SyncError('sync.nativeBusy', 'busy', 2000);
      try {
        return await work({});
      } finally {
        await invokeHarmony('sync_release', { token: lease });
      }
    },
  },
};
