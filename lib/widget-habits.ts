import { run, runInline, type Operation } from './operation.ts';
import { clone, canonical, dateKey, shiftDate, validZone } from './core.ts';
import {
  addHabitLogProgram,
  habitTimerInput,
  assertHabitEditable,
  undoHabitLogsProgram,
  type HabitUndo,
} from './habits.ts';
import {
  habitDay,
  progressProgram,
  habitGoal,
  habitIndex,
  habitPeriod,
  habitWeek,
} from './habit-progress.ts';
import { quickActionProgram } from './quick-actions.ts';
import { displayPrefix } from './display-text.ts';
import type { LocalState } from './local-state.ts';
import type { WidgetRequest } from './widget-actions.ts';
import type { createI18n } from './i18n/index.ts';

export type HabitWidgetReceipt = {
  id: string;
  at: string;
  workspaceId: string;
  habitId: string;
  changes?: HabitUndo;
  undone?: boolean;
};
export type WidgetHabitRow = {
  id: string;
  name: string;
  kind: string;
  color: string;
  icon: string;
  updatedAt: string;
  period: string;
  value: number;
  target: number;
  progress: string;
  unit: string;
  action: WidgetRequest['kind'];
  actionLabel: string;
  entryId: string | null;
  expectedStart?: string;
  blocked: boolean;
  complete: boolean;
  status: string;
  undoId: string | null;
  undoAt: string | null;
};
export type WidgetHabits = {
  date: string;
  timeZone: string;
  rows: WidgetHabitRow[];
  labels: {
    title: string;
    all: string;
    undo: string;
    today: string;
    week: string;
  };
};

export function* widgetHabitsProgram(
  state: LocalState,
  zone: string,
  now: number,
  tr: ReturnType<typeof createI18n>['tr'],
): Operation<WidgetHabits> {
  const w = state.workspace,
    date = dateKey(now, zone);
  const raw = habitIndex(
    w,
    habitWeek(date),
    shiftDate(habitWeek(date), 6),
    state.conflicts,
    now,
  );
  const visible = (w.habits || [])
    .filter((h) => !h.deletedAt && !h.archivedAt)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
    .slice(0, 64);
  const index = yield* progressProgram(raw, visible, date, date);
  const rows = visible.map((h) => {
    const day = habitDay(h, date, index),
      period = habitPeriod(h, date, index),
      goal = habitGoal(h, date);
    const running = w.entries.find(
      (e) =>
        e.habitId === h.id &&
        !e.deletedAt &&
        !e.endedAt &&
        e.createdOnDeviceId === state.deviceId,
    );
    const blocked = index.blocked.has(h.id) || (!running && !day.due);
    const quantityUnit =
      h.unit === 'times' ? tr('次') : displayPrefix(h.unit, 20);
    const unit = goal?.daysPerWeek
      ? tr('天')
      : h.kind === 'duration'
        ? tr('分钟')
        : quantityUnit;
    const number = (n: number) => String(Math.round(n * 100) / 100);
    const action: WidgetRequest['kind'] = running
      ? 'habit-stop'
      : h.kind === 'duration'
        ? 'habit-start'
        : h.kind === 'check'
          ? 'habit-check'
          : 'habit-increment';
    const undo = [...(state.habitWidgetReceipts || [])]
      .reverse()
      .find(
        (r) =>
          r.workspaceId === w.manifest.workspaceId &&
          r.habitId === h.id &&
          !r.undone &&
          r.changes?.length &&
          r.changes.every(
            (c) =>
              c.after.date === date &&
              canonical(w.habitLogs.find((l) => l.id === c.after.id)) ===
                canonical(c.after),
          ),
      );
    const status = index.blocked.has(h.id)
      ? tr('待解决冲突')
      : day.paused
        ? tr('已暂停')
        : !day.due
          ? tr('休息日')
          : day.skipped
            ? tr('已跳过')
            : period.complete
              ? tr('已达标')
              : '';
    return {
      id: h.id,
      name: displayPrefix(h.name, 80),
      kind: h.kind,
      color: h.color,
      icon: h.icon,
      updatedAt: h.updatedAt,
      period: goal?.period || 'day',
      value: period.value,
      target: period.target,
      progress:
        number(period.value) +
        ' / ' +
        (goal?.daysPerWeek ? '' : goal?.bound === 'max' ? '≤ ' : '') +
        number(period.target) +
        (goal?.bound === 'range' && !goal.daysPerWeek
          ? '–' + number(goal.upper!)
          : '') +
        ' ' +
        unit,
      unit,
      action,
      actionLabel: running
        ? tr('结束')
        : h.kind === 'duration'
          ? tr('计时')
          : h.kind === 'check'
            ? day.complete
              ? tr('已打卡')
              : tr('打卡')
            : `+${number(h.step)} ${quantityUnit}`,
      entryId: running?.id || null,
      expectedStart: running?.startedAt,
      blocked: blocked || (h.kind === 'check' && day.complete),
      complete: period.complete,
      status,
      undoId: undo?.id || null,
      undoAt: undo?.at || null,
    };
  });
  return {
    date,
    timeZone: zone,
    rows,
    labels: {
      title: tr('今日习惯'),
      all: tr('全部习惯'),
      undo: tr('撤销'),
      today: tr('今天'),
      week: tr('本周'),
    },
  };
}

