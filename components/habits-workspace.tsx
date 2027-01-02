'use client';
import { run as runOperation } from '@/lib/operation';
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Archive,
  CalendarDays,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Square,
  Target,
  Trash2,
} from 'lucide-react';
import { useI18n } from './i18n-provider';
import { HabitEditor, useHabitLabels, type HabitChange } from './habit-editor';
import { EditorDialog, EditorCancel } from './editor-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { CategoryIcon, Field, Picker } from './timeflow-controls';
import { useDevicePreference } from '@/hooks/use-device-preference';
import { useGoalProgress } from '@/hooks/use-goal-progress';
import {
  periodLevel,
  rawDay,
  progressProgram,
  loadHabitsCsv,
} from '@/lib/habit-progress';
import { useApplicationQuery } from '@/hooks/use-application-query';
import { oneOf } from '@/lib/device-layout';
import { LiveDuration } from './live-duration';
import {
  canonical,
  clone,
  dateKey,
  shiftDate,
  type Habit,
  type Entry,
} from '@/lib/core';
import {
  addHabitLogProgram,
  assertHabitEditable,
  habitDay,
  habitDayVersion,
  habitIndex,
  habitPaused,
  habitPeriod,
  habitStatistics,
  habitWeek,
  pauseHabitProgram,
  removeHabitLog,
  setHabitTotalProgram,
  startHabitProgram,
  undoHabitLogsProgram,
  updateHabitProgram,
  type HabitUndo,
} from '@/lib/habits';
import type { LocalState } from '@/lib/local-state';
import { getPlatform } from '@/lib/platform';

function HabitLogEditor({
  habit,
  date: initialDate,
  state,
  zone,
  change,
  close,
  onUndo,
  today,
}: {
  habit: Habit;
  date: string;
  state: LocalState;
  zone: string;
  change: HabitChange;
  close: () => void;
  onUndo: (undo: HabitUndo) => void;
  today: string;
}) {
  const { tr, message, number } = useI18n(),
    { unit } = useHabitLabels();
  const [date, setDate] = useState(initialDate),
    [mode, setMode] = useState(habit.kind === 'check' ? 'set' : 'add');
  const [amount, setAmount] = useState(
      habit.kind === 'check' ? '1' : String(habit.step),
    ),
    [note, setNote] = useState('');
  const [expected, setExpected] = useState(() =>
    habitDayVersion(state.workspace, habit.id, initialDate),
  );
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const day = useMemo(() => {
    const raw = rawDay(
      habit,
      date,
      habitIndex(state.workspace, date, date, state.conflicts),
    );
    return { recorded: raw.recorded, amount: raw.manual + raw.recorded };
  }, [state, habit, date]);
  function selectMode(next: string) {
    setMode(next);
    setAmount(String(next === 'set' ? day.amount : habit.step));
    setExpected(habitDayVersion(state.workspace, habit.id, date));
  }
  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      let undo: HabitUndo = [];
      await change(async (w, s) => {
        const current = assertHabitEditable(w, habit.id, s.conflicts);
        if (canonical(current) !== canonical(habit))
          throw new Error(tr('习惯已在其他位置修改，请重新打开'));
        if (!amount.trim() || !Number.isFinite(Number(amount)))
          throw new Error(tr('请输入有效数量'));
        undo =
          mode === 'set'
            ? await runOperation(
                setHabitTotalProgram(
                  w,
                  habit.id,
                  date,
                  zone,
                  Number(amount),
                  s.deviceId,
                  expected,
                  note || undefined,
                ),
              )
            : await runOperation(
                addHabitLogProgram(
                  w,
                  habit.id,
                  { date, timeZone: zone, amount: Number(amount), note },
                  s.deviceId,
                ),
              );
      }, tr('打卡已保存'));
      onUndo(undo);
      close();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <EditorDialog
      open
      value={JSON.stringify([date, mode, amount, note])}
      busy={busy}
      onClose={close}
    >
      <DialogContent
        closeLabel={tr('关闭')}
        className="editor-dialog habit-log-editor"
      >
        <DialogTitle>
          {tr('记录进度')} · {habit.name}
        </DialogTitle>
        <DialogDescription>
          {tr('补记归入选择的日期，不会改变实际时间记录。')}
        </DialogDescription>
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label={tr('日期')}>
            <Input
              type="date"
              required
              min={habit.startDate}
              max={today}
              value={date}
              onChange={(e) => {
                if (!e.target.value) return;
                setDate(e.target.value);
                setExpected(
                  habitDayVersion(state.workspace, habit.id, e.target.value),
                );
              }}
            />
          </Field>
          <p className="muted">
            {tr('已记录 {{amount}} {{unit}}', {
              amount: number(day.amount, { maximumFractionDigits: 2 }),
              unit: unit(habit),
            })}
          </p>
          {habit.kind !== 'check' && (
            <Field label={tr('录入方式')}>
              <Picker
                label={tr('录入方式')}
                value={mode}
                onChange={selectMode}
                options={[
                  {
                    value: 'add',
                    label: tr('增加数量'),
                    icon: <Plus size={16} />,
                  },
                  {
                    value: 'set',
                    label: tr('修改当日总量'),
                    icon: <Pencil size={16} />,
                  },
                ]}
              />
            </Field>
          )}
          {habit.kind === 'check' ? (
            <Picker
              label={tr('完成状态')}
              value={amount}
              onChange={setAmount}
              options={[
                { value: '1', label: tr('已完成'), icon: <Check size={16} /> },
                {
                  value: '0',
                  label: tr('撤销完成'),
                  icon: <RotateCcw size={16} />,
                },
              ]}
            />
          ) : (
            <Field label={unit(habit)}>
              <Input
                type="number"
                step="any"
                min={mode === 'set' ? day.recorded : 0.001}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
          )}
          {day.recorded > 0 && (
            <p className="muted">
              {tr('其中 {{amount}} 分钟来自时间记录，需在原记录中修改。', {
                amount: number(day.recorded, { maximumFractionDigits: 2 }),
              })}
            </p>
          )}
          <Field label={tr('备注（可选）')}>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <EditorCancel disabled={busy} />
            <Button disabled={busy} type="submit">
              {tr('保存打卡')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </EditorDialog>
  );
}

