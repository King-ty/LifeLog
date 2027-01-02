'use client';
import { run as runOperation } from '@/lib/operation';
import { EditorDialog, EditorCancel } from '@/components/editor-dialog';
import { ProjectPicker } from '@/components/project-picker';
import { DateTimeField } from '@/components/date-time-field';
import { useLocalRange } from '@/hooks/use-local-range';
import { useI18n } from '@/components/i18n-provider';
import { requestQuickCategory } from '@/lib/quick-category';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Play,
  Pencil,
  Trash2,
  RotateCcw,
  Clock3,
  Bell,
  Repeat2,
  CircleCheck,
  Circle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CategoryIcon, Field, Picker } from '@/components/timeflow-controls';
import { completeTaskProgram, updateTaskProgram } from '@/lib/tasks';
import { calendarMonth, dateOnlyCalendarTasks } from '@/lib/calendar-month';
import { taskInstant, taskPlan } from '@/lib/task-time';
import { PlanOutcomeActions } from '@/components/plan-outcome-actions';
import {
  canonical,
  clone,
  dateKey,
  ensureTags,
  localInput,
  shiftDate,
  timeLabel,
  validDate,
  type Entry,
  type Plan,
  type PlanSchedule,
  type Task,
  type Workspace,
} from '@/lib/core';
import {
  linkScheduleTime,
  scheduleTimeRange,
  validScheduleDuration,
  type ScheduleTimeAnchor,
  type ScheduleTimeFields,
} from '@/lib/schedule-time-form';
import {
  addPlanProgram,
  arrangeTaskProgram,
  calendarDates,
  calendarDay,
  calendarItems,
  layoutDay,
  occursOn,
  planList,
  planOverlaps,
  planStats,
} from '@/lib/plans';
import {
  createSeriesProgram,
  editOccurrenceProgram,
  expandedPlans,
  getPlan,
  recurrenceNames,
  type EditScope,
} from '@/lib/recurrence';
import { checkPendingPlan } from '@/lib/pending-plans';
import type { RecurrenceRule, PlanSeries } from '@/lib/core';
import type { LocalState } from '@/lib/browser-store';

export type CalendarNavigation = {
  date: string;
  view: 'day' | 'week' | 'month';
  actual: boolean;
  trash: boolean;
  dateTasks?: boolean;
};
type Props = {
  editorOnly?: boolean;
  reviewPlan?: Plan;
  onEditorClose?: () => void;
  onSaved?: (schedule: PlanSchedule) => void;
  navigationState?: CalendarNavigation;
  onNavigationChange?: (value: CalendarNavigation) => void;
  state: LocalState;
  zone: string;
  now: number;
  initialTaskId?: string | null;
  initialProjectId?: string | null;
  initialHabitId?: string | null;
  initialStart?: number;
  initialPlanId?: string | null;
  initialCreate?: boolean;
  initialDate?: string;
  change: (
    fn: (w: Workspace, s: LocalState) => unknown,
    message?: string,
  ) => Promise<unknown>;
  startPlan: (id: string) => Promise<unknown>;
  addRecord: (plan: Plan) => void;
  openEntry: (entry: Entry) => void;
  openTask: (id: string) => void;
  showConflicts: (entityId?: string) => void;
};
const PX = 1.05;

