import { dateKey, shiftDate, type Conflict, type Workspace } from './core.ts';
import { linkedPlans } from './pending-plans.ts';
import { affectedPlan } from './plan-links.ts';
import { planList } from './plans.ts';
import { recurringInstant } from './recurrence.ts';
import type { ReminderItem } from './reminders.ts';

// Enqueue the end, not the start. A link, cancellation or outcome drops the
// key on the next reconciliation, even if it came from another device.
export function reviewReminders(
  w: Workspace,
  now: number,
  zone: string,
  conflicts: readonly Conflict[],
): ReminderItem[] {
  const today = dateKey(now, zone);
  const list = planList(
    w,
    { from: shiftDate(today, -1), to: shiftDate(today, 8) },
    zone,
  );
  if (!list.length) return [];
  const linked = linkedPlans(w, conflicts);
  const items: ReminderItem[] = [];
  for (const plan of list) {
    if (plan.outcome || linked.has(plan.id) || affectedPlan(plan, conflicts))
      continue;
    const s = plan.schedule;
    const end =
      s.kind === 'timed' ? s.end : recurringInstant(s.endDate + 'T00:00', zone);
    if (!end) continue;
    const due = Date.parse(end);
    if (due < now - 86400000 || due > now + 8 * 86400000) continue;
    if (
      w.entryWindow &&
      (s.kind === 'timed'
        ? Date.parse(s.start) < w.entryWindow.from
        : s.startDate <= dateKey(w.entryWindow.from, zone))
    )
      continue;
    items.push({
      key: 'review:' + plan.id + ':' + due,
      planId: plan.id,
      title: plan.title,
      basis: 'review',
      due,
      startsAt: due,
      reviewDate: dateKey(due - 1, zone),
    });
  }
  return items;
}
