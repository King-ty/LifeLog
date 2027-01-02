import type { RecurrenceRule } from './core.ts';
import { shiftDate } from './core.ts';
import { recurs } from './agenda-policy.ts';
export { weekday } from './agenda-policy.ts';

// Iterate a bounded civil range on demand. A task can stop after the first
// valid instant. The kernel provides the predicate for every frequency.
export function* recurrenceDates(
  rule: RecurrenceRule,
  anchor: string,
  from: string,
  to: string,
) {
  const last = rule.until && rule.until < to ? rule.until : to;
  for (let date = from; date <= last; date = shiftDate(date, 1)) {
    if (recurs(rule.frequency, anchor, date)) yield date;
    if (date === last) break;
  }
}
