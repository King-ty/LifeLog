import type { Conflict, Entry, Plan, Workspace } from './core.ts';
import { sameContent } from './content-equal.ts';
import { affectedPlan } from './plan-links.ts';
import { getPlan } from './recurrence.ts';
import { setPlanOutcome } from './plans.ts';
import { AppError } from './errors.ts';

export type SavedSegment = {
  workspaceId: string;
  entry: Entry;
  plan: Plan;
};

// Evaluate only after the recording transaction has committed. This offer
// is transient, so closing it needs no write, undo or remote message.
export function savedSegment(
  w: Workspace,
  entry: Entry,
  conflicts: readonly Conflict[],
): SavedSegment | null {
  if (
    !entry.endedAt ||
    !entry.planId ||
    entry.deletedAt ||
    conflicts.some((c) => c.collection === 'entries' && c.entityId === entry.id)
  )
    return null;
  const plan = getPlan(w, entry.planId);
  if (!plan || plan.outcome || plan.deletedAt || affectedPlan(plan, conflicts))
    return null;
  return { workspaceId: w.manifest.workspaceId, entry, plan };
}

export function canCompleteSegment(
  w: Workspace,
  expected: SavedSegment,
  conflicts: readonly Conflict[],
) {
  if (w.manifest.workspaceId !== expected.workspaceId) return false;
  const entry = w.entries.find((e) => e.id === expected.entry.id);
  const current = entry && savedSegment(w, entry, conflicts);
  return (
    !!current &&
    sameContent(current.entry, expected.entry) &&
    sameContent(current.plan, expected.plan)
  );
}

export function completeSegment(
  w: Workspace,
  expected: SavedSegment,
  conflicts: readonly Conflict[],
) {
  if (!canCompleteSegment(w, expected, conflicts))
    throw new AppError('plan.linkChanged');
  return setPlanOutcome(w, expected.plan.id, 'completed');
}
