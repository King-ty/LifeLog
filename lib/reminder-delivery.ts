import { displayPrivacy, type DisplayPrivacy } from './display-privacy.ts';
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
  send: (items: ReminderItem[], privacy: DisplayPrivacy) => Promise<void>;
  now?: () => number;
}) {
  const { transact, currentItems, active, send } = options;
  const now = options.now || Date.now;
  if (!active()) return;
  const claimed = await transact((l) =>
    claimNotifications(currentItems(), l, now()),
  );
  if (!claimed.length) return;
  const { valid, privacy } = await transact((l) => {
    const items = new Map(currentItems().map((item) => [item.key, item]));
    const accepted = active()
      ? claimed.filter((r) => {
          const live = items.get(r.key);
          return live && ownsNotification({ ...r, ...live }, l, now());
        })
      : [];
    const keys = new Set(accepted.map((i) => i.key));
    settleNotifications(
      claimed.filter((r) => !keys.has(r.key)),
      l,
      now(),
      'cancelled',
    );
    return { valid: accepted, privacy: displayPrivacy(l.privacy) };
  });
  if (!valid.length) return;
  try {
    const latest = new Map(currentItems().map((i) => [i.key, i]));
    const rows = valid.flatMap((r) => latest.get(r.key) || []);
    if (!active() || rows.length !== valid.length) {
      await transact((l) => settleNotifications(valid, l, now(), 'cancelled'));
      return;
    }
    await send(rows, privacy);
  } catch (error) {
    await transact((l) => settleNotifications(valid, l, now(), 'failed'));
    throw error;
  }
  await transact((l) => settleNotifications(valid, l, now(), 'delivered'));
  return true;
}