export function HabitsWorkspace({
  state,
  zone,
  now,
  change,
  stop,
  openEntry,
  showConflicts,
  compact = false,
  openHabits,
  initialId,
  schedule,
  guardStart,
}: {
  state: LocalState;
  zone: string;
  now: number;
  displayStart?: string;
  change: HabitChange;
  schedule: (id: string) => void;
  guardStart: import('@/hooks/use-running-timer').RunningTimer['begin'];
  stop: (entry: Entry) => Promise<unknown>;
  openEntry: (entry: Entry) => void;
  showConflicts: (id?: string) => void;
  compact?: boolean;
  openHabits?: () => void;
  initialId?: string;
}) {
  const { tr, number, duration, dateTime, message } = useI18n(),
    { groups, states, unit } = useHabitLabels();
  const today = dateKey(now, zone),
    w = state.workspace;
  const [appearance, setAppearance] = useDevicePreference(
    'goal-appearance',
    'color',
    oneOf('color', 'focus'),
  );
  const [grouping, setGrouping] = useDevicePreference(
    'goal-grouping',
    'split',
    oneOf('split', 'all'),
  );
  const [goalTab, setGoalTab] = useDevicePreference<'time' | 'checks'>(
    'goal-tab',
    w.habits.some((h) => !h.deletedAt && h.kind !== 'duration') &&
      !w.habits.some((h) => !h.deletedAt && h.kind === 'duration')
      ? 'checks'
      : 'time',
    oneOf('time', 'checks'),
  );
  const split = !compact && grouping === 'split';
  const timeGoal = split && goalTab === 'time';
  const createLabel = timeGoal ? tr('新建时间目标') : tr('新建习惯');
  const [date, setDate] = useState(today),
    [group, setGroup] = useState('all'),
    [status, setStatus] = useState('active');
  const [editing, setEditing] = useState<Habit | null | undefined>();
  const [selected, setSelected] = useState(initialId || ''),
    [span, setSpan] = useState(28);
  const [logging, setLogging] = useState<{ habit: Habit; date: string }>();
  const [undo, setUndo] = useState<HabitUndo>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const busyRef = useRef(false);
  const selectedDate = compact ? today : date;
  const recentStart = shiftDate(selectedDate, -6),
    reportStart = shiftDate(today, -(span - 1));
  const indexFrom = habitWeek(shiftDate(selectedDate, -7));
  const indexTo = shiftDate(habitWeek(selectedDate), 6);
  const visible = useMemo(
    () =>
      (w.habits || [])
        .filter(
          (h) =>
            !h.deletedAt &&
            (status === 'archived' ? !!h.archivedAt : !h.archivedAt) &&
            (group === 'all' || h.timeOfDay === group),
        )
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)),
    [w.habits, status, group],
  );
  const selectedHabit = w.habits?.find((h) => h.id === selected);
  const runningHabits = w.entries.filter(
    (e) => !e.deletedAt && !e.endedAt && e.habitId,
  );
  const {
    index,
    progress,
    error: progressError,
  } = useGoalProgress(w, state.conflicts, visible, indexFrom, indexTo, now);
  const readDetails = useMemo(
    () =>
      selectedHabit
        ? async () => {
            const raw = habitIndex(
              w,
              habitWeek(reportStart),
              shiftDate(habitWeek(today), 6),
              state.conflicts,
            );
            const snapshot = await runOperation(
              progressProgram(raw, [selectedHabit], reportStart, today, {
                habit: selectedHabit,
                range: { from: reportStart, to: today, today },
              }),
            );
            return {
              snapshot,
              details: habitStatistics(
                selectedHabit,
                reportStart,
                today,
                snapshot,
                today,
              ),
            };
          }
        : null,
    [selectedHabit, reportStart, today, w, state.conflicts],
  );
  const detail = useApplicationQuery(readDetails);
  const details = detail?.value?.details;
  if (progressError || detail?.error)
    return <p role="alert">{message(progressError ?? detail?.error)}</p>;
  if (!index || !progress)
    return <output className="sr-only">{tr('正在加载页面…')}</output>;
  const finished = index;
  const displayAmount = (h: Habit, value: number) =>
    h.kind === 'duration'
      ? duration(value * 60000)
      : `${number(value, { maximumFractionDigits: 2 })} ${unit(h)}`;
  const goalLabel = (h: Habit, g: Habit['goals'][number]) => {
    const value = displayAmount(h, g.target);
    if (g.bound === 'max') return tr('最多 {{value}}', { value });
    if (g.bound === 'range') return value + ' – ' + displayAmount(h, g.upper!);
    return value;
  };
  async function run(action: () => Promise<unknown>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function quick(h: Habit) {
    if (h.kind === 'duration') {
      const active = runningHabits.find((e) => e.habitId === h.id);
      if (active) await stop(active);
      else
        await guardStart((ws, s, at) => {
          assertHabitEditable(ws, h.id, s.conflicts);
          return startHabitProgram(ws, h.id, s.deviceId, zone, at);
        });
      return;
    }
    let result: HabitUndo = [];
    await change(async (ws, s) => {
      const current = assertHabitEditable(ws, h.id, s.conflicts);
      const previous = ws.habitLogs.find(
        (l) =>
          l.id === `${h.id}-day-${selectedDate}` &&
          l.status === 'progress' &&
          !l.deletedAt,
      );
      result =
        current.kind === 'check' && previous
          ? removeHabitLog(ws, previous.id)
          : await runOperation(
              addHabitLogProgram(
                ws,
                h.id,
                { date: selectedDate, timeZone: zone, amount: current.step },
                s.deviceId,
              ),
            );
    }, tr('打卡已保存'));
    setUndo(result);
  }
  async function skip(h: Habit, target: string) {
    let result: HabitUndo = [];
    await change(async (ws, s) => {
      assertHabitEditable(ws, h.id, s.conflicts);
      const existing = ws.habitLogs.find(
        (l) =>
          l.habitId === h.id &&
          l.date === target &&
          l.status === 'skipped' &&
          !l.deletedAt,
      );
      result = existing
        ? removeHabitLog(ws, existing.id)
        : await runOperation(
            addHabitLogProgram(
              ws,
              h.id,
              { date: target, timeZone: zone, status: 'skipped' },
              s.deviceId,
            ),
          );
    }, tr('打卡已保存'));
    setUndo(result);
  }
  async function management(
    h: Habit,
    action: 'pause' | 'archive' | 'up' | 'down',
  ) {
    await change(async (ws, s) => {
      const current = assertHabitEditable(ws, h.id, s.conflicts);
      if (canonical(current) !== canonical(h))
        throw new Error(tr('习惯已在其他位置修改，请重新打开'));
      if (action === 'pause')
        await runOperation(
          pauseHabitProgram(ws, h.id, today, !habitPaused(current, today)),
        );
      else if (action === 'archive') {
        await runOperation(pauseHabitProgram(ws, h.id, today, !h.archivedAt));
        await runOperation(
          updateHabitProgram(ws, h.id, {
            archivedAt: h.archivedAt ? null : new Date().toISOString(),
          }),
        );
      } else {
        const at = visible.findIndex((v) => v.id === h.id),
          other = visible[at + (action === 'up' ? -1 : 1)];
        if (!other) return;
        assertHabitEditable(ws, other.id, s.conflicts);
        // Normalize visible ordering to make ties after independent creations movable.
        const ordered = [...visible];
        [ordered[at], ordered[at + (action === 'up' ? -1 : 1)]] = [other, h];
        for (const [i, item] of ordered.entries()) {
          assertHabitEditable(ws, item.id, s.conflicts);
          await runOperation(updateHabitProgram(ws, item.id, { order: i }));
        }
      }
    }, tr('习惯已保存'));
  }
  function dayButtons(h: Habit, from: string, count: number, heatmap = false) {
    return (
      <div
        className={heatmap ? 'habit-heatmap' : 'habit-week'}
        aria-label={tr('打卡历史')}
      >
        {Array.from({ length: count }, (_, i) => shiftDate(from, i)).map(
          (day) => {
            const d = habitDay(
                h,
                day,
                heatmap ? detail!.value!.snapshot : finished,
              ),
              disabled =
                busy ||
                day > today ||
                day < h.startDate ||
                finished.blocked.has(h.id);
            return (
              <button
                type="button"
                key={day}
                className={`habit-day habit-day-${d.state}`}
                disabled={disabled}
                title={`${day} · ${states[d.state]} · ${displayAmount(h, d.amount)}`}
                aria-label={`${h.name} ${day} ${states[d.state]}`}
                onClick={() => setLogging({ habit: clone(h), date: day })}
              >
                {!heatmap && (
                  <span className="habit-day-date">
                    {dateTime(day + 'T12:00Z', 'UTC', { weekday: 'narrow' })}
                  </span>
                )}
                <span className="habit-day-tile">
                  {d.state === 'complete' ? (
                    <Check size={heatmap ? 11 : 14} />
                  ) : d.state === 'skipped' ? (
                    <span>−</span>
                  ) : d.state === 'partial' ? (
                    <span className="habit-partial-dot" />
                  ) : null}
                </span>
              </button>
            );
          },
        )}
      </div>
    );
  }
  const limited = compact
    ? visible.filter((h) => habitDay(h, today, index).due).slice(0, 3)
    : split
      ? visible.filter((h) => (h.kind === 'duration') === timeGoal)
      : visible;
  return (
    <section
      className={'habits-workspace' + (compact ? ' habits-compact panel' : '')}
    >
      {!compact && (
        <div className="goal-tabs">
          {split ? (
            <fieldset className="goal-appearance" aria-label={tr('目标与习惯')}>
              <button
                type="button"
                aria-pressed={timeGoal}
                onClick={() => setGoalTab('time')}
              >
                {tr('时间目标')}
              </button>
              <button
                type="button"
                aria-pressed={!timeGoal}
                onClick={() => setGoalTab('checks')}
              >
                {tr('习惯打卡')}
              </button>
            </fieldset>
          ) : (
            <strong>{tr('统一列表')}</strong>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setGrouping(split ? 'all' : 'split')}
          >
            {split ? tr('合并显示') : tr('分开显示')}
          </Button>
        </div>
      )}
      <div className="habit-toolbar">
        {!compact && (
          <fieldset className="goal-appearance" aria-label={tr('目标样式')}>
            <button
              type="button"
              aria-pressed={appearance === 'color'}
              onClick={() => setAppearance('color')}
            >
              {tr('彩色卡片')}
            </button>
            <button
              type="button"
              aria-pressed={appearance === 'focus'}
              onClick={() => setAppearance('focus')}
            >
              {tr('聚焦清单')}
            </button>
          </fieldset>
        )}
        {compact && (
          <div>
            <h2>{tr('今日习惯')}</h2>
          </div>
        )}
        {compact ? (
          <Button variant="ghost" onClick={openHabits}>
            {tr('查看全部')}
            <ChevronRight size={16} />
          </Button>
        ) : (
          <Button onClick={() => setEditing(null)}>
            <Plus size={17} />
            {createLabel}
          </Button>
        )}
      </div>
      {!compact && (
        <div className="habit-filters">
          <div className="habit-date-nav">
            <Button
              size="icon"
              variant="ghost"
              aria-label={tr('前一天')}
              onClick={() => setDate(shiftDate(date, -1))}
            >
              <ChevronLeft size={18} />
            </Button>
            <Input
              aria-label={tr('日期')}
              type="date"
              max={today}
              value={date}
              onChange={(e) => {
                if (e.target.value) setDate(e.target.value);
              }}
            />
            <Button
              size="icon"
              variant="ghost"
              disabled={date >= today}
              aria-label={tr('后一天')}
              onClick={() => setDate(shiftDate(date, 1))}
            >
              <ChevronRight size={18} />
            </Button>
            {date !== today && (
              <Button size="sm" variant="ghost" onClick={() => setDate(today)}>
                {tr('今天')}
              </Button>
            )}
          </div>
          <Picker
            label={tr('时段分组')}
            value={group}
            onChange={setGroup}
            options={[
              { value: 'all', label: tr('全部时段') },
              ...Object.entries(groups).map(([value, label]) => ({
                value,
                label,
              })),
            ]}
          />
          <Picker
            label={tr('状态')}
            value={status}
            onChange={setStatus}
            options={[
              { value: 'active', label: tr('使用中') },
              { value: 'archived', label: tr('已归档') },
            ]}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {undo.length > 0 && (
        <output className="habit-undo">
          <Check size={16} />
          {tr('打卡已保存')}
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await change(async (ws, s) => {
                  for (const c of undo)
                    assertHabitEditable(ws, c.after.habitId, s.conflicts);
                  await runOperation(undoHabitLogsProgram(ws, undo));
                }, tr('已撤销打卡'));
                setUndo([]);
              })
            }
          >
            <RotateCcw size={14} />
            {tr('撤销')}
          </Button>
        </output>
      )}
      {!limited.length && (
        <div className="habit-empty">
          <Target size={28} />
          <strong>
            {status === 'archived'
              ? tr('暂无归档习惯')
              : timeGoal
                ? tr('想把时间花在哪里？')
                : tr('给生活留下一点规律')}
          </strong>
          <p className="muted">
            {timeGoal
              ? tr('为阅读设一个下限，或给娱乐设一个上限。')
              : tr('阅读、运动或写日记，从一项习惯开始。')}
          </p>
          {status !== 'archived' && (
            <Button variant="outline" onClick={() => setEditing(null)}>
              <Plus size={16} />
              {createLabel}
            </Button>
          )}
        </div>
      )}
      <div className="habit-list" data-style={appearance}>
        {limited.map((h) => {
          const d = habitDay(h, selectedDate, progress),
            period = habitPeriod(h, selectedDate, progress),
            locked = index.blocked.has(h.id);
          const active = runningHabits.find((e) => e.habitId === h.id);
          const running = !!active;
          const range =
            d.goal?.bound && !d.goal.daysPerWeek ? d.goal : undefined;
          const scale = range?.upper ?? period.target;
          const inRange = range && periodLevel(h, selectedDate, progress);
          return (
            <article
              key={h.id}
              data-kind={h.kind}
              data-bound={inRange}
              className={'habit-card' + (period.complete ? ' is-complete' : '')}
              style={{ '--habit-color': h.color } as CSSProperties}
            >
              <div className="habit-card-top">
                <button
                  className="habit-heading"
                  onClick={() => setSelected(h.id)}
                >
                  <CategoryIcon
                    category={{ color: h.color, icon: h.icon, style: 'soft' }}
                    size={21}
                  />
                  <span>
                    <strong>{h.name}</strong>
                    <small>
                      {h.kind === 'duration'
                        ? d.goal?.match?.by === 'category'
                          ? tr('分类 · {{name}}', {
                              name:
                                w.categories.find(
                                  (c) => c.id === d.goal?.match?.id,
                                )?.name || '–',
                            })
                          : d.goal?.match?.by === 'tag'
                            ? '#' +
                              (w.tags.find((t) => t.id === d.goal?.match?.id)
                                ?.name || '–')
                            : tr('直接关联')
                        : groups[h.timeOfDay]}
                      {habitPaused(h, selectedDate) && <> · {tr('已暂停')}</>}
                    </small>
                  </span>
                </button>
                {!h.archivedAt && (
                  <Button
                    className="habit-primary"
                    disabled={
                      busy ||
                      locked ||
                      selectedDate > today ||
                      selectedDate < h.startDate ||
                      (h.kind === 'duration' && selectedDate !== today)
                    }
                    variant={
                      d.complete && h.kind === 'check' ? 'outline' : 'default'
                    }
                    onClick={() => void run(() => quick(h))}
                  >
                    {h.kind === 'duration' ? (
                      running ? (
                        <>
                          <Square size={15} />
                          {tr('结束')}
                        </>
                      ) : (
                        <>
                          <Play size={15} />
                          {tr('计时')}
                        </>
                      )
                    ) : h.kind === 'check' ? (
                      <>
                        <Check size={17} />
                        {d.complete ? tr('已完成') : tr('完成')}
                      </>
                    ) : (
                      <>
                        <Plus size={16} />
                        {number(h.step)} {unit(h)}
                      </>
                    )}
                  </Button>
                )}
              </div>
              <div className="habit-progress-label">
                <span>
                  {d.goal?.period === 'week' ? tr('本周进度') : tr('当日进度')}
                </span>
                <strong>
                  {d.goal?.daysPerWeek !== null &&
                  d.goal?.daysPerWeek !== undefined
                    ? tr('{{done}} / {{target}} 天', {
                        done: period.value,
                        target: period.target,
                      })
                    : displayAmount(h, period.value) +
                      ' / ' +
                      (range
                        ? goalLabel(h, range)
                        : displayAmount(h, period.target))}
                </strong>
              </div>
              <progress
                aria-label={tr('习惯进度')}
                max={scale}
                value={Math.min(period.value, scale)}
              />
              {range && d.due && !d.skipped && (
                <p className="goal-bound">
                  {inRange === 'over'
                    ? tr('已超出上限')
                    : inRange === 'below'
                      ? tr('尚未达到下限')
                      : range.bound === 'max'
                        ? tr('未超出上限')
                        : tr('在目标区间内')}
                </p>
              )}
              {selectedDate === today &&
                (running || d.entries.some((e) => !e.endedAt)) && (
                  <p className="habit-running">
                    <Clock3 size={14} />
                    {active && <LiveDuration starts={[active.startedAt]} />}
                    <span>{tr('含进行中的计时，结束后计入统计')}</span>
                  </p>
                )}
              {locked ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => showConflicts(h.id)}
                >
                  {tr('比较并解决')}
                </Button>
              ) : (
                dayButtons(h, recentStart, 7)
              )}
              {!compact && (
                <div className="habit-card-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy || locked || selectedDate < h.startDate}
                    onClick={() =>
                      setLogging({ habit: clone(h), date: selectedDate })
                    }
                  >
                    <Plus size={14} />
                    {tr('记录进度')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelected(h.id)}
                  >
                    <MoreHorizontal size={16} />
                    {tr('详情')}
                  </Button>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {editing !== undefined && (
        <HabitEditor
          habit={editing}
          timeGoal={timeGoal}
          onSaved={(kind) => {
            if (!editing) {
              if (split) setGoalTab(kind === 'duration' ? 'time' : 'checks');
              setStatus('active');
              setGroup('all');
            }
          }}
          state={state}
          today={today}
          zone={zone}
          change={change}
          close={() => setEditing(undefined)}
        />
      )}
      <Dialog
        open={!!selectedHabit}
        onOpenChange={(open) => {
          if (!open) setSelected('');
        }}
      >
        <DialogContent
          closeLabel={tr('关闭')}
          className="habit-detail-dialog"
          style={
            selectedHabit
              ? ({ '--habit-color': selectedHabit.color } as CSSProperties)
              : undefined
          }
        >
          <DialogTitle>{selectedHabit?.name}</DialogTitle>
          <DialogDescription>
            {selectedHabit?.notes ||
              tr('查看每一次投入，也可以补记过去的进度。')}
          </DialogDescription>
          {selectedHabit && details && (
            <>
              <div className="habit-detail-actions">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || index.blocked.has(selectedHabit.id)}
                  onClick={() => setEditing(clone(selectedHabit))}
                >
                  <Pencil size={15} />
                  {tr('编辑')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || index.blocked.has(selectedHabit.id)}
                  onClick={() => {
                    setSelected('');
                    schedule(selectedHabit.id);
                  }}
                >
                  <CalendarDays size={15} />
                  {tr('安排时间')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={
                    busy ||
                    !!selectedHabit.archivedAt ||
                    index.blocked.has(selectedHabit.id)
                  }
                  onClick={() =>
                    void run(() => management(selectedHabit, 'pause'))
                  }
                >
                  {habitPaused(selectedHabit, today) ? (
                    <Play size={15} />
                  ) : (
                    <Pause size={15} />
                  )}
                  {habitPaused(selectedHabit, today)
                    ? tr('恢复习惯')
                    : tr('暂停习惯')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || index.blocked.has(selectedHabit.id)}
                  onClick={() =>
                    void run(() => management(selectedHabit, 'archive'))
                  }
                >
                  <Archive size={15} />
                  {selectedHabit.archivedAt ? tr('取消归档') : tr('归档')}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={tr('上移')}
                  disabled={busy || visible[0]?.id === selectedHabit.id}
                  onClick={() =>
                    void run(() => management(selectedHabit, 'up'))
                  }
                >
                  <ArrowUp size={16} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={tr('下移')}
                  disabled={busy || visible.at(-1)?.id === selectedHabit.id}
                  onClick={() =>
                    void run(() => management(selectedHabit, 'down'))
                  }
                >
                  <ArrowDown size={16} />
                </Button>
              </div>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              {index.blocked.has(selectedHabit.id) && (
                <p className="form-error">
                  {tr('统计暂不包含冲突中的打卡，请先比较并解决。')}
                  <Button
                    variant="link"
                    onClick={() => {
                      const id = selectedHabit.id;
                      setSelected('');
                      showConflicts(id);
                    }}
                  >
                    {tr('比较并解决')}
                  </Button>
                </p>
              )}
              <div className="habit-detail-period">
                <Picker
                  label={tr('统计范围')}
                  value={String(span)}
                  onChange={(value) => setSpan(Number(value))}
                  options={[
                    { value: '28', label: tr('最近 28 天') },
                    { value: '90', label: tr('最近 90 天') },
                    { value: '365', label: tr('最近一年') },
                  ]}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void run(async () =>
                      getPlatform().exportFile(
                        `LifeLog-habits-${reportStart}-${today}.csv`,
                        await loadHabitsCsv(
                          { ...w, habits: [selectedHabit] },
                          reportStart,
                          today,
                          state.conflicts,
                        ),
                        'text/csv;charset=utf-8',
                      ),
                    )
                  }
                >
                  <Download size={15} />
                  CSV
                </Button>
              </div>
              <div className="habit-stat-grid">
                <div>
                  <strong>
                    {details.rate === null
                      ? '—'
                      : number(details.rate, {
                          style: 'percent',
                          maximumFractionDigits: 0,
                        })}
                  </strong>
                  <span>{tr('已结束周期完成率')}</span>
                </div>
                <div>
                  <strong>{displayAmount(selectedHabit, details.total)}</strong>
                  <span>{tr('期间累计')}</span>
                </div>
                <div>
                  <strong>{details.completedDays}</strong>
                  <span>{tr('达标天数')}</span>
                </div>
              </div>
              <p className="muted">
                {tr(
                  '已达标 {{done}} / {{total}} 个周期；当前未结束周期不计入完成率。',
                  { done: details.completed, total: details.periods },
                )}
              </p>
              {dayButtons(selectedHabit, reportStart, span, true)}
              <div className="habit-legend">
                <span>
                  <i className="habit-key-empty" />
                  {tr('未记录')}
                </span>
                <span>
                  <i className="habit-key-partial" />
                  {tr('部分完成')}
                </span>
                <span>
                  <i className="habit-key-complete" />
                  {tr('已达标')}
                </span>
                <span>− {tr('已跳过')}</span>
              </div>
              <p className="muted">
                {tr('未记录 {{empty}} 天 · 跳过 {{skipped}} 天', {
                  empty: details.unrecordedDays,
                  skipped: details.skippedDays,
                })}
              </p>
              <div className="habit-week-comparison">
                {[habitWeek(today), shiftDate(habitWeek(today), -7)].map(
                  (week, i) => {
                    const rows = details.rows.filter(
                      (d) => d.date >= week && d.date < shiftDate(week, 7),
                    );
                    return (
                      <div key={week}>
                        <span>
                          {i === 0 ? tr('本周截至今天') : tr('上周整周')}
                        </span>
                        <strong>
                          {displayAmount(
                            selectedHabit,
                            rows.reduce((sum, d) => sum + d.amount, 0),
                          )}
                        </strong>
                      </div>
                    );
                  },
                )}
              </div>
              <div className="habit-detail-actions">
                <Button
                  disabled={busy || index.blocked.has(selectedHabit.id)}
                  onClick={() =>
                    setLogging({ habit: clone(selectedHabit), date: today })
                  }
                >
                  <Plus size={16} />
                  {tr('记录进度')}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || index.blocked.has(selectedHabit.id)}
                  onClick={() => void run(() => skip(selectedHabit, today))}
                >
                  <SkipForward size={15} />
                  {habitDay(selectedHabit, today, detail!.value!.snapshot)
                    .skipped
                    ? tr('撤销跳过')
                    : tr('今天跳过')}
                </Button>
              </div>
              <h3>{tr('最近的打卡')}</h3>
              <div className="habit-history-list">
                {details.rows
                  .filter((d) => d.logs.length || d.entries.length)
                  .reverse()
                  .slice(0, 30)
                  .map((d) => (
                    <div key={d.date} className="habit-history-day">
                      <button
                        onClick={() =>
                          setLogging({
                            habit: clone(selectedHabit),
                            date: d.date,
                          })
                        }
                      >
                        <strong>{d.date}</strong>
                        <span>
                          {displayAmount(selectedHabit, d.amount)} ·{' '}
                          {states[d.state]}
                        </span>
                      </button>
                      {d.logs.map((log) => (
                        <div key={log.id} className="habit-history-log">
                          <span>
                            {log.status === 'skipped'
                              ? tr('已跳过')
                              : displayAmount(selectedHabit, log.amount)}
                            {log.note && <small>{log.note}</small>}
                          </span>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={tr('撤销这次打卡')}
                            disabled={
                              busy || index.blocked.has(selectedHabit.id)
                            }
                            onClick={() =>
                              void run(async () => {
                                let result: HabitUndo = [];
                                await change((ws, s) => {
                                  assertHabitEditable(
                                    ws,
                                    selectedHabit.id,
                                    s.conflicts,
                                  );
                                  if (
                                    canonical(
                                      ws.habitLogs.find((l) => l.id === log.id),
                                    ) !== canonical(log)
                                  )
                                    throw new Error(
                                      tr('打卡已在其他位置修改，请重新打开'),
                                    );
                                  result = removeHabitLog(ws, log.id);
                                }, tr('已撤销打卡'));
                                setUndo(result);
                              })
                            }
                          >
                            <Trash2 size={15} />
                          </Button>
                        </div>
                      ))}
                      {d.entries.map((e) => (
                        <button
                          className="habit-linked-entry"
                          key={e.id}
                          onClick={() => {
                            setSelected('');
                            openEntry(e);
                          }}
                        >
                          <Clock3 size={14} />
                          <span>{e.description || tr('时间记录')}</span>
                          <ChevronRight size={14} />
                        </button>
                      ))}
                    </div>
                  ))}
              </div>
              {selectedHabit.goals.length > 1 && (
                <details className="habit-extra">
                  <summary>{tr('目标调整历史')}</summary>
                  {selectedHabit.goals.map((goal) => (
                    <p key={goal.effectiveFrom}>
                      {goal.effectiveFrom} ·{' '}
                      {goal.period === 'week' ? tr('每周') : tr('每天')} ·{' '}
                      {goalLabel(selectedHabit, goal)}
                      {goal.daysPerWeek && (
                        <>
                          {' '}
                          ·{' '}
                          {tr('每周 {{count}} 天', { count: goal.daysPerWeek })}
                        </>
                      )}
                    </p>
                  ))}
                </details>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
      {logging && (
        <HabitLogEditor
          habit={logging.habit}
          date={logging.date}
          state={state}
          zone={zone}
          change={change}
          close={() => setLogging(undefined)}
          onUndo={setUndo}
          today={today}
        />
      )}
    </section>
  );
}
