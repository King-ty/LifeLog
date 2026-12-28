import {
  dateKey,
  rangeBounds,
  type Workspace,
  type Plan,
  type Conflict,
  type Entry,
} from './core.ts';
import { affectedPlan, checkPlan, overlapsPlan } from './plan-links.ts';
import { planList } from './plans.ts';
import { AppError } from './errors.ts';

export function hasEnded(plan: Plan, now: number, zone: string) {
  const s = plan.schedule;
  return s.kind === 'timed'
    ? Date.parse(s.end) <= now
    : s.endDate <= dateKey(now, zone);
}

// An unresolved version may already have accounted for a plan. Only a full,
// unambiguous set of records can establish the absence of a link.
export function linkedPlans(w: Workspace, conflicts: readonly Conflict[]) {
  const ids = new Set<string>();
  for (const e of w.entries) if (!e.deletedAt && e.planId) ids.add(e.planId);
  for (const conflict of conflicts) {
    if (conflict.collection !== 'entries') continue;
    for (const row of [
      conflict.base,
      conflict.local,
      conflict.remote,
      ...(conflict.previousLocal || []),
    ]) {
      const id = (row as Entry | null)?.planId;
      if (id) ids.add(id);
    }
  }
  return ids;
}

export function pendingPlans(
  w: Workspace,
  from: string,
  to: string,
  zone: string,
  now: number,
  conflicts: readonly Conflict[],
) {
  if (w.entryWindow) return [];
  const candidates = planList(w, { from, to }, zone).filter(
    (p) => !p.outcome && !affectedPlan(p, conflicts) && hasEnded(p, now, zone),
  );
  if (!candidates.length) return [];
  const linked = linkedPlans(w, conflicts);
  return candidates.filter((p) => !linked.has(p.id));
}

export function checkPendingPlan(
  w: Workspace,
  expected: Plan,
  zone: string,
  conflicts: readonly Conflict[],
  now = Date.now(),
) {
  const live = checkPlan(w, expected, conflicts);
  if (
    w.entryWindow ||
    !hasEnded(live, now, zone) ||
    linkedPlans(w, conflicts).has(live.id)
  )
    throw new AppError('plan.linkChanged');
  return live;
}

// Default to the selected day. A typed description explicitly widens the
// search so a rescheduled activity can be linked without editing its date.
export function linkCandidates(
  w: Workspace,
  plan: Plan,
  day: string,
  zone: string,
  conflicts: readonly Conflict[],
  query: string,
) {
  const bounds = rangeBounds(day, day, zone);
  const ignored = new Set(
    conflicts.filter((c) => c.collection === 'entries').map((c) => c.entityId),
  );
  const search = query.trim().toLocaleLowerCase();
  return w.entries
    .filter(
      (e) =>
        !e.deletedAt &&
        !e.planId &&
        e.endedAt &&
        !ignored.has(e.id) &&
        (search
          ? e.description.toLocaleLowerCase().includes(search)
          : Date.parse(e.startedAt) < bounds.end &&
            Date.parse(e.endedAt) > bounds.start),
    )
    .map((e) => ({
      entry: e,
      overlap: overlapsPlan(
        plan,
        Date.parse(e.startedAt),
        Date.parse(e.endedAt!),
        zone,
      ),
    }))
    .sort(
      (a, b) =>
        Number(b.overlap) - Number(a.overlap) ||
        Date.parse(b.entry.startedAt) - Date.parse(a.entry.startedAt),
    )
    .map((item) => item.entry);
}