export function CalendarWorkspace({
  editorOnly = false,
  reviewPlan,
  onEditorClose,
  onSaved,
  state,
  zone,
  now,
  change,
  startPlan,
  addRecord,
  openEntry,
  openTask,
  showConflicts,
  initialTaskId,
  initialStart,
  initialPlanId,
  initialProjectId,
  initialHabitId,
  initialCreate = false,
  initialDate,
  navigationState,
  onNavigationChange,
}: Props) {
  const { tr, duration, message: localizeMessage } = useI18n();
  const DURATION_PRESETS: [number, string][] = [
    [15, tr('15 分钟')],
    [30, tr('30 分钟')],
    [60, tr('1 小时')],
    [90, tr('1.5 小时')],
    [120, tr('2 小时')],
  ];

  const weekdays = [
    tr('周一'),
    tr('周二'),
    tr('周三'),
    tr('周四'),
    tr('周五'),
    tr('周六'),
    tr('周日'),
  ];
  const raw = state.workspace,
    today = dateKey(now, zone);
  const initialHabit = raw.habits?.find((h) => h.id === initialHabitId);
  const initialTask = raw.tasks.find((t) => t.id === initialTaskId);
  const reviewSeries = reviewPlan?.occurrence
    ? raw.planSeries.find((s) => s.id === reviewPlan.occurrence?.seriesId)
    : undefined;
  const initialPlan =
    reviewPlan ||
    getPlan(raw, initialPlanId) ||
    (initialTask ? taskPlan(raw, initialTask) : undefined);
  const [date, setDate] = useState(
    initialPlan
      ? initialPlan.schedule.kind === 'timed'
        ? dateKey(initialPlan.schedule.start, zone)
        : initialPlan.schedule.startDate
      : raw.tasks.find((t) => t.id === initialTaskId)?.plannedDate ||
          initialDate ||
          navigationState?.date ||
          today,
  );
  const [view, setView] = useState<'day' | 'week' | 'month'>(
    () =>
      navigationState?.view ||
      (typeof window !== 'undefined' &&
      window.matchMedia('(max-width: 700px)').matches
        ? 'day'
        : 'week'),
  );
  const [dateTasks, setDateTasks] = useState(
    navigationState?.dateTasks ?? false,
  );
  const [actual, setActual] = useState(navigationState?.actual ?? true),
    [trash, setTrash] = useState(navigationState?.trash ?? false);
  useEffect(() => {
    onNavigationChange?.({ date, view, actual, trash, dateTasks });
  }, [date, view, actual, trash, dateTasks, onNavigationChange]);
  const [detailId, setDetailId] = useState<string | null>(
    initialPlanId || null,
  );
  const [scope, setScope] = useState<EditScope>('this');
  const [repeat, setRepeat] = useState<RecurrenceRule['frequency'] | 'none'>(
    reviewSeries?.recurrence.frequency || 'none',
  );
  const [until, setUntil] = useState(reviewSeries?.recurrence.until || '');
  const [remind, setRemind] = useState(
    initialPlan?.reminder
      ? String(initialPlan.reminder.minutesBefore)
      : initialTask?.reminder?.basis === 'planned'
        ? String(initialTask.reminder.minutesBefore)
        : 'none',
  );
  const [cancelPlan, setCancelPlan] = useState<Plan | null>(null);
  const [initialCreation] = useState(() => {
    if (reviewPlan?.schedule.kind === 'timed') {
      const { start, end, timeZone } = reviewPlan.schedule;
      return {
        start: Date.parse(start),
        end: Date.parse(end),
        zone: timeZone,
        task: undefined,
      };
    }
    if (
      !initialTaskId &&
      !initialProjectId &&
      !initialHabitId &&
      !initialCreate
    )
      return null;
    const task = raw.tasks.find((t) => t.id === initialTaskId);
    const instant = task ? taskInstant(raw, task) : null;
    const start = instant
      ? Date.parse(instant.at)
      : (initialStart ?? Math.floor(Date.now() / 60000) * 60000);
    return {
      start,
      end:
        initialPlan?.schedule.kind === 'timed'
          ? Date.parse(initialPlan.schedule.end)
          : start + (task?.estimateMinutes || 60) * 60000,
      task,
      zone: instant?.timeZone || zone,
    };
  });
  const [editing, setEditing] = useState<Plan | null | undefined>(
    reviewPlan || initialCreation
      ? initialPlan
        ? clone(initialPlan)
        : null
      : undefined,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [allowOverlap, setAllowOverlap] = useState(false);
  const [form, setForm] = useState({
    title:
      initialPlan?.title ||
      initialCreation?.task?.title ||
      initialHabit?.name ||
      '',
    notes:
      initialPlan?.notes ??
      initialCreation?.task?.notes ??
      initialHabit?.notes ??
      '',
    allDay: initialPlan?.schedule.kind === 'all-day',
    start:
      initialPlan?.schedule.kind === 'all-day'
        ? initialPlan.schedule.startDate
        : initialCreation
          ? localInput(initialCreation.start, initialCreation.zone)
          : '',
    end:
      initialPlan?.schedule.kind === 'all-day'
        ? shiftDate(initialPlan.schedule.endDate, -1)
        : initialCreation
          ? localInput(initialCreation.end, initialCreation.zone)
          : '',
    durationMinutes: String(
      initialCreation
        ? (initialCreation.end - initialCreation.start) / 60000
        : 60,
    ),
    timeZone: initialCreation?.zone || zone,
    projectId: initialPlan
      ? initialPlan.projectId || 'none'
      : initialCreation?.task?.projectId ||
        initialProjectId ||
        initialHabit?.projectId ||
        'none',
    categoryId: initialPlan
      ? initialPlan.categoryId || 'none'
      : initialCreation?.task?.categoryId || initialHabit?.categoryId || 'none',
    tags: (
      initialPlan?.tagIds ||
      initialCreation?.task?.tagIds ||
      initialHabit?.tagIds ||
      []
    )
      .map((id) => raw.tags.find((t) => t.id === id)?.name)
      .filter(Boolean)
      .join(', '),
    taskId: reviewPlan?.taskId || initialCreation?.task?.id || 'none',
  });
  const originalSeries = useRef<PlanSeries | null>(reviewSeries || null);
  const [originalTimes, setOriginalTimes] = useState<ScheduleTimeAnchor | null>(
    initialCreation,
  );
  const dragging = useRef<{ plan: Plan } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const dates = useMemo(() => calendarDates(date, view), [date, view]);
  const local = useLocalRange(
    state,
    editorOnly ? '' : dates[0],
    dates.at(-1)!,
    zone,
  );
  const panel = local.workspace ?? raw;
  const w = useMemo(
    () => ({
      ...panel,
      plans: expandedPlans(raw, dates[0], dates.at(-1)!, zone),
    }),
    [raw, panel, dates, zone],
  );
  const axis = useMemo(() => {
    try {
      return {
        days: view === 'month' ? [] : dates.map((d) => calendarDay(d, zone)),
        error: '',
      };
    } catch (e) {
      return {
        days: [],
        error: e instanceof Error ? e.message : tr('无法显示这个日期'),
      };
    }
  }, [dates, view, zone, tr]);
  useEffect(() => {
    if (scroller.current && view !== 'month')
      scroller.current.scrollTop = 8 * 60 * PX;
  }, [view, date]);
  const excluded = useMemo(
    () =>
      state.conflicts
        .filter((c) => c.collection === 'entries')
        .map((c) => c.entityId),
    [state.conflicts],
  );
  const dateOnly = useMemo(
    () => (dateTasks ? dateOnlyCalendarTasks(raw) : []),
    [raw, dateTasks],
  );
  const month = useMemo(
    () =>
      view === 'month'
        ? calendarMonth(w, dates, zone, now, { actual, excluded, dateOnly })
        : [],
    [w, dates, zone, now, actual, excluded, dateOnly, view],
  );
  const items = useMemo(
    () =>
      view === 'month'
        ? []
        : calendarItems(w, now, actual, excluded).map((item) =>
            item.entry && !item.entry.description
              ? { ...item, title: tr('未填写内容') }
              : item,
          ),
    [w, now, actual, excluded, tr, view],
  );
  const detail = w.plans.find((p) => p.id === detailId);
  const stats = detail ? planStats(w, detail.id, now, excluded) : null;
  const locked = (id: string) =>
    state.conflicts.some(
      (c) =>
        (c.collection === 'plans' && c.entityId === id) ||
        (c.collection === 'planSeries' &&
          c.entityId === getPlan(raw, id)?.occurrence?.seriesId),
    );
  const color = (id: string | null) =>
    w.categories.find((c) => c.id === id)?.color || '#8293a2';
  const tint = (id: string | null) =>
    ({ '--event-color': color(id) }) as CSSProperties;
  const tags = (text: string) =>
    text
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean);
  function fill(plan: Plan | null, schedule: PlanSchedule, task?: Task) {
    const z = schedule.kind === 'timed' ? schedule.timeZone : zone;
    setOriginalTimes(
      schedule.kind === 'timed'
        ? {
            start: Date.parse(schedule.start),
            end: Date.parse(schedule.end),
            zone: z,
          }
        : null,
    );
    setForm({
      title: plan?.title || task?.title || '',
      notes: plan?.notes || '',
      allDay: schedule.kind === 'all-day',
      start:
        schedule.kind === 'timed'
          ? localInput(schedule.start, z)
          : schedule.startDate,
      end:
        schedule.kind === 'timed'
          ? localInput(schedule.end, z)
          : shiftDate(schedule.endDate, -1),
      durationMinutes:
        schedule.kind === 'timed'
          ? String(
              (Date.parse(schedule.end) - Date.parse(schedule.start)) / 60000,
            )
          : '60',
      timeZone: z,
      projectId:
        (plan ? plan.projectId : task ? task.projectId : initialProjectId) ||
        'none',
      categoryId: plan?.categoryId || task?.categoryId || 'none',
      tags: (plan?.tagIds || task?.tagIds || [])
        .map((id) => w.tags.find((t) => t.id === id)?.name)
        .filter(Boolean)
        .join(', '),
      taskId: plan?.taskId || task?.id || 'none',
    });
    const series = raw.planSeries.find(
      (s) => s.id === plan?.occurrence?.seriesId,
    );
    originalSeries.current = series ? clone(series) : null;
    setRepeat(series?.recurrence.frequency || 'none');
    setUntil(series?.recurrence.until || '');
    setRemind(plan?.reminder ? String(plan.reminder.minutesBefore) : 'none');
    setScope('this');
    setEditing(plan ? clone(plan) : null);
    setDetailId(null);
    setError('');
    setAllowOverlap(false);
  }
  function handleCreate(at?: number, allDayDate?: string, task?: Task) {
    try {
      if (allDayDate)
        fill(
          null,
          {
            kind: 'all-day',
            startDate: allDayDate,
            endDate: shiftDate(allDayDate, 1),
          },
          task,
        );
      else {
        // Read the clock when opening the form, including after a suspended tab.
        // oxlint-disable-next-line react/react-compiler -- handleCreate is only called by click handlers; use the live clock after suspension.
        const start = at ?? Math.floor(Date.now() / 60000) * 60000;
        fill(
          null,
          {
            kind: 'timed',
            start: new Date(start).toISOString(),
            end: new Date(
              start + (task?.estimateMinutes || 60) * 60000,
            ).toISOString(),
            timeZone: zone,
          },
          task,
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('无法创建日程'));
    }
  }
  function scheduleFromForm(): PlanSchedule {
    if (form.allDay) {
      if (
        !validDate(form.start) ||
        !validDate(form.end) ||
        form.end < form.start
      )
        throw new Error(tr('请选择有效的开始和结束日期'));
      return {
        kind: 'all-day',
        startDate: form.start,
        endDate: shiftDate(form.end, 1),
      };
    }
    const range = scheduleTimeRange(form, originalTimes);
    if (range.end <= range.start)
      throw new Error(tr('结束时间必须晚于开始时间'));
    if (!validScheduleDuration(form.durationMinutes))
      throw new Error(tr('请输入大于 0 的持续分钟数'));
    // A partial/invalid duration must never leave an old end silently saveable.
    if (
      Math.abs(
        (range.end - range.start) / 60000 - Number(form.durationMinutes),
      ) > 0.000001
    )
      throw new Error(tr('请检查持续时长和结束时间'));
    return {
      kind: 'timed',
      start: new Date(range.start).toISOString(),
      end: new Date(range.end).toISOString(),
      timeZone: form.timeZone,
    };
  }
  function changeTime(field: keyof ScheduleTimeFields, value: string) {
    if (form.allDay) {
      setForm({ ...form, [field]: value });
      return;
    }
    const next = linkScheduleTime(form, field, value, originalTimes);
    setOriginalTimes(next.anchor);
    setForm(next.fields);
  }
  let previewSchedule: PlanSchedule | null = null;
  let overlaps: Plan[] = [];
  let previewError = '';
  try {
    if (editing !== undefined) {
      previewSchedule = scheduleFromForm();
      overlaps = planOverlaps(w, previewSchedule, zone, editing?.id);
    }
  } catch (e) {
    // Native date inputs can emit partial years/ranges while editing. Keep the
    // editor mounted so users can correct them instead of crashing the app.
    previewError = e instanceof Error ? e.message : tr('请检查日程日期和时间');
  }
  const timeChanged =
    !editing || canonical(previewSchedule) !== canonical(editing.schedule);
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('操作失败'));
    } finally {
      setBusy(false);
    }
  }
  function currentPlan(ws: Workspace, expected: Plan) {
    const current = getPlan(ws, expected.id);
    if (canonical(current) !== canonical(expected))
      throw new Error(
        tr('日程已在其他位置修改，请保留输入并重新打开，避免覆盖新内容'),
      );
    return current!;
  }
  function checkSeries(ws: Workspace, p: Plan, selectedScope: EditScope) {
    if (
      p.occurrence &&
      selectedScope !== 'this' &&
      canonical(ws.planSeries.find((s) => s.id === p.occurrence!.seriesId)) !==
        canonical(originalSeries.current)
    )
      throw new Error(
        tr('重复规则已在其他位置修改，请保留输入后重新打开，避免覆盖新内容'),
      );
  }
  function prepareCancel(p: Plan) {
    const series = raw.planSeries.find((s) => s.id === p.occurrence?.seriesId);
    originalSeries.current = series ? clone(series) : null;
    setCancelPlan(p);
    setScope('this');
  }
  async function save() {
    const schedule = scheduleFromForm();
    // Pre-check so overlap errors stay inline instead of also floating over
    // the dialog's Save button; change() still re-checks the latest state.
    if (
      timeChanged &&
      !allowOverlap &&
      planOverlaps(raw, schedule, zone, editing?.id).length
    )
      throw new Error(tr('与已有日程重叠；可调整时间，或勾选允许重叠后保存'));
    await change(async (ws, local) => {
      if (
        timeChanged &&
        !allowOverlap &&
        planOverlaps(ws, schedule, zone, editing?.id).length
      )
        throw new Error(tr('与已有日程重叠；可调整时间，或勾选允许重叠后保存'));
      if (
        initialCreation?.task &&
        canonical(ws.tasks.find((t) => t.id === initialCreation.task!.id)) !==
          canonical(initialCreation.task)
      )
        throw new Error(tr('任务已在其他位置修改，请重新打开后操作'));
      const input = {
        ...(initialHabitId ? { habitId: initialHabitId } : {}),
        projectId: form.projectId === 'none' ? null : form.projectId,
        title: form.title,
        notes: form.notes,
        schedule,
        categoryId: form.categoryId === 'none' ? null : form.categoryId,
        taskId: initialTaskId || (form.taskId === 'none' ? null : form.taskId),
        tags: tags(form.tags),
        reminder:
          remind === 'none'
            ? null
            : {
                minutesBefore: Number(remind),
                timeZone: form.allDay
                  ? editing?.reminder?.timeZone || zone
                  : form.timeZone,
              },
      };
      if (editing) {
        if (reviewPlan) checkPendingPlan(ws, reviewPlan, zone, local.conflicts);
        currentPlan(ws, editing);
        checkSeries(ws, editing, scope);
        const { tags: names, ...fields } = input;
        const next = await runOperation(
          editOccurrenceProgram(
            ws,
            editing.id,
            { ...fields, tagIds: ensureTags(ws, names) },
            scope,
            editing.occurrence && repeat !== 'none'
              ? { frequency: repeat, until: until || null }
              : undefined,
          ),
        );
        if (!editing.occurrence && repeat !== 'none' && next) {
          const series = await runOperation(
            createSeriesProgram(ws, next, {
              frequency: repeat,
              until: until || null,
            }),
          );
          next.occurrence = {
            seriesId: series.id,
            date:
              series.schedule.kind === 'timed'
                ? dateKey(series.schedule.start, series.schedule.timeZone)
                : series.schedule.startDate,
          };
        }
      } else {
        const p = initialTaskId
          ? await runOperation(
              arrangeTaskProgram(ws, initialTaskId, input, local.deviceId),
            )
          : await runOperation(addPlanProgram(ws, input, local.deviceId));
        if (repeat !== 'none') {
          await runOperation(
            createSeriesProgram(ws, p, {
              frequency: repeat,
              until: until || null,
            }),
          );
          ws.plans = ws.plans.filter((v) => v.id !== p.id);
        }
      }
    }, tr('日程已保存'));
    setEditing(undefined);
    onSaved?.(schedule);
  }
  async function removeOrRestore(p: Plan, selectedScope: EditScope = scope) {
    await change(
      async (ws) => {
        currentPlan(ws, p);
        checkSeries(ws, p, selectedScope);
        await runOperation(
          editOccurrenceProgram(
            ws,
            p.id,
            { deletedAt: p.deletedAt ? null : new Date().toISOString() },
            p.occurrence ? selectedScope : 'this',
          ),
        );
      },
      p.deletedAt ? tr('日程已恢复') : tr('日程已取消，实际记录保留'),
    );
    setDetailId(null);
    setCancelPlan(null);
  }
  function navigate(step: number) {
    if (view === 'month') {
      const d = new Date(date.slice(0, 8) + '01T12:00Z');
      d.setUTCMonth(d.getUTCMonth() + step);
      setDate(d.toISOString().slice(0, 10));
    } else setDate(shiftDate(date, step * (view === 'week' ? 7 : 1)));
  }
  function scheduleLabel(p: Plan) {
    const s = p.schedule;
    return s.kind === 'all-day'
      ? tr('{{value0}} 至 {{value1}} · 全天', {
          value0: s.startDate,
          value1: shiftDate(s.endDate, -1),
        })
      : `${localInput(s.start, zone).replace('T', ' ')} — ${localInput(s.end, zone).replace('T', ' ')}`;
  }
  function drop(at: number, e: React.DragEvent) {
    e.preventDefault();
    const data = dragging.current;
    dragging.current = null;
    if (data?.plan && !locked(data.plan.id)) {
      const p = data.plan,
        span =
          p.schedule.kind === 'timed'
            ? Date.parse(p.schedule.end) - Date.parse(p.schedule.start)
            : 3600000;
      fill(p, {
        kind: 'timed',
        start: new Date(at).toISOString(),
        end: new Date(at + span).toISOString(),
        timeZone: zone,
      });
    }
  }
  const taskLocked = (id: string) =>
    state.conflicts.some((c) => c.collection === 'tasks' && c.entityId === id);
  function taskChip(task: Task) {
    return (
      <button
        key={'task:' + task.id}
        className={
          'cal-chip cal-task-chip ' + (task.completedAt ? 'is-completed' : '')
        }
        style={tint(task.categoryId)}
        onClick={() => openTask(task.id)}
      >
        {task.completedAt ? <CircleCheck size={13} /> : <Circle size={13} />}
        {task.plannedAt && (
          <time>{timeLabel(task.plannedAt.at, zone)}</time>
        )}{' '}
        {task.title}
      </button>
    );
  }
  async function toggleTask(task: Task) {
    await change(
      async (ws) => {
        if (
          canonical(ws.tasks.find((t) => t.id === task.id)) !== canonical(task)
        )
          throw new Error(tr('任务已在其他位置修改，请重新打开后操作'));
        if (task.completedAt)
          await runOperation(
            updateTaskProgram(ws, task.id, { completedAt: null }),
          );
        else await runOperation(completeTaskProgram(ws, task.id));
      },
      task.completedAt ? tr('任务已重新打开') : tr('任务已完成，计时记录保留'),
    );
  }
  function planChip(p: Plan) {
    return (
      <button
        key={p.id}
        className="cal-chip"
        style={tint(p.categoryId)}
        onClick={() => {
          setError('');
          setDetailId(p.id);
        }}
        title={scheduleLabel(p)}
      >
        {p.schedule.kind === 'timed' && (
          <span>{timeLabel(p.schedule.start, zone)}</span>
        )}{' '}
        {p.title}
        {p.outcome
          ? p.outcome.status === 'completed'
            ? tr(' · 已完成')
            : tr(' · 已跳过')
          : ''}
        {locked(p.id) ? tr(' · 冲突') : ''}
      </button>
    );
  }
  return (
    <div className="calendar-workspace" aria-busy={local.loading}>
      {local.loading && <p aria-live="polite">{tr('正在打开本机工作区…')}</p>}
      {local.error && <p role="alert">{local.error}</p>}
      {!editorOnly && (
        <>
          <div className="calendar-toolbar">
            <div className="calendar-period">
              <Button variant="outline" onClick={() => setDate(today)}>
                {tr('今天')}
              </Button>
              <Button
                variant="ghost"
                aria-label={tr('上一页日历')}
                onClick={() => navigate(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="ghost"
                aria-label={tr('下一页日历')}
                onClick={() => navigate(1)}
              >
                <ChevronRight />
              </Button>
              <h2>
                {view === 'month'
                  ? date.slice(0, 7)
                  : view === 'day'
                    ? date
                    : `${dates[0]} — ${dates.at(-1)?.slice(5)}`}
              </h2>
              <Input
                type="date"
                aria-label={tr('跳转日历日期')}
                value={date}
                onChange={(e) => {
                  if (validDate(e.target.value)) setDate(e.target.value);
                }}
              />
            </div>
            <div className="calendar-tools">
              <Tabs
                value={view}
                onValueChange={(v) => setView(v as typeof view)}
              >
                <TabsList>
                  <TabsTrigger value="day">{tr('日')}</TabsTrigger>
                  <TabsTrigger value="week">{tr('周')}</TabsTrigger>
                  <TabsTrigger value="month">{tr('月')}</TabsTrigger>
                </TabsList>
              </Tabs>
              <Button className="primary" onClick={() => handleCreate()}>
                <Plus size={16} />
                {tr('新建日程')}
              </Button>
            </div>
          </div>
          <div className="calendar-options">
            <span>
              {zone} {tr(' · 周一开始')}
            </span>
            <label>
              <input
                type="checkbox"
                checked={actual}
                onChange={(e) => setActual(e.target.checked)}
              />
              {tr('显示实际记录')}
            </label>
            <label>
              <input
                type="checkbox"
                checked={dateTasks}
                onChange={(e) => setDateTasks(e.target.checked)}
              />
              {tr('显示仅日期待办')}
            </label>
            <span className="cal-key-plan">{tr('计划')}</span>
            <span className="cal-key-actual">{tr('实际')}</span>
            <Button variant="ghost" onClick={() => setTrash(!trash)}>
              <Trash2 size={15} />
              {trash ? tr('返回日历') : tr('已取消日程')}
            </Button>
          </div>
          {error && editing === undefined && !detail && (
            <p role="alert" className="form-error">
              {localizeMessage(error)}
            </p>
          )}
          <div className="calendar-layout">
            <section className="calendar-main panel">
              {trash ? (
                <div className="cal-trash">
                  <h2>{tr('已取消日程')}</h2>
                  {planList(w, { deleted: true }, zone).map((p) => (
                    <div key={p.id}>
                      {planChip(p)}
                      <Button
                        variant="ghost"
                        disabled={busy || locked(p.id)}
                        onClick={() =>
                          void run(() => removeOrRestore(p, 'this'))
                        }
                      >
                        <RotateCcw size={15} />
                        {tr('恢复')}
                      </Button>
                    </div>
                  ))}
                  {!w.plans.some((p) => p.deletedAt) && (
                    <p className="muted">{tr('没有已取消的日程')}</p>
                  )}
                </div>
              ) : view === 'month' ? (
                <div className="cal-month-wrap">
                  <div className="cal-month">
                    <div className="cal-month-weekdays">
                      {weekdays.map((d) => (
                        <span key={d}>{d}</span>
                      ))}
                    </div>
                    <div className="cal-month-days">
                      {month.map(({ day, plans, tasks, recordCount }) => {
                        return (
                          <article
                            key={day}
                            className={
                              (day === today ? 'is-today ' : '') +
                              (day.slice(0, 7) !== date.slice(0, 7)
                                ? 'other-month'
                                : '')
                            }
                          >
                            <header>
                              <button
                                onClick={() => {
                                  setDate(day);
                                  setView('day');
                                }}
                                aria-label={tr('查看 {{value0}}', {
                                  value0: day,
                                })}
                              >
                                {Number(day.slice(-2))}
                              </button>
                              <button
                                aria-label={tr('{{value0}} 新建日程', {
                                  value0: day,
                                })}
                                onClick={() => handleCreate(undefined, day)}
                              >
                                <Plus size={15} />
                              </button>
                            </header>
                            {plans.slice(0, 4).map(planChip)}
                            {tasks
                              .slice(0, Math.max(0, 4 - plans.length))
                              .map(taskChip)}
                            {plans.length + tasks.length > 4 && (
                              <button
                                className="cal-more"
                                onClick={() => {
                                  setDate(day);
                                  setView('day');
                                }}
                              >
                                {tr('还有 ')}
                                {tr('事项数量', {
                                  count: plans.length + tasks.length - 4,
                                })}
                              </button>
                            )}
                            {recordCount > 0 && (
                              <button
                                className="cal-more"
                                onClick={() => {
                                  setDate(day);
                                  setView('day');
                                }}
                              >
                                {tr('记录数量', { count: recordCount })}
                              </button>
                            )}
                            {!plans.length && !tasks.length && (
                              <button
                                className="cal-month-add"
                                onClick={() => handleCreate(undefined, day)}
                              >
                                {tr('添加日程')}
                              </button>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : axis.error ? (
                <p role="alert" className="form-error">
                  {localizeMessage(axis.error)}
                  {tr('，可切换月视图或选择其他日期。')}
                </p>
              ) : (
                <div
                  className={
                    'calendar-scroll ' + (view === 'week' ? 'is-week' : '')
                  }
                  ref={scroller}
                >
                  <div className="calendar-sheet">
                    <div
                      className="cal-day-headings"
                      style={{
                        gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {dates.map((day) => (
                        <div
                          key={day}
                          className={day === today ? 'is-today' : ''}
                        >
                          <button
                            className="cal-day-title"
                            onClick={() => {
                              setDate(day);
                              setView('day');
                            }}
                          >
                            {
                              weekdays[
                                (new Date(day + 'T12:00Z').getUTCDay() + 6) % 7
                              ]
                            }{' '}
                            <strong>{day.slice(5)}</strong>
                            {day === today && <small>{tr('今天')}</small>}
                          </button>
                          <div className="cal-all-day">
                            {dateOnly
                              .filter((t) => t.plannedDate === day)
                              .map(taskChip)}
                            {w.plans
                              .filter(
                                (p) =>
                                  !p.deletedAt &&
                                  p.schedule.kind === 'all-day' &&
                                  occursOn(p.schedule, day, zone),
                              )
                              .map(planChip)}
                            <button
                              className="cal-all-day-add"
                              onClick={() => handleCreate(undefined, day)}
                            >
                              {tr('＋ 全天日程')}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div
                      className="cal-day-columns"
                      style={{
                        gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {axis.days.map((day) => (
                        <div
                          key={day.date}
                          className={
                            'cal-day-column ' +
                            (day.date === today ? 'is-today' : '')
                          }
                          style={{ height: day.minutes * PX }}
                        >
                          {day.slots.map((at) => (
                            <button
                              key={at}
                              className="cal-time-slot"
                              style={{
                                top: ((at - day.start) / 60000) * PX,
                                height:
                                  Math.min(30, (day.end - at) / 60000) * PX,
                              }}
                              aria-label={tr(
                                '{{value0}} {{value1}} 新建日程 ({{value2}})',
                                {
                                  value0: day.date,
                                  value1: timeLabel(at, zone),
                                  value2: new Date(at).toISOString(),
                                },
                              )}
                              title={`${localInput(at, zone)} · ${new Date(at).toISOString()}`}
                              onClick={() => handleCreate(at)}
                              onDragOver={(e) => {
                                if (dragging.current) e.preventDefault();
                              }}
                              onDrop={(e) => drop(at, e)}
                            >
                              <span>{timeLabel(at, zone)}</span>
                            </button>
                          ))}
                          {layoutDay(items, day.start, day.end).map((item) =>
                            item.task ? (
                              <div
                                key={'task:' + item.id}
                                className={
                                  'cal-task-point ' +
                                  (item.task.completedAt ? 'is-completed' : '')
                                }
                                style={{
                                  ...tint(item.categoryId),
                                  top: Math.min(
                                    item.top * PX,
                                    day.minutes * PX - 34,
                                  ),
                                  left: `calc(${44 * (1 - item.lane / item.lanes)}px + ${(100 * item.lane) / item.lanes}%)`,
                                  width: `calc(${100 / item.lanes}% - ${46 / item.lanes + 2}px)`,
                                }}
                              >
                                <button
                                  className="cal-point-check"
                                  disabled={busy || taskLocked(item.id)}
                                  aria-label={
                                    (item.task.completedAt
                                      ? tr('重新打开任务：')
                                      : tr('完成任务：')) + item.title
                                  }
                                  onClick={() =>
                                    void run(() => toggleTask(item.task!))
                                  }
                                >
                                  {item.task.completedAt ? (
                                    <CircleCheck size={17} />
                                  ) : (
                                    <Circle size={17} />
                                  )}
                                </button>
                                <button
                                  className="cal-point-title"
                                  onClick={() => openTask(item.id)}
                                  title={item.title}
                                >
                                  <time>{timeLabel(item.start, zone)}</time>{' '}
                                  {item.title}
                                  {taskLocked(item.id) ? tr(' · 冲突') : ''}
                                </button>
                              </div>
                            ) : (
                              <button
                                key={item.kind + item.id}
                                className={
                                  'cal-event ' +
                                  (item.kind === 'entry'
                                    ? 'is-actual'
                                    : 'is-plan')
                                }
                                data-narrow={
                                  item.lanes > 1 ? 'true' : undefined
                                }
                                style={
                                  {
                                    ...tint(item.categoryId),
                                    top: item.top * PX,
                                    '--lane-height': `${Math.max(item.height * PX - 2, 18)}px`,
                                    '--lane-left': `calc(${44 * (1 - item.lane / item.lanes)}px + ${(100 * item.lane) / item.lanes}%)`,
                                    '--lane-width': `calc(${100 / item.lanes}% - ${46 / item.lanes + 2}px)`,
                                  } as CSSProperties
                                }
                                title={tr(
                                  '{{value0}} · {{value1}}\n{{value2}} — {{value3}}',
                                  {
                                    value0: tr(
                                      item.kind === 'entry' ? '实际' : '计划',
                                    ),
                                    value1: item.title,
                                    value2: localInput(item.start, zone),
                                    value3: localInput(item.end, zone),
                                  },
                                )}
                                aria-label={tr(
                                  '{{value0}} · {{value1}}，{{value2}} — {{value3}}',
                                  {
                                    value0: tr(
                                      item.kind === 'entry' ? '实际' : '计划',
                                    ),
                                    value1: item.title,
                                    value2: timeLabel(item.start, zone),
                                    value3: timeLabel(item.end, zone),
                                  },
                                )}
                                onClick={() => {
                                  setError('');
                                  if (item.plan) setDetailId(item.plan.id);
                                  else if (item.entry) openEntry(item.entry);
                                }}
                                draggable={!!item.plan && !locked(item.id)}
                                onDragStart={(e) => {
                                  if (item.plan) {
                                    dragging.current = {
                                      plan: clone(item.plan),
                                    };
                                    e.dataTransfer.setData(
                                      'text/plain',
                                      item.plan.id,
                                    );
                                    e.dataTransfer.effectAllowed = 'move';
                                  }
                                }}
                                onDragEnd={() => {
                                  dragging.current = null;
                                }}
                              >
                                <strong>
                                  {item.kind === 'entry' && (
                                    <span className="cal-kind">
                                      {tr('实际 · ')}
                                    </span>
                                  )}
                                  {item.title}
                                  {item.plan?.outcome
                                    ? item.plan.outcome.status === 'completed'
                                      ? tr(' · 已完成')
                                      : tr(' · 已跳过')
                                    : ''}
                                </strong>
                                {item.height > 32 && (
                                  <span>
                                    {timeLabel(item.start, zone)}–
                                    {timeLabel(item.end, zone)}
                                    {item.plan && locked(item.id)
                                      ? tr(' · 冲突')
                                      : ''}
                                  </span>
                                )}
                              </button>
                            ),
                          )}
                          {day.start <= now && now < day.end && (
                            <div
                              className="cal-now"
                              style={{ top: ((now - day.start) / 60000) * PX }}
                            >
                              <span />
                              <time dateTime={new Date(now).toISOString()}>
                                {timeLabel(now, zone)}
                              </time>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
          <Dialog
            open={!!detail}
            onOpenChange={(open) => {
              if (!open && !busy) setDetailId(null);
            }}
          >
            <DialogContent
              closeLabel={tr('关闭')}
              className="editor-dialog cal-detail"
            >
              <DialogTitle>{detail?.title}</DialogTitle>
              <DialogDescription>
                {detail ? scheduleLabel(detail) : ''} {tr(' · 显示时区 ')}
                {zone}
              </DialogDescription>
              {detail && stats && (
                <>
                  {detail.outcome && (
                    <p className="plan-outcome-label">
                      {detail.outcome.status === 'completed'
                        ? tr('✓ 已完成')
                        : tr('已跳过')}{' '}
                      · {localInput(detail.outcome.at, zone).replace('T', ' ')}
                    </p>
                  )}
                  <p className="cal-detail-notes">
                    {detail.notes || tr('暂无备注')}
                  </p>
                  <div className="cal-detail-meta">
                    <span
                      style={tint(detail.categoryId)}
                      className="cal-category-badge"
                    >
                      {w.categories.find((c) => c.id === detail.categoryId)
                        ?.name || tr('未分类')}
                    </span>
                    {detail.tagIds.map((id) => (
                      <span key={id}>
                        #{w.tags.find((t) => t.id === id)?.name}
                      </span>
                    ))}
                    {detail.taskId && (
                      <span>
                        {tr('任务：')}
                        {w.tasks.find((t) => t.id === detail.taskId)?.title}
                      </span>
                    )}
                  </div>
                  {detail.occurrence && (
                    <p className="muted">
                      ↻{' '}
                      {tr(
                        recurrenceNames[
                          raw.planSeries.find(
                            (s) => s.id === detail.occurrence!.seriesId,
                          )!.recurrence.frequency
                        ],
                      )}{' '}
                      {tr('· 创建时区')}{' '}
                      {detail.schedule.kind === 'timed'
                        ? detail.schedule.timeZone
                        : tr('全天日期')}{' '}
                      {tr('· 每次分别记录投入')}
                    </p>
                  )}
                  {detail.reminder && (
                    <p className="muted">
                      {tr('提醒：')}
                      {detail.reminder.minutesBefore === 0
                        ? tr('开始时')
                        : tr('提前 {{value0}} 分钟', {
                            value0: detail.reminder.minutesBefore,
                          })}
                      {detail.schedule.kind === 'all-day'
                        ? tr('（当天 09:00）')
                        : ''}
                    </p>
                  )}
                  <div className="cal-effort">
                    <span>
                      {tr('计划')}{' '}
                      <strong>
                        {stats.plannedMs === null
                          ? tr('全天')
                          : duration(stats.plannedMs)}
                      </strong>
                    </span>
                    <span>
                      {tr('实际 ')}
                      <strong>{duration(stats.actualMs)}</strong>
                    </span>
                    {stats.runningMs > 0 && (
                      <span>
                        {tr('计时中 ')}
                        {duration(stats.runningMs)}
                      </span>
                    )}
                  </div>
                  {stats.entries.map((e) => (
                    <button
                      className="cal-linked-entry"
                      key={e.id}
                      onClick={() => {
                        setDetailId(null);
                        openEntry(e);
                      }}
                    >
                      <Clock3 size={15} />
                      {localInput(e.startedAt, zone).replace('T', ' ')} ·{' '}
                      {e.description || tr('未填写内容')} ·{' '}
                      {e.endedAt
                        ? duration(
                            Date.parse(e.endedAt) - Date.parse(e.startedAt),
                          )
                        : tr('计时中')}
                    </button>
                  ))}
                  {error && (
                    <p role="alert" className="form-error">
                      {localizeMessage(error)}
                    </p>
                  )}
                  {locked(detail.id) ? (
                    <Button onClick={() => showConflicts(detail.id)}>
                      {tr('处理同步冲突')}
                    </Button>
                  ) : detail.deletedAt ? (
                    <Button
                      disabled={busy}
                      onClick={() => {
                        if (detail.occurrence) {
                          prepareCancel(detail);
                        } else void run(() => removeOrRestore(detail));
                      }}
                    >
                      <RotateCcw size={16} />
                      {tr('恢复日程')}
                    </Button>
                  ) : (
                    <div className="cal-detail-actions">
                      <PlanOutcomeActions
                        plan={detail}
                        change={change}
                        disabled={busy}
                      />
                      <Button
                        className="primary"
                        disabled={busy || !!detail.outcome}
                        onClick={() =>
                          void run(async () => {
                            await startPlan(detail.id);
                            setDetailId(null);
                          })
                        }
                      >
                        <Play size={16} />
                        {tr('开始计时')}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setDetailId(null);
                          addRecord(detail);
                        }}
                      >
                        {tr('补记实际')}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => fill(detail, detail.schedule)}
                      >
                        <Pencil size={16} />
                        {tr('编辑／改期')}
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          if (detail.occurrence) {
                            prepareCancel(detail);
                          } else void run(() => removeOrRestore(detail));
                        }}
                      >
                        <Trash2 size={16} />
                        {tr('取消日程')}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </DialogContent>
          </Dialog>
          {trash &&
            raw.planSeries
              .filter((s) => s.deletedAt)
              .map((s) => (
                <div className="cal-linked-entry" key={s.id}>
                  <span>
                    ↻ {s.title} {tr(' · 整组已取消')}
                  </span>
                  <Button
                    variant="outline"
                    disabled={
                      busy ||
                      state.conflicts.some(
                        (c) =>
                          c.collection === 'planSeries' && c.entityId === s.id,
                      )
                    }
                    onClick={() =>
                      void run(() =>
                        change((ws) => {
                          const current = ws.planSeries.find(
                            (v) => v.id === s.id,
                          )!;
                          if (canonical(current) !== canonical(s))
                            throw new Error(tr('日程已修改，请刷新'));
                          current.deletedAt = null;
                          current.updatedAt = new Date().toISOString();
                        }, tr('整组已恢复')),
                      )
                    }
                  >
                    {tr('恢复整组')}
                  </Button>
                </div>
              ))}
          <Dialog
            open={!!cancelPlan}
            onOpenChange={(open) => {
              if (!open) setCancelPlan(null);
            }}
          >
            <DialogContent closeLabel={tr('关闭')}>
              <DialogTitle>
                {cancelPlan?.deletedAt
                  ? tr('恢复重复日程')
                  : tr('取消重复日程')}
              </DialogTitle>
              <DialogDescription>
                {tr(
                  '实际时间记录始终保留。单独取消的日程可在“已取消”中恢复；取消此后日程可通过编辑整组的结束日期重新延长。',
                )}
              </DialogDescription>
              <Field label={tr('操作范围')}>
                <Picker
                  label={tr('取消或恢复范围')}
                  icon={<Repeat2 size={16} />}
                  value={scope}
                  onChange={(v) => setScope(v as EditScope)}
                  options={[
                    { value: 'this', label: tr('仅这一次') },
                    ...(!cancelPlan?.deletedAt
                      ? [{ value: 'future', label: tr('这次及以后') }]
                      : []),
                    { value: 'all', label: tr('整组日程') },
                  ]}
                />
              </Field>
              {error && (
                <p role="alert" className="form-error">
                  {localizeMessage(error)}
                </p>
              )}
              <Button
                disabled={busy}
                onClick={() =>
                  cancelPlan && void run(() => removeOrRestore(cancelPlan))
                }
              >
                {tr('确认')}
                {cancelPlan?.deletedAt ? tr('恢复') : tr('取消')}
              </Button>
            </DialogContent>
          </Dialog>
        </>
      )}
      <EditorDialog
        open={editing !== undefined}
        value={JSON.stringify({ form, scope, repeat, until, remind })}
        busy={busy}
        onClose={() => {
          setEditing(undefined);
          onEditorClose?.();
        }}
      >
        <DialogContent
          closeLabel={tr('关闭')}
          className="editor-dialog cal-editor"
        >
          <DialogTitle>{editing ? tr('编辑日程') : tr('新建日程')}</DialogTitle>
          <DialogDescription>
            {tr('安排准备做的事，实际用时在执行后记录。')}
          </DialogDescription>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(save);
            }}
          >
            <fieldset disabled={busy} aria-busy={busy}>
              <Field label={tr('做什么')}>
                <Input
                  // oxlint-disable-next-line jsx-a11y/no-autofocus -- Focus the primary field only inside a user-opened dialog; the dialog restores prior focus.
                  autoFocus
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                />
              </Field>
              {editing?.occurrence && (
                <Field label={tr('修改范围')}>
                  <Picker
                    label={tr('修改范围')}
                    icon={<Repeat2 size={16} />}
                    value={scope}
                    onChange={(v) => setScope(v as EditScope)}
                    options={[
                      { value: 'this', label: tr('仅这一次') },
                      { value: 'future', label: tr('这次及以后') },
                      { value: 'all', label: tr('整组日程') },
                    ]}
                  />
                  <small className="muted">
                    {tr(
                      '已有实际记录、单独改期的其他日程会保留。当前这次使用本次修改。',
                    )}
                  </small>
                </Field>
              )}
              {!initialTaskId &&
                !editing?.extensions.taskSchedule &&
                (!editing?.occurrence || scope !== 'this') && (
                  <div className="form-grid">
                    <Field label={tr('重复')}>
                      <Picker
                        label={tr('重复频率')}
                        icon={<Repeat2 size={16} />}
                        value={repeat}
                        onChange={(v) => setRepeat(v as typeof repeat)}
                        options={[
                          ...(!editing?.occurrence
                            ? [{ value: 'none', label: tr('不重复') }]
                            : []),
                          ...Object.entries(recurrenceNames).map(
                            ([value, label]) => ({ value, label: tr(label) }),
                          ),
                        ]}
                      />
                    </Field>
                    {repeat !== 'none' && (
                      <Field label={tr('重复到（可留空）')}>
                        <Input
                          type="date"
                          value={until}
                          onChange={(e) => setUntil(e.target.value)}
                        />
                      </Field>
                    )}
                  </div>
                )}
              {repeat !== 'none' && (
                <p className="muted">
                  {tr(
                    '保持创建时区的时间，旅行时换算显示。每月按同一日期，没有该日期的月份跳过；夏令时不存在的时间跳过，重复的时间取第一次。',
                  )}
                </p>
              )}
              <Field label={tr('提醒')}>
                <Picker
                  label={tr('提前提醒')}
                  icon={<Bell size={16} />}
                  value={remind}
                  onChange={setRemind}
                  options={[
                    { value: 'none', label: tr('不提醒') },
                    ...[0, 5, 10, 15, 30, 60, 1440].map((n) => ({
                      value: String(n),
                      label:
                        n === 0
                          ? tr('开始时')
                          : n === 1440
                            ? tr('提前 1 天')
                            : tr('提前 {{value0}} 分钟', { value0: n }),
                    })),
                  ]}
                />
                <small className="muted">
                  {form.allDay
                    ? tr('全天日程按 {{value0}} 当天 09:00 提醒。', {
                        value0: editing?.reminder?.timeZone || zone,
                      })
                    : ''}
                  {tr('系统通知需在页面右上角“提醒”中开启。')}
                </small>
              </Field>
              <label className="cal-all-day-toggle">
                <input
                  type="checkbox"
                  checked={form.allDay}
                  onChange={(e) => {
                    const allDay = e.target.checked;
                    const next = {
                      ...form,
                      allDay,
                      start: allDay
                        ? form.start.slice(0, 10)
                        : form.start + 'T09:00',
                      end: allDay ? form.end.slice(0, 10) : form.end + 'T10:00',
                    };
                    setOriginalTimes(null);
                    if (allDay) setForm(next);
                    else {
                      const linked = linkScheduleTime(
                        next,
                        'end',
                        next.end,
                        null,
                      );
                      setOriginalTimes(linked.anchor);
                      setForm(linked.fields);
                    }
                  }}
                />
                {tr('全天')}
              </label>
              <div className="form-grid">
                <DateTimeField
                  label={form.allDay ? tr('开始日期') : tr('开始时间')}
                  timeZone={form.allDay ? zone : form.timeZone}
                  dateOnly={form.allDay}
                  required
                  value={form.start}
                  onChange={(value) => changeTime('start', value)}
                />
                {!form.allDay && (
                  <div className="cal-duration-field">
                    <Field label={tr('持续时长（分钟）')}>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min="0.001"
                        step="any"
                        required
                        value={form.durationMinutes}
                        onChange={(e) =>
                          changeTime('durationMinutes', e.target.value)
                        }
                      />
                      {validScheduleDuration(form.durationMinutes) &&
                        Number(form.durationMinutes) >= 60 &&
                        !DURATION_PRESETS.some(
                          ([minutes]) =>
                            minutes === Number(form.durationMinutes),
                        ) && (
                          <small className="muted">
                            {duration(Number(form.durationMinutes) * 60000)}
                          </small>
                        )}
                    </Field>
                    <fieldset
                      className="cal-duration-presets"
                      aria-label={tr('常用时长')}
                    >
                      {DURATION_PRESETS.map(([minutes, label]) => (
                        <Button
                          key={minutes}
                          type="button"
                          variant="outline"
                          aria-pressed={
                            Number(form.durationMinutes) === minutes
                          }
                          onClick={() =>
                            changeTime('durationMinutes', String(minutes))
                          }
                        >
                          {label}
                        </Button>
                      ))}
                    </fieldset>
                  </div>
                )}
                <DateTimeField
                  timeZone={form.allDay ? zone : form.timeZone}
                  label={
                    form.allDay ? tr('结束日期（含当天）') : tr('结束时间')
                  }
                  dateOnly={form.allDay}
                  required
                  value={form.end}
                  onChange={(value) => changeTime('end', value)}
                />
              </div>
              {!form.allDay && (
                <Field label={tr('日程时区')}>
                  <Input
                    required
                    value={form.timeZone}
                    placeholder="Asia/Shanghai"
                    onChange={(e) => changeTime('timeZone', e.target.value)}
                  />
                  <small className="muted">
                    {tr(
                      '旅行时自动换算显示；改动这里会按新的时区解释输入时间。',
                    )}
                  </small>
                </Field>
              )}
              {overlaps.length > 0 && (
                <div className="overlap-notice">
                  <p>
                    {tr('与 ')}
                    {overlaps.length} {tr(' 个日程重叠：')}
                    {overlaps
                      .slice(0, 3)
                      .map((p) => p.title)
                      .join('、')}
                  </p>
                  {timeChanged && (
                    <label>
                      <input
                        type="checkbox"
                        checked={allowOverlap}
                        onChange={(e) => setAllowOverlap(e.target.checked)}
                      />
                      {tr('允许重叠，仍然保存')}
                    </label>
                  )}
                </div>
              )}
              <Field label={tr('长期任务')}>
                <ProjectPicker
                  workspace={w}
                  value={form.projectId}
                  onChange={(projectId) => setForm({ ...form, projectId })}
                />
              </Field>
              <fieldset
                disabled={!!initialTaskId || !!editing?.extensions.taskSchedule}
              >
                <Field label={tr('关联待办（可选）')}>
                  <Picker
                    value={form.taskId}
                    label={tr('日程关联待办')}
                    icon={<CircleCheck size={16} />}
                    onChange={(id) => {
                      const task = w.tasks.find((t) => t.id === id);
                      setForm({
                        ...form,
                        taskId: id,
                        ...(!editing && task
                          ? { projectId: task.projectId || 'none' }
                          : {}),
                        ...(task && !form.title.trim()
                          ? {
                              title: task.title,
                              categoryId: task.categoryId || 'none',
                              tags: task.tagIds
                                .map(
                                  (id) => w.tags.find((t) => t.id === id)?.name,
                                )
                                .filter(Boolean)
                                .join(', '),
                            }
                          : {}),
                      });
                    }}
                    options={[
                      { value: 'none', label: tr('独立日程') },
                      ...w.tasks
                        .filter((t) => !t.deletedAt || t.id === form.taskId)
                        .map((t) => ({
                          value: t.id,
                          label:
                            t.title + (t.completedAt ? tr('（已完成）') : ''),
                        })),
                    ]}
                  />
                </Field>
              </fieldset>
              <Field label={tr('分类')}>
                <div className="category-quick-picks">
                  <button
                    type="button"
                    className={form.categoryId === 'none' ? 'selected' : ''}
                    aria-pressed={form.categoryId === 'none'}
                    onClick={() => setForm({ ...form, categoryId: 'none' })}
                  >
                    {tr('未分类')}
                  </button>
                  {w.categories
                    .filter((c) => !c.archivedAt || c.id === form.categoryId)
                    .map((c) => (
                      <button
                        type="button"
                        key={c.id}
                        style={{ '--category-color': c.color } as CSSProperties}
                        className={form.categoryId === c.id ? 'selected' : ''}
                        aria-pressed={form.categoryId === c.id}
                        onClick={() => setForm({ ...form, categoryId: c.id })}
                      >
                        <CategoryIcon category={c} size={16} />
                        {c.name}
                      </button>
                    ))}
                  <button
                    type="button"
                    className="category-quick-create"
                    onClick={() =>
                      requestQuickCategory((id) =>
                        setForm({ ...form, categoryId: id }),
                      )
                    }
                  >
                    <Plus size={15} />
                    {tr('新建')}
                  </button>
                </div>
              </Field>
              <Field label={tr('标签')}>
                <Input
                  value={form.tags}
                  placeholder={tr('用逗号分隔')}
                  onChange={(e) => setForm({ ...form, tags: e.target.value })}
                />
              </Field>
              <Field label={tr('备注')}>
                <Textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </Field>
              {(error || previewError) && (
                <p role="alert" className="form-error">
                  {error || previewError}
                </p>
              )}
              <div className="form-footer">
                <EditorCancel disabled={busy} />
                <Button
                  type="submit"
                  className="primary"
                  disabled={busy || !form.title.trim() || !!previewError}
                >
                  {busy ? tr('正在保存…') : tr('保存日程')}
                </Button>
              </div>
            </fieldset>
          </form>
        </DialogContent>
      </EditorDialog>
    </div>
  );
}
