import { run, runInline, type Operation } from './operation.ts';
import {
  allowsNotification,
  type ReminderChannels,
} from './reminder-policy.ts';
import type { DisplayPrivacy } from './display-privacy.ts';
import type { OvertimeSettings } from './overtime.ts';
import { reviewReminders } from './review-reminders.ts';
import { goalRemindersProgram } from './goal-reminders.ts';
import {
  habitIndex,
  habitDay,
  progressProgram,
  habitPeriod,
  habitWeek,
} from './habit-progress.ts';
import {
  dateKey,
  shiftDate,
  systemZone,
  type Workspace,
  type Conflict,
} from './core.ts';
import { expandedPlans, recurringInstant } from './recurrence.ts';
import { taskReminderTime } from './task-time.ts';
export type ReminderItem = {
  key: string;
  planId: string;
  entryId?: string;
  taskId?: string;
  habitId?: string;
  seriesId?: string;
  title: string;
  due: number;
  startsAt: number;
  basis?:
    | 'planned'
    | 'deadline'
    | 'custom'
    | 'schedule'
    | 'habit'
    | 'goal'
    | 'overtime'
    | 'review'
    | 'limit';
  reviewDate?: string;
  sharedSchedule?: boolean;
  allDayDate?: string;
};
export type ReminderReceipt = {
  handledAt?: number;
  dismissed?: boolean;
  snoozedUntil?: number;
  notifiedFor?: number;
  // Accepted by the OS, not proof that a banner was seen. Retained after its
  // due time so reopening/waking does not also send the runtime notification.
  scheduledFor?: number;
  scheduledPrivacy?: DisplayPrivacy;
  delivery?: { token: string; due: number; expiresAt: number };
  retryAt?: number;
};
export type ClaimedReminder = ReminderItem & {
  claimToken: string;
  deliveryFor: number;
};
export const DELIVERY_LEASE_MS = 120000;
export const DELIVERY_RETRY_MS = 60000;
export type ReminderLedger = {
  privacy?: DisplayPrivacy;
  channels?: ReminderChannels;
  overtime?: OvertimeSettings;
  enabled: boolean;
  receipts: Record<string, ReminderReceipt>;
};
export function* reminderItemsProgram(
  w: Workspace,
  now: number,
  zone: string,
  conflicts: Conflict[] = [],
  deviceZone = systemZone(),
  includeReview = false,
): Operation<ReminderItem[]> {
  const today = dateKey(now, zone);
  // A reminder may precede its plan by up to seven days.
  // Keep saved exceptions (including reminders added to one occurrence), but
  // do not generate weeks of occurrences for series without a reminder.
  const blockedTasks = new Set(
    conflicts.filter((c) => c.collection === 'tasks').map((c) => c.entityId),
  );
  const tasks = new Map(w.tasks.map((t) => [t.id, t]));
  const taskItems: ReminderItem[] = w.tasks.flatMap((t) => {
    const timing = taskReminderTime(t);
    if (
      !timing ||
      blockedTasks.has(t.id) ||
      timing.due < now - 30 * 86400000 ||
      timing.due > now + 8 * 86400000
    )
      return [];
    return [
      {
        key: `task:${t.id}:${timing.due}`,
        taskId: t.id,
        planId: '',
        title: t.title,
        ...timing,
        basis: t.reminder!.basis,
      },
    ];
  });
  const taskTimes = new Map<string, ReminderItem | null>(
    taskItems.map((item) => [[item.taskId, item.due].join(':'), item]),
  );
  const planItems = expandedPlans(
    w,
    shiftDate(today, -31),
    shiftDate(today, 16),
    zone,
    (series) => !!series.reminder,
  ).flatMap((p) => {
    if (
      !p.reminder ||
      p.outcome ||
      p.deletedAt ||
      (p.taskId &&
        (tasks.get(p.taskId)?.completedAt ||
          tasks.get(p.taskId)?.deletedAt ||
          blockedTasks.has(p.taskId))) ||
      conflicts.some(
        (c) =>
          (c.collection === 'plans' && c.entityId === p.id) ||
          (c.collection === 'planSeries' &&
            c.entityId === p.occurrence?.seriesId),
      )
    )
      return [];
    const start =
      p.schedule.kind === 'timed'
        ? p.schedule.start
        : recurringInstant(
            p.schedule.startDate + 'T09:00',
            p.reminder.timeZone,
          );
    if (!start) return [];
    const startsAt = Date.parse(start),
      due = startsAt - p.reminder.minutesBefore * 60000;
    // A linked block and its task can share an explicit reminder time.
    // Submit one system notification for that task/time pair.
    if (p.taskId) {
      const key = [p.taskId, due].join(':');
      if (taskTimes.has(key)) {
        const shared = taskTimes.get(key);
        if (shared) shared.sharedSchedule = true;
        return [];
      }
      taskTimes.set(key, null);
    }
    return [
      {
        // Keep acknowledgement/snooze identity when a point becomes a block.
        key:
          p.extensions.taskSchedule && p.taskId
            ? `task:${p.taskId}:${due}`
            : `${p.id}:${due}`,
        planId: p.id,
        ...(p.taskId ? { taskId: p.taskId } : {}),
        ...(p.occurrence ? { seriesId: p.occurrence.seriesId } : {}),
        title: p.title,
        due,
        startsAt,
        basis: 'schedule' as const,
        ...(p.schedule.kind === 'all-day'
          ? { allDayDate: p.schedule.startDate }
          : {}),
      },
    ];
  });
  const habitItems: ReminderItem[] = [];
  const activeHabits = (w.habits || []).filter(
    (h) => h.reminder && !h.archivedAt && !h.deletedAt,
  );
  const zones = new Set(
    activeHabits.map((h) =>
      h.reminder!.mode === 'fixed' ? h.reminder!.timeZone : deviceZone,
    ),
  );
  for (const habitZone of zones) {
    const day = dateKey(now, habitZone),
      end = shiftDate(day, 8);
    const index = yield* progressProgram(
      habitIndex(w, habitWeek(day), shiftDate(end, 6), conflicts),
      activeHabits,
      day,
      end,
    );
    for (const h of activeHabits) {
      if (
        (h.reminder!.mode === 'fixed' ? h.reminder!.timeZone : deviceZone) !==
          habitZone ||
        index.blocked.has(h.id)
      )
        continue;
      for (let date = day; date <= end; date = shiftDate(date, 1)) {
        const progress = habitDay(h, date, index);
        if (
          !progress.due ||
          progress.skipped ||
          (progress.goal?.period === 'week'
            ? habitPeriod(h, date, index).complete ||
              (progress.goal.daysPerWeek !== null && progress.complete)
            : progress.complete)
        )
          continue;
        const at = recurringInstant(`${date}T${h.reminder!.time}`, habitZone);
        if (!at) continue;
        const due = Date.parse(at);
        habitItems.push({
          key: `habit:${h.id}:${due}`,
          habitId: h.id,
          planId: '',
          title: h.name,
          due,
          startsAt: due,
          basis: 'habit',
        });
      }
    }
  }
  return [
    ...planItems,
    ...taskItems,
    ...habitItems,
    ...(yield* goalRemindersProgram(w, now, zone, conflicts)),
    ...(includeReview ? reviewReminders(w, now, zone, conflicts) : []),
  ].sort((a, b) => a.due - b.due || a.key.localeCompare(b.key));
}
export const reminderItems = (
  ...args: Parameters<typeof reminderItemsProgram>
) => runInline(reminderItemsProgram(...args));
export const loadReminderItems = (
  ...args: Parameters<typeof reminderItemsProgram>
) => run(reminderItemsProgram(...args));
export function pendingReminders(
  items: ReminderItem[],
  ledger: ReminderLedger,
  now: number,
) {
  return items.filter(
    (r) =>
      !ledger.receipts[r.key]?.dismissed &&
      (ledger.receipts[r.key]?.snoozedUntil || r.due) <= now,
  );
}
export type PendingReminderGroup = {
  item: ReminderItem;
  items: ReminderItem[];
};
/** Collapse unhandled occurrences of one repeating series into a single row
 * represented by its latest occurrence, keeping every key for bulk handling. */
