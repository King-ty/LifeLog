import { createNativeGit } from './native-git.ts';
import { nativeArchives } from './archive-files.ts';
import type { NativeReminderAction } from '../reminder-actions.ts';
import { AppError, isErrorCode, errorText } from '../errors.ts';
import { SyncError } from '../sync-error.ts';
import type { SystemReminderResult } from '../reminder-scheduler.ts';
import type { Platform } from './index.ts';
import { createNativeStore, type NativeInvoke } from './native-store.ts';
import { createNativeCredentials } from './credentials.ts';
import { createNativeNavigation } from './navigation.ts';
import { createLifecycle } from './lifecycle.ts';
import { createHarmonyNetwork } from './harmony-network.ts';
import { observeWorkspace } from './workspace-events.ts';
import { temporaryTimers } from './temporary-timers.ts';
import { reminderTransaction } from './reminder-store.ts';
import { syncCache } from './sync-cache.ts';
import { invokeDesktop } from './native-bridge.ts';
import { createQuickEntry } from './quick-entry.ts';

export function mobileKind(): 'android' | 'ios' | undefined {
  if (typeof document === 'undefined') return;
  const kind = document
    .querySelector?.('meta[name="timeflow-platform"]')
    ?.getAttribute('content');
  return kind === 'android' || kind === 'ios' ? kind : undefined;
}

// Native storage reports lock contention as a sentence (shared with the CLI).
// Surface it as a stable code instead of the generic mobile failure.
const STORAGE_LOCK_MESSAGE =
  '工作区正在写入，请稍后重试；若为无 PID 的残留锁，请确认无任务后移除 .timeflow-local/write.lock';

export function createMobilePlatform(
  kind: 'android' | 'ios',
  invoke: NativeInvoke = invokeDesktop,
): Platform {
  const rawInvoke = invoke;
  invoke = async <T>(
    command: string,
    args?: Record<string, unknown>,
  ): Promise<T> => {
    try {
      return await rawInvoke<T>(command, args);
    } catch (error) {
      if (isErrorCode(error)) throw new AppError(error);
      if (error === STORAGE_LOCK_MESSAGE) throw new AppError('storage.locked');
      throw new AppError('mobile.operation');
    }
  };
  const operation = <T>(name: string, payload: Record<string, unknown> = {}) =>
    invoke<T>('mobile_operation', { operation: name, payload });
  const lifecycle = createLifecycle(false);
  const network = createHarmonyNetwork(
    async () => (await operation<{ value: boolean | null }>('network')).value,
  );
  let prepared: Window | undefined;
  let suspended = false;
  const platform: Platform = {
    kind,
    git: createNativeGit(invoke),
    quickEntry: createQuickEntry(operation),
    workspace: createNativeStore(invoke, true, true),
    archives: nativeArchives(invoke, true),
    credentials: createNativeCredentials(invoke, true),
    navigation: createNativeNavigation(() => operation<void>('background')),
    observeWorkspace,
    temporaryTimers,
    reminderTransaction,
    syncCache,
    prepare() {
      if (prepared !== window) {
        prepared = window;
        suspended = false;
        window.addEventListener('pagehide', () => {
          suspended = true;
        });
        window.addEventListener('pageshow', () => {
          suspended = false;
        });
        network.prepare(window);
      }
    },
    lifecycle: {
      ...lifecycle,
      online: network.online,
      active: () => !suspended && lifecycle.active(),
      subscribe(wake, onError) {
        const stop = lifecycle.subscribe(wake, onError);
        const stopNetwork = network.subscribe(wake);
        return () => {
          stop();
          stopNetwork();
        };
      },
    },
    fetch: (url, init) => fetch(url, init),
    openExternal: (url) => invoke<void>('open_external', { url }),
    importFile: () => invoke<string | null>('import_file'),
    exportFile: (name, contents) =>
      invoke<void>('export_file', { name, contents }),
    notifications: {
      scheduling: true,
      ...(kind === 'android'
        ? {
            async openSettings() {
              await operation('notificationSettings');
            },
            enhanced: {
              async get() {
                return (await operation<{ value: boolean }>('reminderEnhanced'))
                  .value;
              },
              async set(value: boolean) {
                const result = await operation<{ value: boolean }>(
                  'reminderEnhanced',
                  { value },
                );
                if (result.value !== value)
                  throw new AppError('notification.unavailable');
              },
            },
            actions: {
              async read() {
                return (
                  await operation<{ actions: NativeReminderAction[] }>(
                    'reminderActions',
                  )
                ).actions;
              },
              async acknowledge(ids: string[]) {
                await operation('reminderActionsAck', { ids });
              },
            },
            precision: {
              async get() {
                const result = await operation<{
                  value: 'standard' | 'precise';
                }>('reminderMode');
                if (!['standard', 'precise'].includes(result.value))
                  throw new AppError('notification.unavailable');
                return result.value;
              },
              async set(value: 'standard' | 'precise') {
                const result = await operation<{ value: string }>(
                  'reminderMode',
                  { value },
                );
                if (result.value !== value)
                  throw new AppError('notification.unavailable');
              },
              async diagnostics() {
                return JSON.stringify(
                  await operation('reminderDiagnostics'),
                  null,
                  2,
                );
              },
            },
          }
        : {}),
      async authorize() {
        const result = await operation<
          SystemReminderResult & { exactAllowed?: boolean }
        >('authorize');
        if (result.exactAllowed === false)
          throw new AppError('notification.exactAlarm');
        if (!result.authorized) throw new AppError('notification.denied');
      },
      async send(title, body) {
        const result = await operation<{ error?: string }>('send', {
          title,
          body,
        });
        if (result.error) throw new AppError('notification.unavailable');
      },
      async reconcile(items, retain, _enabled, workspaceId) {
        const result = await operation<SystemReminderResult>('reconcile', {
          items,
          retain,
          ...(workspaceId ? { workspaceId } : {}),
        });
        return {
          ...result,
          ...(result.error
            ? { error: errorText('notification.unavailable') }
            : {}),
        };
      },
      onOpen(open, onError) {
        let disposed = false;
        const take = () => {
          void operation<{ value: boolean }>('takeOpen')
            .then((result) => {
              if (result.value && !disposed) open();
            })
            .catch((error) => {
              if (!disposed) onError(error);
            });
        };
        window.addEventListener('timeflow-open-reminders', take);
        window.addEventListener('pageshow', take);
        take();
        return () => {
          disposed = true;
          window.removeEventListener('timeflow-open-reminders', take);
          window.removeEventListener('pageshow', take);
        };
      },
    },
    syncLock: {
      supported: () => true,
      async run(work) {
        let token: string;
        try {
          token = await invoke<string>('sync_acquire');
        } catch {
          throw new SyncError('sync.nativeBusy', 'busy', 2000);
        }
        try {
          return await work({});
        } finally {
          await invoke('sync_release', { token });
        }
      },
    },
  };
  return platform;
}

export const androidPlatform = createMobilePlatform('android');
export const iosPlatform = createMobilePlatform('ios');
