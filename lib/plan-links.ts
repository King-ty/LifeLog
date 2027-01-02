import { runInline, type Operation } from './operation.ts';
import {
  dateKey,
  updateEntryProgram,
  type Conflict,
  type Entry,
  type Plan,
  type Workspace,
} from './core.ts';
import { sameContent } from './content-equal.ts';
import { planList } from './plans.ts';
import { getPlan, materializePlan } from './recurrence.ts';
import { AppError } from './errors.ts';

type Links = Pick<Entry, 'categoryId' | 'taskId' | 'projectId' | 'planId'>;
export type PlanQuery = Links & { start: number; end: number };

export function affectedPlan(plan: Plan, conflicts: readonly Conflict[]) {
  return conflicts.some(
    (c) =>
      (c.collection === 'plans' && c.entityId === plan.id) ||
      (c.collection === 'planSeries' &&
        c.entityId === plan.occurrence?.seriesId),
  );
}
function score(p: Plan, q: Links) {
  return (
    (p.taskId && p.taskId === q.taskId ? 4 : 0) +
    (p.projectId && p.projectId === q.projectId ? 2 : 0) +
    (p.categoryId && p.categoryId === q.categoryId ? 1 : 0)
  );
}
export function overlapsPlan(
  p: Plan,
  start: number,
  end: number,
  zone: string,
) {
  const s = p.schedule;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    return false;
  return s.kind === 'all-day'
    ? s.startDate <= dateKey(end - 1, zone) && s.endDate > dateKey(start, zone)
    : Date.parse(s.start) < end && Date.parse(s.end) > start;
}
export function planSuggestions(
  w: Workspace,
  query: PlanQuery,
  zone: string,
  options: {
    day?: string;
    plans?: Plan[];
    conflicts?: readonly Conflict[];
  } = {},
) {
  const { start, end } = query;
  if (
    (query.planId && query.planId !== 'none') ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start ||
    ![query.taskId, query.projectId, query.categoryId].some(
      (id) => id && id !== 'none',
    )
  )
    return [];
  // Reuse the dashboard's already expanded day. Very long timers shouldn't
  // expand a decade of recurrences merely to suggest an association.
  const from = dateKey(start, zone),
    to = dateKey(end - 1, zone);
  const candidates =
    options.plans && options.day === from && to === from
      ? options.plans
      : planList(
          w,
          { from, to: end - start > 366 * 86400000 ? from : to },
          zone,
        );
  const open = candidates.filter(
    (p) =>
      !p.deletedAt &&
      !p.outcome &&
      score(p, query) > 0 &&
      !affectedPlan(p, options.conflicts || []) &&
      overlapsPlan(p, start, end, zone),
  );
  if (!open.length) return [];
  const linked = new Set(
    w.entries.filter((e) => !e.deletedAt && e.planId).map((e) => e.planId),
  );
  return open
    .filter((p) => !linked.has(p.id))
    .sort(
      (a, b) =>
        score(b, query) - score(a, query) ||
        (a.schedule.kind === 'timed' ? 0 : 1) -
          (b.schedule.kind === 'timed' ? 0 : 1),
    );
}

export function checkPlan(
  w: Workspace,
  expected: Plan,
  conflicts: readonly Conflict[],
) {
  const live = getPlan(w, expected.id);
  if (
    !live ||
    live.deletedAt ||
    live.outcome ||
    affectedPlan(live, conflicts) ||
    !sameContent(live, expected)
  )
    throw new AppError('plan.linkChanged');
  return live;
}

export function confirmPlan(
  w: Workspace,
  expected: Plan,
  conflicts: readonly Conflict[],
) {
  const live = checkPlan(w, expected, conflicts);
  return materializePlan(w, live.id);
}

// Link an existing record without inferring any edits to its times, text,
// task or project. The caller must supply the actual row under the write lock.
export function* linkEntryProgram(
  w: Workspace,
  expected: Entry,
  plan: Plan | null,
  conflicts: readonly Conflict[],
): Operation<Entry> {
  const current = w.entries.find((e) => e.id === expected.id);
  if (
    !current ||
    current.deletedAt ||
    current.startedAt !== expected.startedAt ||
    current.endedAt !== expected.endedAt ||
    current.planId !== expected.planId ||
    conflicts.some(
      (c) => c.collection === 'entries' && c.entityId === expected.id,
    )
  )
    throw new AppError('entryEdit.changed');
  const linked = plan ? confirmPlan(w, plan, conflicts) : null;
  return yield* updateEntryProgram(w, current.id, {
    planId: linked?.id || null,
  });
}

export function linkEntry(...args: Parameters<typeof linkEntryProgram>) {
  return runInline(linkEntryProgram(...args));
}