export function groupPendingReminders(
  items: ReminderItem[],
): PendingReminderGroup[] {
  const groups: PendingReminderGroup[] = [];
  const bySeries = new Map<string, PendingReminderGroup>();
  for (const item of items) {
    if (!item.seriesId) {
      groups.push({ item, items: [item] });
      continue;
    }
    const existing = bySeries.get(item.seriesId);
    if (!existing) {
      const group = { item, items: [item] };
      bySeries.set(item.seriesId, group);
      groups.push(group);
      continue;
    }
    existing.items.push(item);
    if (item.due >= existing.item.due) existing.item = item;
  }
  return groups;
}
export function claimNotifications(
  items: ReminderItem[],
  ledger: ReminderLedger,
  now: number,
): ClaimedReminder[] {
  if (!ledger.enabled) return [];
  const due = pendingReminders(items, ledger, now).filter((r) => {
    const receipt = ledger.receipts[r.key];
    const target = receipt?.snoozedUntil || r.due;
    return (
      allowsNotification(ledger, r) &&
      receipt?.notifiedFor !== target &&
      receipt?.scheduledFor !== target &&
      (receipt?.retryAt || 0) <= now &&
      !(receipt?.delivery?.due === target && receipt.delivery.expiresAt > now)
    );
  });
  return due.map((item) => {
    const receipt = (ledger.receipts[item.key] ||= {});
    const deliveryFor = receipt.snoozedUntil || item.due;
    const claimToken = crypto.randomUUID();
    receipt.delivery = {
      token: claimToken,
      due: deliveryFor,
      expiresAt: now + DELIVERY_LEASE_MS,
    };
    return { ...item, claimToken, deliveryFor };
  });
}

export function ownsNotification(
  item: ClaimedReminder,
  ledger: ReminderLedger,
  now: number,
) {
  const receipt = ledger.receipts[item.key];
  return (
    allowsNotification(ledger, item) &&
    !receipt?.dismissed &&
    receipt?.delivery?.token === item.claimToken &&
    receipt.delivery.expiresAt > now &&
    (receipt.snoozedUntil || item.due) === item.deliveryFor
  );
}

export function settleNotifications(
  items: ClaimedReminder[],
  ledger: ReminderLedger,
  now: number,
  outcome: 'delivered' | 'failed' | 'cancelled',
) {
  for (const item of items) {
    const receipt = ledger.receipts[item.key];
    if (receipt?.delivery?.token !== item.claimToken) continue;
    delete receipt.delivery;
    if (outcome === 'delivered') receipt.notifiedFor = item.deliveryFor;
    // A snooze/dismiss while sending must not acquire the failed attempt's retry.
    if (
      outcome === 'failed' &&
      !receipt.dismissed &&
      (receipt.snoozedUntil || item.due) === item.deliveryFor
    )
      receipt.retryAt = now + DELIVERY_RETRY_MS;
    else delete receipt.retryAt;
  }
}