/** Latest-state transaction. Receipts and edits commit together, before the
 * native queue acknowledges; replay must not re-add progress after an undo. */
export function widgetHabits(...args: Parameters<typeof widgetHabitsProgram>) {
  return runInline(widgetHabitsProgram(...args));
}

function* habitWidgetProgram(
  state: LocalState,
  r: WidgetRequest,
  now = Date.now(),
) {
  const w = state.workspace;
  if (r.workspaceId !== w.manifest.workspaceId)
    throw new Error('工作区已变化，请重新打开快捷记录');
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      r.id,
    ) ||
    !Number.isFinite(Date.parse(r.at)) ||
    Date.parse(r.at) > now + 60000 ||
    Date.parse(r.at) < now - 86400000 ||
    !validZone(r.timeZone)
  )
    throw new Error('小组件操作已过期，请刷新后重试');
  const receipts = (state.habitWidgetReceipts || []).filter(
    (x) =>
      x.workspaceId === r.workspaceId && Date.parse(x.at) >= now - 2 * 86400000,
  );
  if (receipts.some((x) => x.id === r.id)) return;
  const h = assertHabitEditable(w, r.habitId || '', state.conflicts);
  if (h.updatedAt !== r.habitUpdatedAt || h.archivedAt)
    throw new Error('习惯已在其他位置修改，请重新打开');
  const date = dateKey(r.at, r.timeZone);
  const next = clone(w);
  const receipt: HabitWidgetReceipt = {
    id: r.id,
    workspaceId: r.workspaceId!,
    habitId: h.id,
    at: r.at,
  };
  if (r.kind === 'habit-undo') {
    const target = receipts.find(
      (x) => x.id === r.undoId && x.habitId === h.id,
    );
    if (!target?.changes?.length || target.undone)
      throw new Error('打卡已在其他位置修改，无法撤销');
    yield* undoHabitLogsProgram(next, target.changes);
    // Do not mutate state receipts until workspace validation/commit succeeds.
    const index = receipts.indexOf(target);
    receipts[index] = { ...target, undone: true };
  } else if (r.kind === 'habit-stop') {
    const e = next.entries.find(
      (x) => x.id === r.entryId && x.habitId === h.id,
    );
    if (!e || e.createdOnDeviceId !== state.deviceId || e.deletedAt)
      throw new Error('当前计时已变化，请重新选择');
    yield* quickActionProgram(next, state, {
      id: r.id,
      workspaceId: r.workspaceId!,
      kind: 'stop',
      entryId: e.id,
      shortChoice: r.shortChoice,
      expectedStart: r.expectedStart,
      at: r.at,
      timeZone: r.timeZone,
    });
  } else {
    const index = yield* progressProgram(
      habitIndex(next, date, date),
      [h],
      date,
      date,
    );
    const day = habitDay(h, date, index);
    if (!day.due) throw new Error('这个习惯当前不需要打卡');
    if (r.kind === 'habit-start' && h.kind === 'duration') {
      if (
        !next.entries.some(
          (e) =>
            !e.deletedAt &&
            !e.endedAt &&
            e.habitId === h.id &&
            e.createdOnDeviceId === state.deviceId,
        )
      )
        yield* quickActionProgram(next, state, {
          id: r.id,
          workspaceId: r.workspaceId!,
          kind: 'start',
          input: habitTimerInput(w, h, r.timeZone, r.at),
        });
    } else if (
      (r.kind === 'habit-check' && h.kind === 'check') ||
      (r.kind === 'habit-increment' && h.kind === 'quantity')
    ) {
      const already = h.kind === 'check' && day.complete;
      if (!already) {
        const requestId = h.kind === 'quantity' ? r.id : undefined;
        if (requestId && w.habitLogs.some((log) => log.id === requestId))
          return;
        receipt.changes = yield* addHabitLogProgram(
          next,
          h.id,
          { date, timeZone: r.timeZone, amount: h.step },
          state.deviceId,
          requestId,
        );
      }
    } else throw new Error('小组件操作无效');
  }
  Object.assign(w, next);
  state.habitWidgetReceipts = [...receipts, receipt];
}

export function applyHabitWidgetRequest(
  ...args: Parameters<typeof habitWidgetProgram>
) {
  return runInline(habitWidgetProgram(...args));
}
export function runHabitWidgetRequest(
  ...args: Parameters<typeof habitWidgetProgram>
) {
  return run(habitWidgetProgram(...args));
}
