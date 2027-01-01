import type { RecurrenceRule } from './core.ts';
import { actionRule } from './action-engine.ts';
import {
  calendarEngine,
  calendarNumber,
  calendarText,
} from './calendar-engine.ts';

export const frequencies = {
  daily: 0,
  weekdays: 1,
  weekly: 2,
  monthly: 3,
} as const;
export function weekday(date: string) {
  return (
    calendarEngine()?.weekday(calendarNumber(date)) ??
    (new Date(date + 'T12:00Z').getUTCDay() || 7)
  );
}

// Only civil dates cross this boundary. Local wall times and their daylight
// saving disambiguation stay in the platform's time-zone implementation.
export function recurrenceDates(
  rule: RecurrenceRule,
  anchor: string,
  from: string,
  to: string,
) {
  const last = rule.until && rule.until < to ? rule.until : to;
  if (last < from) return [];
  return actionRule('recurrence', {
    frequency: rule.frequency,
    anchor: calendarNumber(anchor),
    from: calendarNumber(from),
    to: calendarNumber(last),
  })?.map((code) => calendarText(code, '-'));
}
