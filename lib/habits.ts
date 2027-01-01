import { actionRule } from './action-engine.ts';
import {
  addEntry,
  canonical,
  clone,
  dateKey,
  shiftDate,
  uid,
  validDate,
  type Conflict,
  type Workspace,
} from './core.ts';
import {
  validateHabit,
  validateHabitGoal,
  validateHabitLog,
} from './habit-validation.ts';
import { declareTimeGoals } from './time-goals.ts';
import type { Habit, HabitGoal, HabitLog } from './habit-types.ts';

export const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
export {
  habitWeek,
  habitGoal,
  habitPaused,
  habitDue,
  habitIndex,
  habitDay,
  habitPeriod,
  habitStatistics,
  habitsCsv,
} from './habit-progress.ts';
import {
  habitWeek,
  habitGoal,
  habitIndex,
  habitDay,
} from './habit-progress.ts';
export type HabitInput = Pick<Habit, 'name' | 'kind'> &
  Partial<
    Pick<
      Habit,
      | 'notes'
      | 'unit'
      | 'step'
      | 'color'
      | 'icon'
      | 'categoryId'
      | 'projectId'
      | 'tagIds'
      | 'timeOfDay'
      | 'progressReminder'
      | 'reminder'
    >
  > & {
    startDate: string;
    goal: Omit<HabitGoal, 'effectiveFrom'>;
  };
