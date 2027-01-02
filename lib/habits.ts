import type { Entry } from './core.ts';
import { request, runInline, type Operation } from './operation.ts';
import { createSubject, editSubject } from './catalog-commands.ts';
import { AppError } from './errors.ts';
import {
  addEntryProgram,
  canonical,
  clone,
  dateKey,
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
  habitIndex,
  habitDay,
  habitPeriod,
  habitStatistics,
  habitsCsv,
} from './habit-progress.ts';
import { habitGoal, habitIndex, rawDay } from './habit-progress.ts';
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
export function* addHabitProgram(
  w: Workspace,
  input: HabitInput,
  deviceId: string,
) {
  const at = new Date().toISOString();
  const { goal, ...settings } = input;
  validateHabitGoal({ ...goal, effectiveFrom: input.startDate }, input.kind);
  const { row: habit, feature } = yield* createSubject(
    {
      collection: 'habits',
      at,
      id: uid(),
      device: deviceId,
      order: w.habits?.length || 0,
      fields: {
        ...settings,
        goals: [goal],
        notes: input.notes || '',
        step: input.step ?? 1,
        unit: input.unit || undefined,
        color: input.color || undefined,
        icon: input.icon || undefined,
        timeOfDay: input.timeOfDay || undefined,
        categoryId: input.categoryId || null,
        projectId: input.projectId || null,
      },
    },
    (row) => validateHabit(row, w),
  );
  (w.habits ??= []).push(habit);
  w.habitLogs ??= [];
  if (!w.manifest.requiredFeatures.includes(feature))
    w.manifest.requiredFeatures.push(feature);
  declareTimeGoals(w, habit);
  return habit;
}
export function* updateHabitProgram(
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
  const original = w.habits[index];
  const changes: Partial<Habit> = { ...patch };
  if (goal) {
    if (!today || !validDate(today)) throw new Error('习惯日期无效');
    validateHabitGoal({ ...goal, effectiveFrom: today }, original.kind);
    changes.goals = yield* request('habitGoal', {
      start: original.startDate,
      today,
      goals: original.goals,
      next: goal,
    });
    if (!Array.isArray(changes.goals) || !changes.goals.length)
      throw new AppError('core.command');
  }
  const h = yield* editSubject(
    original,
    changes,
    new Date().toISOString(),
    (row) => validateHabit(row, w),
  );
  declareTimeGoals(w, h);
  w.habits[index] = h;
  return h;
}
export function* pauseHabitProgram(
  w: Workspace,
  id: string,
  today: string,
  pause: boolean,
) {
  const h = w.habits.find((x) => x.id === id);
  if (!h || !validDate(today)) throw new Error('习惯日期无效');
  const pauses = yield* request('habitPause', {
    day: today,
    enabled: pause,
    pauses: h.pauses,
  });
  if (!Array.isArray(pauses)) throw new AppError('core.command');
  return yield* updateHabitProgram(w, id, { pauses });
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
export function* addHabitLogProgram(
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
  requestId?: string,
): Operation<HabitUndo> {
  const h = assertHabitEditable(w, habitId);
  if (
    !validDate(input.date) ||
    input.date > dateKey(Date.now(), input.timeZone)
  )
    throw new Error('不能提前打卡');
  const at = new Date().toISOString(),
    status = input.status || 'progress';
  const inputAmount = input.amount ?? h.step;
  if (!Number.isFinite(inputAmount)) throw new Error('习惯打卡记录无效');
  const plan = yield* request('habitLog', {
    habit: h.id,
    day: input.date,
    check: h.kind === 'check',
    skipped: status === 'skipped',
    total: !!input.total,
    amount: inputAmount,
    device: deviceId,
    timeZone: input.timeZone,
    at,
    requestId,
  });
  const row = plan?.row;
  if (
    !row ||
    row.habitId !== habitId ||
    row.date !== input.date ||
    row.updatedAt !== at ||
    row.status !== status ||
    row.timeZone !== input.timeZone ||
    row.createdOnDeviceId !== deviceId ||
    (requestId && row.id !== requestId)
  )
    throw new AppError('core.command');
  const id = row.id ?? uid();
  const previous = w.habitLogs.find((l) => l.id === id);
  const next: HabitLog = {
    ...row,
    id,
    note: input.note ?? previous?.note ?? '',
    createdAt: previous?.createdAt ?? row.createdAt,
    createdOnDeviceId: previous?.createdOnDeviceId ?? row.createdOnDeviceId,
  };
  validateHabitLog(next, h);
  const changes: HabitUndo = [];
  // A new progress entry explicitly resumes a skipped day. Existing progress is
  // retained when marking skip, so partial effort never disappears from history.
  if (plan.resume !== null) {
    const resume = plan.resume;
    const skip = w.habitLogs.find((l) => l.id === resume && !l.deletedAt);
    if (skip && (skip.habitId !== habitId || skip.date !== input.date))
      throw new AppError('core.command');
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
export function* undoHabitLogsProgram(w: Workspace, changes: HabitUndo) {
  if (!changes.length) return;
  const before = changes.flatMap((change) =>
    change.before ? [change.before] : [],
  );
  const sources = yield* request('undoEntries', {
    before: before.map((log) => log.id),
    after: changes.map((c) => [
      c.after.id,
      canonical(w.habitLogs.find((l) => l.id === c.after.id)) ===
        canonical(c.after),
      false,
    ]),
  });
  if (sources === null) throw new Error('打卡已在其他位置修改，无法撤销');
  if (!Array.isArray(sources) || sources.length !== changes.length)
    throw new AppError('core.command');
  const at = new Date().toISOString();
  const updates = changes.map(({ after }, i) => {
    const index = sources[i];
    if (index === null)
      return { ...clone(after), deletedAt: at, updatedAt: at };
    if (!Number.isInteger(index) || before[index]?.id !== after.id)
      throw new AppError('core.command');
    return { ...clone(before[index]), updatedAt: at };
  });
  for (const row of updates)
    w.habitLogs[w.habitLogs.findIndex((l) => l.id === row.id)] = row;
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
export function* setHabitTotalProgram(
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
    day = rawDay(h, date, index);
  if (!Number.isFinite(amount))
    throw new Error('总量不能小于关联时间记录的投入');
  const decision = yield* request('habitTotal', {
    amount,
    recorded: day.recorded,
    check: h.kind === 'check',
  });
  if (!decision || typeof decision !== 'object')
    throw new AppError('core.command');
  if ('error' in decision) {
    if (decision.error === 'check') throw new Error('请输入有效数量');
    throw new Error('总量不能小于关联时间记录的投入');
  }
  if (!Number.isFinite(decision.manual) || typeof decision.create !== 'boolean')
    throw new AppError('core.command');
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
  // Wait for the replacement plan before publishing any of the deletions.
  const draft = { ...w, habitLogs: [...w.habitLogs] };
  for (const log of w.habitLogs)
    if (log.habitId === habitId && log.date === date && !log.deletedAt)
      changes.push(...removeHabitLog(draft, log.id));
  if (decision.create)
    changes.push(
      ...(yield* addHabitLogProgram(
        draft,
        habitId,
        {
          date,
          timeZone,
          amount: decision.manual,
          total: true,
          note: note ?? preservedNote,
        },
        deviceId,
      )),
    );
  w.habitLogs = draft.habitLogs;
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
export function* startHabitProgram(
  w: Workspace,
  id: string,
  deviceId: string,
  zone: string,
  at = new Date().toISOString(),
): Operation<Entry> {
  const h = assertHabitEditable(w, id);
  if (h.kind !== 'duration') throw new Error('只有时长型习惯可以计时');
  return yield* addEntryProgram(w, habitTimerInput(w, h, zone, at), deviceId);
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

export function addHabit(...args: Parameters<typeof addHabitProgram>) {
  return runInline(addHabitProgram(...args));
}

export function updateHabit(...args: Parameters<typeof updateHabitProgram>) {
  return runInline(updateHabitProgram(...args));
}

export function pauseHabit(...args: Parameters<typeof pauseHabitProgram>) {
  return runInline(pauseHabitProgram(...args));
}

export function addHabitLog(...args: Parameters<typeof addHabitLogProgram>) {
  return runInline(addHabitLogProgram(...args));
}

export function setHabitTotal(
  ...args: Parameters<typeof setHabitTotalProgram>
) {
  return runInline(setHabitTotalProgram(...args));
}

export function undoHabitLogs(
  ...args: Parameters<typeof undoHabitLogsProgram>
) {
  return runInline(undoHabitLogsProgram(...args));
}

export function startHabit(...args: Parameters<typeof startHabitProgram>) {
  return runInline(startHabitProgram(...args));
}
