import { AppError, isErrorCode } from '../errors.ts';
import type { SystemReminderResult } from '../reminder-scheduler.ts';
import { invokeHarmony } from './harmony-bridge.ts';
import type { NotificationPort } from './notifications.ts';
type HarmonyReminderResult = SystemReminderResult & { nativeCode?: number };

export const harmonyNotifications: NotificationPort = {
  scheduling: true,
  async authorize() {
    const result = await invokeHarmony<HarmonyReminderResult>(
      'reminder_system_status',
      { authorize: true },
    );
    if (!result.authorized) throw new AppError('notification.denied');
  },
  send: (title, body) => invokeHarmony('send_reminder', { title, body }),
  async testScheduled(title, body) {
    const result = await invokeHarmony<HarmonyReminderResult>(
      'test_scheduled_reminder',
      { title, body },
    );
    if (result.error)
      throw typeof result.nativeCode === 'number' &&
        Number.isFinite(result.nativeCode)
        ? new AppError('notification.scheduleCode', { code: result.nativeCode })
        : new AppError(
            isErrorCode(result.error) ? result.error : 'notification.schedule',
          );
  },
  async reconcile(items, retain, enabled = true) {
    const result = await invokeHarmony<HarmonyReminderResult>(
      'reminder_system_reconcile',
      { items, retain, enabled },
    );
    if (result.error) {
      result.error =
        typeof result.nativeCode === 'number' &&
        Number.isFinite(result.nativeCode)
          ? new AppError('notification.scheduleCode', {
              code: result.nativeCode,
            }).message
          : new AppError(
              isErrorCode(result.error)
                ? result.error
                : 'notification.schedule',
            ).message;
    }
    return result;
  },
  onOpen(open, onError) {
    let disposed = false;
    const take = () => {
      void invokeHarmony<boolean>('reminder_open_request')
        .then(async (pending) => {
          if (pending && !disposed) {
            open();
            await invokeHarmony('reminder_ack_open_request');
          }
        })
        .catch((error) => {
          if (!disposed) onError(error);
        });
    };
    window.addEventListener('timeflow-open-reminders', take);
    take();
    return () => {
      disposed = true;
      window.removeEventListener('timeflow-open-reminders', take);
    };
  },
};
