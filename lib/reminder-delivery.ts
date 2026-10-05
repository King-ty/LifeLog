import {
  claimNotifications,
  ownsNotification,
  settleNotifications,
  type ReminderItem,
  type ReminderLedger,
} from './reminders.ts';

export type ReminderTransaction = <T>(
  fn: (ledger: ReminderLedger) => T,
) => Promise<T>;

// Claims survive renderer termination and expire; success is recorded only after
// the notification API accepts the request. A crash between send and ack can
// still repeat a notification, but never silently consumes an unsent reminder.
export async function deliverReminders(options: {
  transact: ReminderTransaction;
  currentItems: () => ReminderItem[];
  active: () => boolean;
  send: (items: ReminderItem[]) => Promise<void>;
  now?: () => number;
}) {
  const { transact, currentItems, active, send } = options;
  const now = options.now || Date.now;
  if (!active()) return;
  const claimed = await transact((l) =>
    claimNotifications(currentItems(), l, now()),
  );
  if (!claimed.length) return;
  const valid = await transact((l) => {
    const items = new Map(currentItems().map((item) => [item.key, item]));
    return active()
      ? claimed.filter((r) => items.has(r.key) && ownsNotification(r, l, now()))
      : [];
  });
  await transact((l) =>
    settleNotifications(
      claimed.filter((r) => !valid.includes(r)),
      l,
      now(),
      'cancelled',
    ),
  );
  if (!valid.length) return;
  try {
    if (!active()) {
      await transact((l) => settleNotifications(valid, l, now(), 'cancelled'));
      return;
    }
    await send(
      valid.map((r) => currentItems().find((i) => i.key === r.key) || r),
    );
  } catch (error) {
    await transact((l) => settleNotifications(valid, l, now(), 'failed'));
    throw error;
  }
  await transact((l) => settleNotifications(valid, l, now(), 'delivered'));
  return true;
}