export function addHabit(w: Workspace, input: HabitInput, deviceId: string) {
  const at = new Date().toISOString();
  const habit: Habit = {
    schemaVersion: 1,
    id: uid(),
    name: input.name.trim(),
    notes: input.notes || '',
    kind: input.kind,
    unit:
      input.kind === 'duration'
        ? 'minutes'
        : input.kind === 'check'
          ? 'times'
          : input.unit || 'times',
    step: input.step ?? 1,
    color: input.color || '#5865ec',
    icon: input.icon || 'target',
    categoryId: input.categoryId || null,
    projectId: input.projectId || null,
    tagIds: input.tagIds || [],
    timeOfDay: input.timeOfDay || 'any',
    order: (w.habits || []).length,
    startDate: input.startDate,
    goals: [{ ...clone(input.goal), effectiveFrom: input.startDate }],
    pauses: [],
    ...(input.progressReminder !== undefined
      ? { progressReminder: input.progressReminder }
      : {}),
    reminder: input.reminder || null,
    archivedAt: null,
    deletedAt: null,
    createdAt: at,
    updatedAt: at,
    createdOnDeviceId: deviceId,
  };
  validateHabit(habit, w);
  (w.habits ??= []).push(habit);
  w.habitLogs ??= [];
  if (!w.manifest.requiredFeatures.includes('habits-v1'))
    w.manifest.requiredFeatures.push('habits-v1');
  declareTimeGoals(w, habit);
  return habit;
}
export function updateHabit(
  w: Workspace,
  id: string,
  patch: Partial<
    Pick<
      Habit,
      | 'name'
      | 'notes'
      | 'step'
      | 'color'
      | 'icon'
      | 'categoryId'
      | 'projectId'
      | 'tagIds'
      | 'timeOfDay'
      | 'progressReminder'
      | 'reminder'
      | 'order'
      | 'archivedAt'
      | 'deletedAt'
      | 'pauses'
    >
  >,
  goal?: Omit<HabitGoal, 'effectiveFrom'>,
  today?: string,
) {
  const index = w.habits.findIndex((h) => h.id === id);
  if (index < 0) throw new Error('习惯不存在');
  const h = {
    ...w.habits[index],
    ...clone(patch),
    updatedAt: new Date().toISOString(),
  };
  // Type, unit and identity remain stable so old progress cannot change meaning.
  h.kind = w.habits[index].kind;
  h.unit = w.habits[index].unit;
  h.id = id;
  h.startDate = w.habits[index].startDate;
  h.name = h.name.trim();
  if (goal) {
    if (!today || !validDate(today)) throw new Error('习惯日期无效');
    const current = habitGoal(h, today) || h.goals[0];
    const effectiveFrom =
      today < h.startDate
        ? h.startDate
        : current.period === 'week'
          ? shiftDate(habitWeek(today), 7)
          : shiftDate(today, 1);
    validateHabitGoal({ ...goal, effectiveFrom }, h.kind);
    const fields = ({ effectiveFrom: _date, ...rest }: HabitGoal) => rest;
    if (canonical(fields(h.goals.at(-1)!)) !== canonical(goal))
      h.goals = [
        ...h.goals.filter((g) => g.effectiveFrom < effectiveFrom),
        { ...clone(goal), effectiveFrom },
      ];
  }
  validateHabit(h, w);
  declareTimeGoals(w, h);
  w.habits[index] = h;
  return h;
}
export function pauseHabit(
  w: Workspace,
  id: string,
  today: string,
  pause: boolean,
) {
  const h = w.habits.find((x) => x.id === id);
  if (!h || !validDate(today)) throw new Error('习惯日期无效');
  let pauses = clone(h.pauses);
  const current = pauses.find((p) => p.to === null);
  if (pause && !current) pauses.push({ from: today, to: null });
  if (!pause && current) {
    if (today <= current.from) pauses = pauses.filter((p) => p !== current);
    else current.to = shiftDate(today, -1);
  }
  return updateHabit(w, id, { pauses });
}
export function assertHabitEditable(
  w: Workspace,
  id: string,
  conflicts: Conflict[] = [],
) {
  const h = w.habits.find((x) => x.id === id);
  if (!h || h.deletedAt) throw new Error('习惯不存在');
  if (
    conflicts.some(
      (c) =>
        (c.collection === 'habits' && c.entityId === id) ||
        ((c.collection === 'habitLogs' || c.collection === 'entries') &&
          [c.local, c.remote, c.base].some(
            (v) => (v as HabitLog | null)?.habitId === id,
          )),
    )
  )
    throw new Error('请先解决这个习惯的同步冲突');
  return h;
}
export type HabitUndo = { before: HabitLog | null; after: HabitLog }[];
export function addHabitLog(
  w: Workspace,
  habitId: string,
  input: {
    date: string;
    timeZone: string;
    amount?: number;
    note?: string;
    status?: HabitLog['status'];
    total?: boolean;
  },
  deviceId: string,
): HabitUndo {
  const h = assertHabitEditable(w, habitId);
  if (
    !validDate(input.date) ||
    input.date > dateKey(Date.now(), input.timeZone)
  )
    throw new Error('不能提前打卡');
  const at = new Date().toISOString(),
    status = input.status || 'progress';
  const inputAmount = input.amount ?? h.step;
  const plan = Number.isFinite(inputAmount)
    ? actionRule('habitLog', {
        habit: h.id,
        day: input.date,
        check: h.kind === 'check',
        skipped: status === 'skipped',
        total: !!input.total,
        amount: inputAmount,
      })
    : undefined;
  const id = plan
    ? (plan.id ?? uid())
    : h.kind === 'check'
      ? `${h.id}-day-${input.date}`
      : status === 'skipped'
        ? `${h.id}-skip-${input.date}`
        : input.total
          ? `${h.id}-total-${input.date}`
          : uid();
  const previous = w.habitLogs.find((l) => l.id === id);
  const next: HabitLog = {
    schemaVersion: 1,
    id,
    habitId,
    date: input.date,
    timeZone: input.timeZone,
    status,
    amount:
      plan?.amount ??
      (status === 'skipped' ? 0 : h.kind === 'check' ? 1 : inputAmount),
    note: input.note ?? previous?.note ?? '',
    deletedAt: null,
    createdAt: previous?.createdAt || at,
    updatedAt: at,
    createdOnDeviceId: previous?.createdOnDeviceId || deviceId,
  };
  validateHabitLog(next, h);
  const changes: HabitUndo = [];
  // A new progress entry explicitly resumes a skipped day. Existing progress is
  // retained when marking skip, so partial effort never disappears from history.
  if (status === 'progress') {
    const resume = plan?.resume ?? h.id + '-skip-' + input.date;
    const skip = w.habitLogs.find((l) => l.id === resume && !l.deletedAt);
    if (skip && skip.id !== id) {
      const after = { ...skip, deletedAt: at, updatedAt: at };
      changes.push({ before: clone(skip), after });
    }
  }
  changes.push({ before: previous ? clone(previous) : null, after: next });
  for (const c of changes) {
    const i = w.habitLogs.findIndex((l) => l.id === c.after.id);
    if (i < 0) w.habitLogs.push(c.after);
    else w.habitLogs[i] = c.after;
  }
  return clone(changes);
}
export function removeHabitLog(w: Workspace, id: string): HabitUndo {
  const log = w.habitLogs.find((l) => l.id === id);
  if (!log) throw new Error('习惯打卡记录不存在');
  const at = new Date().toISOString(),
    after = { ...log, deletedAt: at, updatedAt: at };
  w.habitLogs[w.habitLogs.indexOf(log)] = after;
  return [{ before: clone(log), after: clone(after) }];
}
export function undoHabitLogs(w: Workspace, changes: HabitUndo) {
  if (
    changes.some(
      (c) =>
        canonical(w.habitLogs.find((l) => l.id === c.after.id)) !==
        canonical(c.after),
    )
  )
    throw new Error('打卡已在其他位置修改，无法撤销');
  const at = new Date().toISOString();
  for (const c of changes)
    w.habitLogs[w.habitLogs.findIndex((l) => l.id === c.after.id)] = c.before
      ? { ...clone(c.before), updatedAt: at }
      : { ...c.after, deletedAt: at, updatedAt: at };
}
export function habitDayVersion(w: Workspace, id: string, date: string) {
  return canonical([
    w.habitLogs
      .filter((l) => l.habitId === id && l.date === date)
      .sort((a, b) => a.id.localeCompare(b.id)),
    [
      ...(habitIndex(w, date, date).days.get(id)?.get(date)?.entries || []),
    ].sort((a, b) => a.id.localeCompare(b.id)),
  ]);
}
export function setHabitTotal(
  w: Workspace,
  habitId: string,
  date: string,
  timeZone: string,
  amount: number,
  deviceId: string,
  expected: string,
  note?: string,
) {
  const h = assertHabitEditable(w, habitId);
  if (habitDayVersion(w, habitId, date) !== expected)
    throw new Error('打卡已在其他位置修改，请重新打开');
  const index = habitIndex(w, date, date),
    day = habitDay(h, date, index);
  const decision = Number.isFinite(amount)
    ? actionRule('habitTotal', {
        amount,
        recorded: day.recorded,
        check: h.kind === 'check',
      })
    : undefined;
  if (decision && 'error' in decision) {
    if (decision.error === 'check') throw new Error('请输入有效数量');
    throw new Error('总量不能小于关联时间记录的投入');
  }
  if (!decision) {
    if (!Number.isFinite(amount) || amount < day.recorded || amount > 1e9)
      throw new Error('总量不能小于关联时间记录的投入');
    if (h.kind === 'check' && amount !== 0 && amount !== 1)
      throw new Error('请输入有效数量');
  }
  const preservedNote = [
    ...new Set(day.logs.map((l) => l.note).filter(Boolean)),
  ].join('\n');
  const changes: HabitUndo = [];
  // Validate before changing the caller's workspace, including on direct CLI use.
  if (
    !validDate(date) ||
    date > dateKey(Date.now(), timeZone) ||
    date < h.startDate
  )
    throw new Error('习惯日期无效');
  for (const log of w.habitLogs)
    if (log.habitId === habitId && log.date === date && !log.deletedAt)
      changes.push(...removeHabitLog(w, log.id));
  const manual = decision?.manual ?? amount - day.recorded;
  if (decision?.create ?? (manual > 0 || h.kind !== 'check'))
    changes.push(
      ...addHabitLog(
        w,
        habitId,
        {
          date,
          timeZone,
          amount: manual,
          total: true,
          note: note ?? preservedNote,
        },
        deviceId,
      ),
    );
  const combined = new Map<string, HabitUndo[number]>();
  for (const c of changes) {
    const prior = combined.get(c.after.id);
    combined.set(c.after.id, {
      before: prior ? prior.before : c.before,
      after: c.after,
    });
  }
  return [...combined.values()];
}
export function startHabit(
  w: Workspace,
  id: string,
  deviceId: string,
  zone: string,
  at = new Date().toISOString(),
) {
  const h = assertHabitEditable(w, id);
  if (h.kind !== 'duration') throw new Error('只有时长型习惯可以计时');
  return addEntry(w, habitTimerInput(w, h, zone, at), deviceId);
}

export function habitTimerInput(
  w: Workspace,
  h: Habit,
  zone: string,
  at: string,
) {
  const match = habitGoal(h, dateKey(Date.parse(at), zone))?.match;
  const tagIds =
    match?.by === 'tag' ? [...new Set([...h.tagIds, match.id])] : h.tagIds;
  return {
    habitId: h.id,
    description: h.name,
    startedAt: at,
    endedAt: null,
    timeZone: zone,
    source: 'timer' as const,
    categoryId: match?.by === 'category' ? match.id : h.categoryId,
    projectId: h.projectId,
    tags: tagIds
      .map((id) => w.tags.find((t) => t.id === id)?.name || '')
      .filter(Boolean),
  };
}
