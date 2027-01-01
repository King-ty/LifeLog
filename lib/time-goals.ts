import { calendarEngine } from './calendar-engine.ts';
import type { Entry, Habit, HabitGoal, Workspace } from './core.ts';

/** Compile once for a whole window. Rules are versioned; recheck the effective
 * rule on each civil date after splitting the entry across midnights. */
export function timeGoalLookup(w: Workspace) {
  const ids = new Map<string, Set<string>>();
  const habits = new Map((w.habits || []).map((h) => [h.id, h]));
  for (const h of habits.values()) {
    if (h.kind !== 'duration' || h.deletedAt) continue;
    for (const { match } of h.goals) {
      if (!match) continue;
      const key = match.by + ':' + match.id;
      const set = ids.get(key) || new Set<string>();
      set.add(h.id);
      ids.set(key, set);
    }
  }
  const parents = new Map((w.categories || []).map((c) => [c.id, c.parentId]));
  const categoryPath = new Map<string, string[]>();
  function ancestors(id: string | null | undefined) {
    if (!id) return [];
    const cached = categoryPath.get(id);
    if (cached) return cached;
    const path: string[] = [];
    let cur: string | null | undefined = id;
    while (cur && !path.includes(cur)) {
      path.push(cur);
      cur = parents.get(cur);
    }
    categoryPath.set(id, path);
    return path;
  }
  function candidates(e: Partial<Entry>) {
    if (!ids.size) return e.habitId ? [e.habitId] : [];
    const result = new Set<string>();
    if (e.habitId) result.add(e.habitId);
    for (const id of ancestors(e.categoryId)) {
      const group = ids.get('category:' + id);
      if (group) for (const goal of group) result.add(goal);
    }
    for (const id of e.tagIds || []) {
      const group = ids.get('tag:' + id);
      if (group) for (const goal of group) result.add(goal);
    }
    return [...result];
  }
  function matches(e: Entry, h: Habit, goal?: HabitGoal) {
    if (!goal || h.deletedAt) return false;
    const rule = goal.match;
    if (!rule) return e.habitId === h.id;
    return rule.by === 'category'
      ? ancestors(e.categoryId).includes(rule.id)
      : e.tagIds.includes(rule.id);
  }
  return { habits, candidates, matches };
}

export function declareTimeGoals(w: Workspace, habit: Habit) {
  if (
    (habit.progressReminder || habit.goals.some((g) => g.match || g.bound)) &&
    !w.manifest.requiredFeatures.includes('time-goals-v1')
  )
    w.manifest.requiredFeatures.push('time-goals-v1');
}

// Compare raw minutes including fractional seconds, never the rounded UI.
export function goalResult(
  goal: HabitGoal,
  value: number,
): 'below' | 'within' | 'over' {
  const epsilon = 1e-8;
  const ceiling = goal.bound === 'max' ? goal.target : goal.upper;
  const level = calendarEngine()?.goal(
    value,
    goal.target,
    ceiling ?? Infinity,
    goal.bound === 'max',
  );
  if (level !== undefined)
    return level === 0 ? 'within' : level < 0 ? 'below' : 'over';
  if (ceiling !== undefined && value > ceiling + epsilon) return 'over';
  if (goal.bound !== 'max' && value + epsilon < goal.target) return 'below';
  return 'within';
}
