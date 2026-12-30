import { validDate, validZone, type Workspace } from './core.ts';
import type { Habit, HabitGoal, HabitLog } from './habit-types.ts';

export function validateHabitGoal(goal: HabitGoal, kind: Habit['kind']) {
  if (
    !goal ||
    !validDate(goal.effectiveFrom) ||
    !['day', 'week'].includes(goal.period) ||
    !Number.isFinite(goal.target) ||
    goal.target <= 0 ||
    goal.target > 1e9 ||
    (goal.bound !== undefined &&
      (kind !== 'duration' || !['max', 'range'].includes(goal.bound))) ||
    (goal.bound === 'max' && goal.daysPerWeek !== null) ||
    (goal.bound === 'range'
      ? !Number.isFinite(goal.upper) ||
        goal.upper! <= goal.target ||
        goal.upper! > 1e9
      : goal.upper !== undefined) ||
    (goal.match !== undefined &&
      (kind !== 'duration' ||
        !goal.match ||
        !['category', 'tag'].includes(goal.match.by) ||
        !id(goal.match.id))) ||
    !Array.isArray(goal.weekdays) ||
    goal.weekdays.length < 1 ||
    new Set(goal.weekdays).size !== goal.weekdays.length ||
    goal.weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7) ||
    (goal.daysPerWeek !== null &&
      (goal.period !== 'week' ||
        !Number.isInteger(goal.daysPerWeek) ||
        goal.daysPerWeek < 1 ||
        goal.daysPerWeek > 7)) ||
    (kind === 'check' &&
      (goal.target !== 1 ||
        (goal.period === 'week' && goal.daysPerWeek === null)))
  )
    throw new Error('习惯目标或频率无效');
}
const timestamp = (s: unknown) =>
  typeof s === 'string' && Number.isFinite(Date.parse(s));
const id = (s: unknown) =>
  typeof s === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(s);
export function validateHabit(h: Habit, w: Workspace) {
  if (
    !h ||
    h.schemaVersion !== 1 ||
    !id(h.id) ||
    typeof h.name !== 'string' ||
    !h.name.trim() ||
    h.name.length > 200 ||
    typeof h.notes !== 'string' ||
    !['check', 'quantity', 'duration'].includes(h.kind) ||
    typeof h.unit !== 'string' ||
    !h.unit.trim() ||
    h.unit.length > 30 ||
    !Number.isFinite(h.step) ||
    h.step <= 0 ||
    h.step > 1e9 ||
    !/^#[a-fA-F0-9]{6}$/.test(h.color) ||
    typeof h.icon !== 'string' ||
    !['any', 'morning', 'daytime', 'evening'].includes(h.timeOfDay) ||
    !Number.isFinite(h.order) ||
    !validDate(h.startDate) ||
    !Array.isArray(h.goals) ||
    !h.goals.length ||
    h.goals[0]?.effectiveFrom !== h.startDate ||
    !Array.isArray(h.pauses) ||
    (h.progressReminder !== undefined &&
      (typeof h.progressReminder !== 'boolean' || h.kind !== 'duration')) ||
    !Array.isArray(h.tagIds) ||
    !timestamp(h.createdAt) ||
    !timestamp(h.updatedAt) ||
    typeof h.createdOnDeviceId !== 'string' ||
    !h.createdOnDeviceId ||
    [h.deletedAt, h.archivedAt].some((s) => s !== null && !timestamp(s))
  )
    throw new Error('习惯格式无效');
  for (const [i, g] of h.goals.entries()) {
    validateHabitGoal(g, h.kind);
    if (
      g.match &&
      !(g.match.by === 'category' ? w.categories : w.tags).some(
        (v) => v.id === g.match!.id,
      )
    )
      throw new Error('习惯关联不存在');
    if (i && g.effectiveFrom <= h.goals[i - 1].effectiveFrom)
      throw new Error('习惯目标日期必须递增');
  }
  for (const [i, p] of h.pauses.entries()) {
    if (
      !p ||
      !validDate(p.from) ||
      (p.to !== null && (!validDate(p.to) || p.to < p.from)) ||
      (i > 0 && (!h.pauses[i - 1].to || p.from <= h.pauses[i - 1].to!))
    )
      throw new Error('习惯暂停日期无效');
  }
  if (
    h.reminder &&
    (!/^([01]\d|2[0-3]):[0-5]\d$/.test(h.reminder.time) ||
      !['local', 'fixed'].includes(h.reminder.mode) ||
      !validZone(h.reminder.timeZone))
  )
    throw new Error('习惯提醒时间无效');
  if (
    (h.categoryId !== null &&
      !w.categories.some((c) => c.id === h.categoryId)) ||
    (h.projectId !== null && !w.projects.some((p) => p.id === h.projectId)) ||
    h.tagIds.some((tag) => !w.tags.some((t) => t.id === tag))
  )
    throw new Error('习惯关联不存在');
}
export function validateHabitLog(log: HabitLog, habit?: Habit) {
  if (
    !log ||
    log.schemaVersion !== 1 ||
    !id(log.id) ||
    !habit ||
    log.habitId !== habit.id ||
    !validDate(log.date) ||
    log.date < habit.startDate ||
    !validZone(log.timeZone) ||
    !['progress', 'skipped'].includes(log.status) ||
    !Number.isFinite(log.amount) ||
    log.amount < 0 ||
    log.amount > 1e9 ||
    (log.status === 'skipped' &&
      (log.amount !== 0 ||
        log.id !==
          `${habit.id}-${habit.kind === 'check' ? 'day' : 'skip'}-${log.date}`)) ||
    (log.status === 'progress' &&
      ((log.amount === 0 && log.id !== `${habit.id}-total-${log.date}`) ||
        (habit.kind === 'check' &&
          (log.amount !== 1 || log.id !== `${habit.id}-day-${log.date}`)))) ||
    typeof log.note !== 'string' ||
    !timestamp(log.createdAt) ||
    !timestamp(log.updatedAt) ||
    (log.deletedAt !== null && !timestamp(log.deletedAt)) ||
    typeof log.createdOnDeviceId !== 'string' ||
    !log.createdOnDeviceId
  )
    throw new Error('习惯打卡记录无效');
}
