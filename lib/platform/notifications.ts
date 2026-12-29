import { AppError } from '../errors.ts';
import { invokeDesktop, onDesktopEvent } from './native-bridge.ts';
import type {
  SystemReminder,
  SystemReminderResult,
} from '../reminder-scheduler.ts';
import type { NativeReminderAction } from '../reminder-actions.ts';
export type NotificationPort = {
  scheduling: boolean;
  precision?: {
    get(): Promise<'standard' | 'precise'>;
    set(mode: 'standard' | 'precise'): Promise<void>;
    diagnostics(): Promise<string>;
  };
  enhanced?: {
    get(): Promise<boolean>;
    set(value: boolean): Promise<void>;
  };
  actions?: {
    read(): Promise<NativeReminderAction[]>;
    acknowledge(ids: string[]): Promise<void>;
  };
  authorize(): Promise<void>;
  clearDelivered?(): Promise<void>;
  openSettings?: () => Promise<void>;
  send(title: string, body: string, onOpen?: () => void): Promise<void>;
  testScheduled?(title: string, body: string): Promise<void>;
  reconcile(
    items: SystemReminder[],
    retain: SystemReminder[],
    enabled?: boolean,
    workspaceId?: string,
  ): Promise<SystemReminderResult>;
  onOpen(open: () => void, onError: (error: unknown) => void): () => void;
};
let lastReminder: Notification | undefined;
export const webNotifications: NotificationPort = {
  scheduling: false,
  async authorize() {
    if (!('Notification' in window))
      throw new AppError('notification.unsupported');
    if ((await Notification.requestPermission()) !== 'granted')
      throw new AppError('notification.denied');
  },
  async clearDelivered() {
    lastReminder?.close?.();
    lastReminder = undefined;
    const registration = await navigator.serviceWorker?.getRegistration();
    const reminders = await registration?.getNotifications?.({
      tag: 'timeflow-reminder',
    });
    for (const notification of reminders || []) notification.close();
  },
  async send(title, body, onOpen) {
    if (!('Notification' in window) || Notification.permission !== 'granted')
      throw new AppError('notification.unavailable');
    const registration =
      'serviceWorker' in navigator
        ? await navigator.serviceWorker.getRegistration()
        : undefined;
    if (registration)
      await registration.showNotification(title, {
        body,
        tag: 'timeflow-reminder',
      });
    else {
      const notification = new Notification(title, {
        body,
        tag: 'timeflow-reminder',
      });
      lastReminder = notification;
      notification.onclick = () => {
        window.focus();
        onOpen?.();
        notification.close();
      };
    }
  },
  async reconcile() {
    return { supported: false };
  },
  onOpen(open) {
    const receive = (event: MessageEvent) => {
      if (event.data?.type === 'timeflow-open-reminders') open();
    };
    navigator.serviceWorker?.addEventListener('message', receive);
    return () =>
      navigator.serviceWorker?.removeEventListener('message', receive);
  },
};
export const nativeNotifications: NotificationPort = {
  scheduling: true,
  async authorize() {
    const status = await invokeDesktop<SystemReminderResult>(
      'reminder_system_status',
      { authorize: true },
    );
    if (status.error) throw new Error(status.error);
    if (status.supported) {
      if (!status.authorized) throw new AppError('notification.denied');
    } else {
      const { isPermissionGranted, requestPermission } =
        await import('@tauri-apps/plugin-notification');
      if (
        !(await isPermissionGranted()) &&
        (await requestPermission()) !== 'granted'
      )
        throw new AppError('notification.denied');
    }
  },
  send: (title, body) => invokeDesktop('send_reminder', { title, body }),
  reconcile: (items, retain) =>
    invokeDesktop('reminder_system_reconcile', { items, retain }),
  onOpen(open, onError) {
    let disposed = false;
    let stop: (() => void) | undefined;
    const take = async () => {
      if (disposed) return;
      if (
        (await invokeDesktop<boolean>('reminder_take_open_request')) &&
        !disposed
      )
        open();
    };
    void onDesktopEvent('desktop-open-reminders', () => {
      void take().catch((error) => {
        if (!disposed) onError(error);
      });
    })
      .then(async (cleanup) => {
        if (disposed) cleanup();
        else {
          stop = cleanup;
          await take();
        }
      })
      .catch((error) => {
        if (!disposed) onError(error);
      });
    return () => {
      disposed = true;
      stop?.();
    };
  },
};
