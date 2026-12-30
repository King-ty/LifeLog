import { allowsNotification } from './reminder-policy.ts';
import { displayPrivacy } from './display-privacy.ts';
import { notificationText } from './reminder-presentation.ts';
import type { Locale } from './i18n/locale.ts';
import type { ReminderTransaction } from './reminder-delivery.ts';
import type { ReminderItem, ReminderLedger } from './reminders.ts';

export type SystemReminder = {
  key: string;
  title: string;
  body: string;
  due: number;
  taskId?: string;
};
export type SystemReminderResult = {
  supported: boolean;
  authorized?: boolean;
  accepted?: string[];
  error?: string;
  pendingActions?: boolean;
};
export type ScheduleStatus = SystemReminderResult & {
  queued: number;
  remaining: number;
  through?: number;
};

export function scheduledCandidates(
  items: ReminderItem[],
  ledger: ReminderLedger,
  now: number,
  zone: string,
  locale: Locale = 'zh-CN',
): SystemReminder[] {
  if (!ledger.enabled) return [];
  return items
    .flatMap((item) => {
      if (!allowsNotification(ledger, item)) return [];
      const receipt = ledger.receipts[item.key];
      const due = receipt?.snoozedUntil || item.due;
      if (receipt?.dismissed || due <= now || receipt?.notifiedFor === due)
        return [];
      return [
        {
          key: item.key,
          ...(item.taskId && displayPrivacy(ledger.privacy) !== 'private'
            ? { taskId: item.taskId }
            : {}),
          ...notificationText([item], zone, locale, ledger.privacy),
          due,
        },
      ];
    })
    .sort((a, b) => a.due - b.due || a.key.localeCompare(b.key));
}

export async function scheduleReminders(options: {
  transact: ReminderTransaction;
  currentItems: () => ReminderItem[];
  active: () => boolean;
  reconcile: (
    items: SystemReminder[],
    retain: SystemReminder[],
    enabled: boolean,
  ) => Promise<SystemReminderResult>;
  now?: () => number;
  zone: string;
  locale?: Locale;
}): Promise<ScheduleStatus | undefined> {
  if (!options.active()) return;
  const now = options.now || Date.now;
  const before = now();
  const { candidates, enabled, retain, privacy } = await options.transact(
    (ledger) => {
      // Pending and previously handed-off items must see the same policy,
      // even if a second tab toggles a channel during reconciliation.
      const items = options.currentItems();
      const candidates = scheduledCandidates(
        items,
        ledger,
        before,
        options.zone,
        options.locale,
      );
      const privacy = displayPrivacy(ledger.privacy);
      const retain = items.flatMap((item) => {
        const receipt = ledger.receipts[item.key];
        const due = receipt?.snoozedUntil || item.due;
        return allowsNotification(ledger, item) &&
          !receipt?.dismissed &&
          receipt?.scheduledFor === due &&
          displayPrivacy(receipt.scheduledPrivacy) === privacy &&
          due <= before
          ? [
              {
                key: item.key,
                due,
                title: privacy === 'full' ? item.title : 'LifeLog',
                body: '',
              },
            ]
          : [];
      });
      return { candidates, enabled: ledger.enabled, retain, privacy };
    },
  );
  if (!options.active()) return;
  const selected = candidates.slice(0, 60);
  const result = await options.reconcile(selected, retain, enabled);
  if (!result.supported)
    return { ...result, queued: 0, remaining: candidates.length };
  if (result.pendingActions)
    return { ...result, queued: 0, remaining: candidates.length };
  // Persist even if the view changed while the system was accepting requests.
  // The next serialized pass reconciles the newer state/cancels obsolete IDs.
  const accepted = new Set(result.accepted || []);
  await options.transact((ledger) => {
    for (const [key, receipt] of Object.entries(ledger.receipts)) {
      // Do not revoke a past OS handoff: it may already have appeared while
      // the app was closed. Clearing it would duplicate on wake/relaunch.
      if ((receipt.scheduledFor || 0) > before && !accepted.has(key))
        delete receipt.scheduledFor;
    }
    for (const item of selected) {
      if (accepted.has(item.key)) {
        const receipt = (ledger.receipts[item.key] ||= {});
        receipt.scheduledFor = item.due;
        if (privacy === 'full') delete receipt.scheduledPrivacy;
        else receipt.scheduledPrivacy = privacy;
      }
    }
  });
  const queued = selected.filter((i) => accepted.has(i.key));
  return {
    ...result,
    queued: queued.length,
    remaining: candidates.length - queued.length,
    through: queued.at(-1)?.due,
  };
}

// A change during an in-flight native call must run afterwards, otherwise an
// older response can reintroduce a reminder just cancelled by a newer request.
export function serialReminderRunner<T = unknown>() {
  type Waiter = {
    resolve: (value: T) => void;
    reject: (error: unknown) => void;
  };
  let running = false;
  let next: (() => Promise<T>) | undefined;
  let waiters: Waiter[] = [];
  async function pump() {
    running = true;
    while (next) {
      const work = next;
      const batch = waiters;
      next = undefined;
      waiters = [];
      try {
        const value = await work();
        batch.forEach((w) => w.resolve(value));
      } catch (error) {
        batch.forEach((w) => w.reject(error));
      }
    }
    running = false;
  }
  return (work: () => Promise<T>): Promise<T> => {
    // Every work function reads the latest workspace. Coalesce bursts of edits
    // and heartbeats instead of building a backlog behind a slow OS callback.
    next = work;
    const result = new Promise<T>((resolve, reject) =>
      waiters.push({ resolve, reject }),
    );
    if (!running) void pump();
    return result;
  };
}

let beforeQuit: (() => Promise<unknown>) | undefined;
export function registerReminderFlush(flush: () => Promise<unknown>) {
  beforeQuit = flush;
  return () => {
    if (beforeQuit === flush) beforeQuit = undefined;
  };
}
export async function flushRemindersBeforeQuit() {
  // Failure remains visible in the reminder center; it must not trap the user
  // in the app when notifications are denied or the OS service is unavailable.
  await beforeQuit?.().catch(() => undefined);
}
