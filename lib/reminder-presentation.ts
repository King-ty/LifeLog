import { createI18n } from './i18n/index.ts';
import type { Locale } from './i18n/locale.ts';
import type { ReminderItem, ReminderLedger } from './reminders.ts';

const formatters = new Map<Locale, ReturnType<typeof createI18n>>();
/** Absolute dates stay accurate after scheduling, snoozing, and midnight. */
export function reminderDescription(
  item: ReminderItem,
  zone: string,
  locale: Locale = 'zh-CN',
) {
  let i18n = formatters.get(locale);
  if (!i18n) {
    i18n = createI18n(locale);
    formatters.set(locale, i18n);
  }
  const label =
    item.basis === 'overtime'
      ? i18n.tr('超时提醒')
      : item.basis === 'review'
        ? i18n.tr('待确认日程')
        : item.basis === 'goal'
          ? i18n.tr('时间目标已达标')
          : item.basis === 'limit'
            ? i18n.tr('时间目标已超限')
            : item.basis === 'habit'
              ? i18n.tr('习惯')
              : item.basis === 'deadline'
                ? i18n.tr('截止')
                : item.basis === 'planned'
                  ? i18n.tr('计划')
                  : item.basis === 'custom'
                    ? i18n.tr('提醒')
                    : i18n.tr('日程');
  const date = item.allDayDate
    ? i18n.dateTime(item.allDayDate + 'T12:00:00Z', 'UTC', {
        month: 'short',
        day: 'numeric',
      }) +
      ' · ' +
      i18n.tr('全天')
    : i18n.dateTime(item.startsAt, zone, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
  return `${label} · ${date}`;
}
export function upcomingReminders(
  items: ReminderItem[],
  ledger: ReminderLedger,
  now: number,
) {
  return items
    .filter(
      (item) =>
        !ledger.receipts[item.key]?.dismissed &&
        (ledger.receipts[item.key]?.snoozedUntil || item.due) > now,
    )
    .sort(
      (a, b) =>
        (ledger.receipts[a.key]?.snoozedUntil || a.due) -
          (ledger.receipts[b.key]?.snoozedUntil || b.due) ||
        a.key.localeCompare(b.key),
    );
}
