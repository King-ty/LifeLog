import type { ReminderItem, ReminderLedger } from './reminders.ts';

export const channels = [
  'schedule',
  'task',
  'habit',
  'goal',
  'review',
  'overtime',
] as const;
export type ReminderChannel = (typeof channels)[number];
export type ReminderChannels = Partial<Record<ReminderChannel, boolean>>;

// A legacy ledger already has permission and delivery receipts. Preserve
// existing reminder kinds and keep new proactive prompts opt-in.
export function channelEnabled(
  settings: ReminderChannels | undefined,
  channel: ReminderChannel,
) {
  const value = settings?.[channel];
  return typeof value === 'boolean'
    ? value
    : channel !== 'review' && channel !== 'overtime';
}
export function reminderChannel(item: ReminderItem): ReminderChannel {
  switch (item.basis) {
    case 'goal':
    case 'limit':
      return 'goal';
    case 'overtime':
      return 'overtime';
    case 'schedule':
      return 'schedule';
    case 'habit':
      return 'habit';
    case 'review':
      return 'review';
    case 'planned':
    case 'deadline':
    case 'custom':
      return 'task';
    default:
      return item.planId
        ? 'schedule'
        : item.taskId
          ? 'task'
          : item.habitId
            ? 'habit'
            : 'schedule';
  }
}

export function allowsNotification(ledger: ReminderLedger, item: ReminderItem) {
  return (
    ledger.enabled &&
    (channelEnabled(ledger.channels, reminderChannel(item)) ||
      (!!item.sharedSchedule && channelEnabled(ledger.channels, 'schedule')))
  );
}
