import type { StateEdit } from '../entry-transaction.ts';
import { desktopCliLink, type CliLinkPort } from './cli-link.ts';
import { createNativeGit } from './native-git.ts';
import {
  type ArchiveFiles,
  nativeArchives,
  webArchives,
} from './archive-files.ts';
import { temporaryTimers } from './temporary-timers.ts';
import { reminderTransaction } from './reminder-store.ts';
import { syncCache } from './sync-cache.ts';
import { observeWorkspace } from './workspace-events.ts';
import { nativeStore } from './native-store.ts';
import { webStore } from './web-store.ts';
import { isDesktop, invokeDesktop, onDesktopEvent } from './native-bridge.ts';
import { createLifecycle } from './lifecycle.ts';
import { nativeNotifications, webNotifications } from './notifications.ts';
import {
  webCredentials,
  nativeCredentials,
  type CredentialPort,
} from './credentials.ts';
import { SyncError } from '../sync-error.ts';
import type { LocalState } from '../local-state.ts';
import type { BackupInfo } from '../local-backup.ts';
import { isHarmonyOS } from './harmony-bridge.ts';
import { harmonyPlatform } from './harmony.ts';
import type { NativeNavigation } from './navigation.ts';
import { mobileKind, androidPlatform, iosPlatform } from './mobile.ts';
import type { QuickEntryPort } from './quick-entry.ts';
import { desktopWidgets } from './desktop-widgets.ts';
import { watchServiceWorkerUpdates } from './web-updates.ts';
import { hasUnsavedChanges } from '../unsaved-warning.ts';
export type AppUpdates = {
  subscribe(listener: (ready: boolean) => void): () => void;
  apply(): void;
};
export type StoreReadOptions = {
  withBaseline?: boolean;
  withJoinBackups?: boolean;
};
import type { IndexProgress } from '../entry-transaction.ts';
import type { EntryUploadStore } from '../entry-upload.ts';
export type UpgradeReview = { remote: boolean; apply(): Promise<void> };
export type WorkspaceStore = {
  checkFiles?: (
    recover: import('./native-check.ts').RecoverBase,
  ) => Promise<LocalState>;
  syncStatus?: (
    change: (s: LocalState) => void,
    mode?: 'connect',
  ) => Promise<LocalState>;
  bulk?: () => Promise<import('../bulk-workspace.ts').BulkSession | undefined>;
  reviewUpgrade?: () => Promise<UpgradeReview | null>;
  saveUploadProgress?(
    batchId: string,
    progress: import('../github-upload.ts').UploadProgress,
    guard: (s: LocalState) => void,
  ): Promise<boolean>;
  entryUploads?: () => Promise<EntryUploadStore>;
  readView?(
    todayFirst?: boolean,
    progress?: (value: IndexProgress) => void,
  ): Promise<LocalState>;
  entry?(
    prior: LocalState,
    id: string,
  ): Promise<import('../core.ts').Entry | undefined>;
  history?(
    prior: LocalState,
    signal: AbortSignal,
  ): AsyncIterable<import('../core.ts').Entry[]>;
  range?(
    range: {
      start: number;
      end: number;
    },
    prior?: LocalState,
  ): Promise<import('../core.ts').Entry[]>;
  record?(
    prior: LocalState,
    change: StateEdit,
    deferSync: boolean,
    scope?: import('../entry-transaction.ts').EntryScope,
  ): Promise<LocalState>;
  read(options?: StoreReadOptions): Promise<LocalState>;
  transact(
    change: StateEdit,
    options?: { forceBackup?: boolean } & StoreReadOptions,
  ): Promise<LocalState>;
  backups: {
    list(): Promise<BackupInfo[]>;
    read(id: string): Promise<string>;
    create(): Promise<void>;
  };
};
const desktopHost = {
  listen: onDesktopEvent,
  show: () => invokeDesktop<void>('show_window'),
  compact: (enabled: boolean) =>
    invokeDesktop<void>('window_set_compact', { enabled }),
  quit: () => invokeDesktop<void>('app_quit'),
  dataPath: () => invokeDesktop<string>('workspace_path'),
  openExternal: (url: string) => invokeDesktop<void>('open_external', { url }),
  setLanguage: (labels: Record<string, string>) =>
    invokeDesktop<void>('desktop_set_language', { labels }),
  updateTray: (state: { running: boolean; label: string; status: string }) =>
    invokeDesktop<void>('tray_update', state),
};
export type GitTargetSupport = {
  /** Desktop folder picker for a local Git repository (sandbox URIs are not filesystem paths on mobile). */
  pickFolder?: () => Promise<string | null>;
  /** Direct SSH / credential-helper Git endpoints are enabled on desktop builds. */
  customUrl: boolean;
};
export type Platform = {
  git?: ReturnType<typeof createNativeGit>;
  gitTargets?: GitTargetSupport;
  /** Desktop terminal readiness for the bundled `lifelog` CLI. */
  cliLink?: CliLinkPort;
  kind: 'web' | 'desktop' | 'harmonyos' | 'android' | 'ios';
  workspace: WorkspaceStore;
  archives: ArchiveFiles;
  /** Optional host-provided archive staging (defaults to IndexedDB in webviews). */
  stageArchive?: () => Promise<import('../archive-backup.ts').ArchiveStage>;
  credentials: CredentialPort;
  observeWorkspace: typeof observeWorkspace;
  temporaryTimers: typeof temporaryTimers;
  reminderTransaction: typeof reminderTransaction;
  syncCache: typeof syncCache;
  prepare(): void;
  lifecycle: ReturnType<typeof createLifecycle>;
  notifications: typeof webNotifications;
  host?: typeof desktopHost;
  navigation?: NativeNavigation;
  quickEntry?: QuickEntryPort;
  updates?: AppUpdates;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  openExternal?: (url: string) => Promise<void>;
  importFile?: () => Promise<string | null>;
  exportFile(name: string, contents: string, type?: string): Promise<void>;
  syncLock: {
    supported(): boolean;
    run<T>(work: (lock: object | null) => Promise<T>): Promise<T>;
  };
};
let updateWatcher: ReturnType<typeof watchServiceWorkerUpdates> | null = null;
let updateReady = false;
const updateListeners = new Set<(ready: boolean) => void>();
const web: Platform = {
  kind: 'web',
  fetch: (url, init) => fetch(url, init),
  workspace: webStore,
  archives: webArchives,
  credentials: webCredentials,
  observeWorkspace,
  temporaryTimers,
  reminderTransaction,
  syncCache,
  prepare() {
    if (
      updateWatcher ||
      !('serviceWorker' in navigator) ||
      location.hostname === 'localhost'
    )
      return;
    updateWatcher = watchServiceWorkerUpdates({
      container: navigator.serviceWorker,
      url: new URL('sw.js', document.baseURI).href,
      reload: () => location.reload(),
      canReload: () => !hasUnsavedChanges(window),
      // A manual reload already asks for fresh code; if a new worker finishes
      // installing and nothing is unsaved, switch without a second prompt.
      shouldAutoApply: () =>
        (
          performance.getEntriesByType?.('navigation')[0] as
            | PerformanceNavigationTiming
            | undefined
        )?.type === 'reload',
      onChange: (ready) => {
        updateReady = ready;
        for (const listener of updateListeners) listener(ready);
      },
      // Long-lived tabs rarely navigate, so also check when returning to one.
      subscribeVisible: (listener) => {
        const onVisible = () => {
          if (document.visibilityState === 'visible') listener();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () =>
          document.removeEventListener('visibilitychange', onVisible);
      },
    });
  },
  updates: {
    subscribe(listener) {
      updateListeners.add(listener);
      if (updateReady) listener(true);
      return () => {
        updateListeners.delete(listener);
      };
    },
    apply() {
      updateWatcher?.apply();
    },
  },
  lifecycle: createLifecycle(false),
  notifications: webNotifications,
  async exportFile(name, contents, type = 'application/json') {
    const url = URL.createObjectURL(new Blob([contents], { type }));
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  },
  syncLock: {
    supported: () => typeof navigator !== 'undefined' && !!navigator.locks,
    async run(work) {
      if (!web.syncLock.supported())
        throw new SyncError('sync.lockUnsupported', 'blocked');
      return navigator.locks.request(
        'timeflow-github-sync',
        { mode: 'exclusive', ifAvailable: true },
        work,
      );
    },
  },
};
const native: Platform = {
  kind: 'desktop',
  git: createNativeGit(invokeDesktop),
  cliLink: desktopCliLink,
  gitTargets: {
    pickFolder: () => invokeDesktop<string | null>('pick_git_folder'),
    customUrl: true,
  },
  get quickEntry() {
    return typeof navigator !== 'undefined' &&
      /Macintosh|Mac OS X/.test(navigator.userAgent)
      ? desktopWidgets
      : undefined;
  },
  fetch: (url, init) => fetch(url, init),
  workspace: nativeStore,
  archives: nativeArchives(invokeDesktop, false),
  credentials: nativeCredentials,
  host: desktopHost,
  observeWorkspace,
  temporaryTimers,
  reminderTransaction,
  syncCache,
  prepare() {},
  lifecycle: createLifecycle(true, onDesktopEvent),
  notifications: nativeNotifications,
  exportFile: (name, contents) =>
    invokeDesktop('export_file', { name, contents }),
  syncLock: {
    supported: () => true,
    async run(work) {
      let token: string;
      try {
        token = await invokeDesktop<string>('sync_acquire');
      } catch {
        throw new SyncError('sync.nativeBusy', 'busy', 2000);
      }
      try {
        return await work({});
      } finally {
        await invokeDesktop('sync_release', { token });
      }
    },
  },
};
// Headless CLI hosts explicitly install their shared-backend platform.
let override: Platform | undefined;
export function installPlatform(platform: Platform) {
  override = platform;
}
// Only selection reads the host marker. Importing this module is SSR-safe.
export function getPlatform(): Platform {
  if (override) return override;
  const mobile = mobileKind();
  if (mobile === 'android') return androidPlatform;
  if (mobile === 'ios') return iosPlatform;
  return isHarmonyOS() ? harmonyPlatform : isDesktop() ? native : web;
}
