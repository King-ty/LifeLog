'use client';
import { run as runOperation } from '@/lib/operation';
import { EditorDialog, EditorCancel } from '@/components/editor-dialog';
import { useI18n } from '@/components/i18n-provider';
import { requestQuickCategory } from '@/lib/quick-category';
import { useMemo, useState, useEffect } from 'react';
import { ProjectPicker } from '@/components/project-picker';
import { DateTimeField } from '@/components/date-time-field';
import { changeTaskTimeFields, newTaskTimes } from '@/lib/task-time-form';
import { effortIndex } from '@/lib/effort';
import { LiveDuration } from '@/components/live-duration';
import {
  Plus,
  Play,
  Square,
  CircleCheck,
  Circle,
  ArrowRight,
  Trash2,
  RotateCcw,
  Clock3,
  CalendarDays,
  Search,
  Pencil,
  Folder,
  Tag,
  Repeat2,
  Bell,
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
import { CategoryIcon, Picker, Field } from '@/components/timeflow-controls';
import {
  addTaskProgram,
  updateTaskProgram,
  completeTaskProgram,
  setTaskRepeatProgram,
  nextTaskDate,
  taskList,
  taskStats,
  completedToday,
  type TaskView,
} from '@/lib/tasks';
import {
  canonical,
  clone,
  dateKey,
  ensureTags,
  shiftDate,
  localInput,
  type Workspace,
  type Task,
  type Entry,
} from '@/lib/core';
import type { LocalState } from '@/lib/browser-store';
import {
  taskDate,
  taskInstant,
  taskOverdue,
  taskPlan,
  taskTimeInput,
} from '@/lib/task-time';
import { recurrenceNames } from '@/lib/recurrence';
import type { RecurrenceRule } from '@/lib/core';

export type TaskNavigation = {
  view: TaskView;
  search: string;
  category: string;
  tag: string;
  quickTitle: string;
};
type Props = {
  navigationState?: TaskNavigation;
  onNavigationChange?: (value: TaskNavigation) => void;
  initialProjectId?: string | null;
  initialTaskId?: string | null;
  initialCreate?: boolean;
  state: LocalState;
  zone: string;
  now: number;
  displayStart?: string;
  compact?: boolean;
  change: (
    fn: (w: Workspace, s: LocalState) => unknown,
    message?: string,
  ) => Promise<unknown>;
  startTask: (id: string) => Promise<unknown>;
  stopTask: (entry: Entry) => Promise<unknown>;
  openEntry: (entry: Entry) => void;
  addRecord: (id: string) => void;
  openTasks: () => void;
  scheduleTask: (id: string) => void;
};

export function TasksWorkspace({
  initialTaskId,
  initialProjectId,
  initialCreate = false,
  state,
  zone,
  now,
  compact = false,
  change,
  startTask,
  stopTask,
  openEntry,
  addRecord,
  openTasks,
  scheduleTask,
  navigationState,
  onNavigationChange,
}: Props) {
  const { tr, duration, categoryPath, message: localizeMessage } = useI18n();

  const views: { id: TaskView; label: string }[] = [
    { id: 'today', label: tr('今天') },
    { id: 'inbox', label: tr('收集箱') },
    { id: 'upcoming', label: tr('即将安排') },
    { id: 'all', label: tr('全部待办') },
    { id: 'completed', label: tr('已完成') },
    { id: 'deleted', label: tr('回收站') },
  ];
  const w = state.workspace,
    today = dateKey(now, zone);
  const [view, setView] = useState<TaskView>(navigationState?.view || 'today');
  const [search, setSearch] = useState(navigationState?.search || ''),
    [category, setCategory] = useState(navigationState?.category || 'all'),
    [tag, setTag] = useState(navigationState?.tag || 'all');
  const [quickTitle, setQuickTitle] = useState(
    navigationState?.quickTitle || '',
  );
  useEffect(() => {
    onNavigationChange?.({ view, search, category, tag, quickTitle });
  }, [view, search, category, tag, quickTitle, onNavigationChange]);
  const [editing, setEditing] = useState<Task | null | undefined>(
    initialProjectId || initialCreate ? null : undefined,
  );
  const [detailId, setDetailId] = useState<string | null>(
    initialTaskId || null,
  );
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: '',
    notes: '',
    ...newTaskTimes(
      initialCreate || (initialProjectId && (compact || view === 'today'))
        ? today
        : '',
    ),
    reminderAt: '',
    estimate: '',
    projectId: initialProjectId || 'none',
    categoryId: 'none',
    tags: '',
    repeat: 'none',
    until: '',
  });
  const effectiveView = compact ? 'today' : view;
  const filterKey = JSON.stringify([view, search, category, tag]);
  const [shown, setShown] = useState({ key: filterKey, limit: 50 });
  const limit = shown.key === filterKey ? shown.limit : 50;
  const excluded = useMemo(
    () =>
      state.conflicts
        .filter((c) => c.collection === 'entries')
        .map((c) => c.entityId),
    [state.conflicts],
  );
  const byTask = useMemo(
    () => effortIndex(w.entries, 'taskId', excluded),
    [w.entries, excluded],
  );
  const locked = (id: string) =>
    state.conflicts.some((c) => c.collection === 'tasks' && c.entityId === id);
  const catalog = useMemo(
    () => ({ tasks: w.tasks, plans: w.plans, categories: w.categories }),
    [w.tasks, w.plans, w.categories],
  );
  const tasks = useMemo(
    () =>
      taskList(
        catalog,
        effectiveView,
        today,
        compact
          ? { zone }
          : {
              zone,
              search,
              categoryId: category === 'all' ? undefined : category,
              tagId: tag === 'all' ? undefined : tag,
            },
      ),
    [catalog, effectiveView, today, compact, zone, search, category, tag],
  );
  const active = w.entries.find(
    (e) => !e.deletedAt && !e.endedAt && e.createdOnDeviceId === state.deviceId,
  );
  const done = useMemo(
    () =>
      compact ? completedToday({ tasks: w.tasks }, today, zone).length : 0,
    [compact, w.tasks, today, zone],
  );
  const detail = w.tasks.find((t) => t.id === detailId);
  const detailStats = detail
    ? taskStats(w, detail.id, now, excluded, byTask)
    : null;
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('保存失败'));
    } finally {
      setBusy(false);
    }
  }
  function edit(task?: Task) {
    setError('');
    setEditing(task ? clone(task) : null);
    setForm({
      title: task?.title || '',
      notes: task?.notes || '',
      plannedDate: task
        ? taskDate(w, task, 'planned', zone) || ''
        : effectiveView === 'today'
          ? today
          : '',
      deadlineDate: task
        ? taskDate(w, task, 'deadline', zone) || ''
        : effectiveView === 'today'
          ? today
          : '',
      deadlineFollowsPlan: !task,
      plannedTime:
        task && taskInstant(w, task)
          ? localInput(taskInstant(w, task)!.at, zone).slice(11)
          : '',
      deadlineTime: task?.deadlineAt
        ? localInput(task.deadlineAt.at, zone).slice(11)
        : '',
      remind: task?.reminder
        ? task.reminder.basis === 'custom'
          ? 'custom'
          : `${task.reminder.basis}:${task.reminder.minutesBefore}`
        : 'none',
      reminderAt:
        task?.reminder?.basis === 'custom'
          ? localInput(task.reminder.at, zone)
          : '',
      estimate: task?.estimateMinutes?.toString() || '',
      projectId: task ? task.projectId || 'none' : initialProjectId || 'none',
      categoryId: task?.categoryId || 'none',
      repeat: task?.recurrence?.frequency || 'none',
      until: task?.recurrence?.until || '',
      tags:
        task?.tagIds
          .map((id) => w.tags.find((t) => t.id === id)?.name)
          .join(', ') || '',
    });
  }
  async function patch(task: Task, fields: Partial<Task>, message: string) {
    const nextDate =
      fields.completedAt && !task.nextTaskId
        ? nextTaskDate(task, fields.completedAt, taskInstant(w, task))
        : null;
    await change(
      async (ws) => {
        if (
          canonical(ws.tasks.find((t) => t.id === task.id)) !== canonical(task)
        )
          throw new Error(tr('任务已在其他位置修改，请重新打开后操作'));
        if (fields.completedAt)
          await runOperation(
            completeTaskProgram(ws, task.id, fields.completedAt),
          );
        else await runOperation(updateTaskProgram(ws, task.id, fields));
      },
      nextDate
        ? tr('任务已完成，下一次已安排到 {{value0}}', { value0: nextDate })
        : message,
    );
  }
  function changeTaskTime(kind: 'planned' | 'deadline', value: string) {
    setForm((current) => changeTaskTimeFields(current, kind, value));
  }
  async function save() {
    await change(async (ws, s) => {
      const linked = editing ? taskPlan(ws, editing) : undefined;
      const plannedAt = linked
        ? null
        : taskTimeInput(
            form.plannedDate,
            form.plannedTime,
            zone,
            editing?.plannedAt,
          );
      const deadlineAt = taskTimeInput(
        form.deadlineDate,
        form.deadlineTime,
        zone,
        editing?.deadlineAt,
      );
      const reminder =
        form.remind === 'none'
          ? null
          : form.remind === 'custom'
            ? {
                basis: 'custom' as const,
                ...taskTimeInput(
                  form.reminderAt.slice(0, 10),
                  form.reminderAt.slice(11),
                  zone,
                  editing?.reminder?.basis === 'custom'
                    ? editing.reminder
                    : null,
                )!,
              }
            : {
                basis: form.remind.split(':')[0] as 'planned' | 'deadline',
                minutesBefore: Number(form.remind.split(':')[1]),
              };
      if (form.remind === 'custom' && !form.reminderAt)
        throw new Error(tr('请选择提醒时间'));
      const input = {
        plannedAt,
        deadlineAt,
        reminder,
        ...(!linked && editing?.scheduledPlanId
          ? { scheduledPlanId: null }
          : {}),
        projectId: form.projectId === 'none' ? null : form.projectId,
        title: form.title,
        notes: form.notes,
        plannedDate: linked
          ? editing!.plannedDate
          : plannedAt
            ? dateKey(plannedAt.at, plannedAt.timeZone)
            : form.plannedDate || null,
        deadlineDate: deadlineAt
          ? dateKey(deadlineAt.at, deadlineAt.timeZone)
          : form.deadlineDate || null,
        estimateMinutes: form.estimate === '' ? null : Number(form.estimate),
        categoryId: form.categoryId === 'none' ? null : form.categoryId,
        tags: form.tags
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
      };
      const repeat =
        form.repeat === 'none'
          ? null
          : {
              frequency: form.repeat as RecurrenceRule['frequency'],
              until: form.until || null,
            };
      if (editing) {
        if (
          canonical(ws.tasks.find((t) => t.id === editing.id)) !==
          canonical(editing)
        )
          throw new Error(
            tr('任务已在其他位置修改，请关闭后重新打开，避免覆盖'),
          );
        const { tags, ...fields } = input;
        await runOperation(
          updateTaskProgram(ws, editing.id, {
            ...fields,
            ...(!repeat ? { recurrence: null } : {}),
            tagIds: ensureTags(ws, tags),
          }),
        );
        if (
          form.repeat !== (editing.recurrence?.frequency || 'none') ||
          form.until !== (editing.recurrence?.until || '') ||
          (repeat && input.plannedDate !== editing.plannedDate)
        )
          await runOperation(
            setTaskRepeatProgram(
              ws,
              editing.id,
              repeat,
              plannedAt?.timeZone || editing.recurrence?.timeZone || zone,
            ),
          );
      } else
        await runOperation(
          addTaskProgram(
            ws,
            { ...input, repeat, timeZone: plannedAt?.timeZone || zone },
            s.deviceId,
          ),
        );
    }, tr('任务已保存'));
    if (!editing) {
      setView(
        form.plannedDate === today
          ? 'today'
          : form.plannedDate > today
            ? 'upcoming'
            : form.plannedDate
              ? 'all'
              : 'inbox',
      );
      setSearch('');
      setCategory('all');
      setTag('all');
    }
    setEditing(undefined);
  }
  function row(task: Task) {
    const plannedDay = taskDate(w, task, 'planned', zone);
    const deadlineDay = taskDate(w, task, 'deadline', zone);
    const planned = taskInstant(w, task);
    const overdue = taskOverdue(task, now, zone);
    const stats = taskStats(w, task.id, now, excluded, byTask);
    const running = stats.running.find(
      (e) => e.createdOnDeviceId === state.deviceId,
    );
    return (
      <article
        key={task.id}
        className={'task-row ' + (task.completedAt ? 'is-completed' : '')}
      >
        {!task.deletedAt && (
          <Button
            variant="ghost"
            size="icon"
            className="task-check"
            disabled={busy || locked(task.id)}
            aria-label={
              (task.completedAt ? tr('重新打开任务：') : tr('完成任务：')) +
              task.title
            }
            onClick={() =>
              void run(() =>
                patch(
                  task,
                  {
                    completedAt: task.completedAt
                      ? null
                      : new Date().toISOString(),
                  },
                  task.completedAt
                    ? tr('任务已重新打开')
                    : tr('任务已完成，计时记录保留'),
                ),
              )
            }
          >
            {task.completedAt ? (
              <CircleCheck size={21} />
            ) : (
              <Circle size={21} />
            )}
          </Button>
        )}
        <div className="task-row-main">
          <button
            className="task-title"
            onClick={() => {
              setError('');
              setDetailId(task.id);
            }}
          >
            {task.title}
          </button>
          <div className="task-meta">
            {task.projectId && (
              <span>
                {w.projects.find((p) => p.id === task.projectId)?.name}
              </span>
            )}
            {task.recurrence && (
              <span>{tr(recurrenceNames[task.recurrence.frequency])}</span>
            )}
            {task.categoryId && (
              <span className="task-category">
                <CategoryIcon
                  size={14}
                  category={w.categories.find((c) => c.id === task.categoryId)}
                />
                {categoryPath(w, task.categoryId)}
              </span>
            )}
            {plannedDay && (
              <span
                className={
                  plannedDay < today && !task.completedAt ? 'task-stale' : ''
                }
              >
                {plannedDay < today && !task.completedAt
                  ? tr('待重新安排 · ')
                  : tr('计划 ')}
                {plannedDay === today ? tr('今天') : plannedDay}
                {planned ? ' ' + localInput(planned.at, zone).slice(11) : ''}
                {taskPlan(w, task) ? ' · ' + tr('已安排时段') : ''}
              </span>
            )}
            {deadlineDay && (
              <span className={overdue ? 'task-overdue' : ''}>
                {overdue ? tr('已逾期 · ') : tr('截止 ')}
                {deadlineDay}
                {task.deadlineAt
                  ? ' ' + localInput(task.deadlineAt.at, zone).slice(11)
                  : ''}
              </span>
            )}
            {task.reminder && (
              <span>
                <Bell size={13} />
                {tr('有提醒')}
              </span>
            )}
            {task.tagIds.map((id) => (
              <span key={id}>#{w.tags.find((t) => t.id === id)?.name}</span>
            ))}
            {locked(task.id) && (
              <span className="task-overdue">{tr('待解决同步冲突')}</span>
            )}
          </div>
          <div className="task-effort">
            <Clock3 size={14} />
            <span>
              {tr('已投入 ')}
              {duration(stats.actualMs)}
              {task.estimateMinutes !== null
                ? tr(' / 预计 ') + duration(task.estimateMinutes * 60000)
                : ''}
            </span>
            {stats.running.length > 0 && (
              <span className="task-running">
                {tr('计时中')}{' '}
                <LiveDuration starts={stats.running.map((e) => e.startedAt)} />
              </span>
            )}
          </div>
        </div>
        <div className="task-row-actions">
          {!task.deletedAt && !task.completedAt && (
            <Button
              variant="outline"
              disabled={busy || locked(task.id)}
              title={tr('安排到日历')}
              onClick={() => scheduleTask(task.id)}
            >
              <CalendarDays size={15} />
              {tr('安排')}
            </Button>
          )}
          {task.deletedAt ? (
            <Button
              variant="outline"
              disabled={busy || locked(task.id)}
              onClick={() =>
                void run(() =>
                  patch(task, { deletedAt: null }, tr('任务已恢复')),
                )
              }
            >
              <RotateCcw size={16} />
              {tr('恢复')}
            </Button>
          ) : running ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void run(() => stopTask(running))}
            >
              <Square size={15} />
              {tr('结束')}
            </Button>
          ) : (
            !task.completedAt && (
              <Button
                variant="outline"
                disabled={busy || locked(task.id)}
                title={tr('开始一次任务计时')}
                onClick={() => void run(() => startTask(task.id))}
              >
                <Play size={15} />
                {tr('开始')}
              </Button>
            )
          )}
        </div>
      </article>
    );
  }
  return (
    <section
      className={'tasks-workspace ' + (compact ? 'tasks-compact panel' : '')}
    >
      <div className="panel-title">
        <div className="task-heading">
          <h2>
            {compact ? tr('今日待办') : views.find((v) => v.id === view)?.label}
          </h2>
          <span className="subtle-count">
            {tr('事项数量', { count: tasks.length })}
          </span>
          {compact && done > 0 && (
            <span className="muted">
              {tr('今日完成 ')}
              {tr('事项数量', { count: done })}
            </span>
          )}
        </div>
        <div className="task-heading">
          {compact && (
            <Button variant="ghost" onClick={openTasks}>
              {tr('全部任务')}
              <ArrowRight size={16} />
            </Button>
          )}
          <Button variant="outline" onClick={() => edit()}>
            <Plus size={16} />
            {tr('新建任务')}
          </Button>
        </div>
      </div>
      {!compact && (
        <div className="task-view-toolbar">
          <Tabs value={view} onValueChange={(v) => setView(v as TaskView)}>
            <TabsList>
              {views.map((v) => (
                <TabsTrigger key={v.id} value={v.id}>
                  {v.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="task-filters">
            <div className="task-search">
              <Search size={17} />
              <Input
                aria-label={tr('搜索任务')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tr('搜索标题、备注')}
              />
            </div>
            <Picker
              label={tr('任务分类筛选')}
              icon={<Folder size={16} />}
              value={category}
              onChange={setCategory}
              options={[
                { value: 'all', label: tr('所有分类') },
                { value: 'none', label: tr('未分类') },
                ...w.categories.map((c) => ({
                  value: c.id,
                  label: categoryPath(w, c.id),
                  icon: <CategoryIcon category={c} size={16} />,
                })),
              ]}
            />
            <Picker
              label={tr('任务标签筛选')}
              icon={<Tag size={16} />}
              value={tag}
              onChange={setTag}
              options={[
                { value: 'all', label: tr('所有标签') },
                ...w.tags.map((t) => ({ value: t.id, label: '#' + t.name })),
              ]}
            />
          </div>
        </div>
      )}
      {!['completed', 'deleted'].includes(effectiveView) && (
        <form
          className="task-quick-add"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await change(
                async (ws, s) =>
                  await runOperation(
                    addTaskProgram(
                      ws,
                      {
                        title: quickTitle,
                        plannedDate: effectiveView === 'today' ? today : null,
                        deadlineDate: effectiveView === 'today' ? today : null,
                      },
                      s.deviceId,
                    ),
                  ),
                tr('已添加任务'),
              );
              setQuickTitle('');
              if (effectiveView === 'upcoming') setView('inbox');
            });
          }}
        >
          <Plus size={18} />
          <Input
            aria-label={tr('快速添加任务')}
            placeholder={
              effectiveView === 'today'
                ? tr('今天想完成什么？')
                : tr('先记下来，稍后安排')
            }
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            required
          />
          <Button type="submit" disabled={busy || !quickTitle.trim()}>
            {tr('添加')}
          </Button>
        </form>
      )}
      {error && editing === undefined && !detail && (
        <p role="alert" className="form-error">
          {localizeMessage(error)}
        </p>
      )}
      {!compact && active && (
        <div className="task-active-bar">
          <Clock3 size={18} />
          <div>
            <strong>{active.description || tr('未填写内容')}</strong>
            <span>
              <LiveDuration starts={[active.startedAt]} /> {tr(' · 正在计时')}
            </span>
          </div>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => stopTask(active))}
          >
            {tr('结束计时')}
          </Button>
        </div>
      )}
      <div className={compact ? 'task-list' : 'task-list panel'}>
        {tasks.length ? (
          tasks.slice(0, compact ? 5 : limit).map(row)
        ) : (
          <div className="task-empty">
            <CircleCheck size={28} />
            <strong>
              {effectiveView === 'today'
                ? tr('今天暂时没有待办')
                : effectiveView === 'completed'
                  ? tr('还没有已完成任务')
                  : effectiveView === 'deleted'
                    ? tr('回收站是空的')
                    : tr('这里还没有任务')}
            </strong>
            <p>
              {search || category !== 'all' || tag !== 'all'
                ? tr('试试调整筛选条件。')
                : effectiveView === 'today'
                  ? tr('添加一件想做的事，或到收集箱安排已有任务。')
                  : effectiveView === 'inbox'
                    ? tr('还没确定哪天做的事，可以先放在这里。')
                    : tr('任务可以分多次计时，实际用时会自动累积。')}
            </p>
          </div>
        )}
        {compact && tasks.length > 5 && (
          <Button className="task-show-all" variant="ghost" onClick={openTasks}>
            {tr('查看另外 ')}
            {tr('事项数量', { count: tasks.length - 5 })}
            <ArrowRight size={16} />
          </Button>
        )}
      </div>
      {!compact && (
        <p className="microcopy task-help">
          {tr(
            '“今天”包含尚未完成的往日计划和已到期任务。结束计时与完成任务分别操作；预计用时指整个任务，实际用时来自已结束的记录。',
          )}
        </p>
      )}
      {!compact && tasks.length > limit && (
        <Button
          variant="outline"
          onClick={() => setShown({ key: filterKey, limit: limit + 50 })}
        >
          {tr('继续显示待办（已显示 ')}
          {limit} / {tasks.length}）
        </Button>
      )}
      <EditorDialog
        open={editing !== undefined}
        value={JSON.stringify(form)}
        busy={busy}
        onClose={() => setEditing(undefined)}
      >
        <DialogContent
          closeLabel={tr('关闭')}
          className="editor-dialog task-editor"
        >
          <DialogTitle>{editing ? tr('编辑任务') : tr('新建任务')}</DialogTitle>
          <DialogDescription>
            {tr('日期、具体时刻和提醒都可选；需要持续投入时再安排时段。')}
          </DialogDescription>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(save);
            }}
          >
            <fieldset disabled={busy} aria-busy={busy}>
              <Field label={tr('任务名称')}>
                <Input
                  // oxlint-disable-next-line jsx-a11y/no-autofocus -- Focus the primary field only inside a user-opened dialog; the dialog restores prior focus.
                  autoFocus
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder={tr('例如：完成设计文档')}
                />
              </Field>
              <Field label={tr('长期任务')}>
                <ProjectPicker
                  workspace={w}
                  value={form.projectId}
                  onChange={(projectId) => setForm({ ...form, projectId })}
                />
              </Field>
              <Field label={tr('备注')}>
                <Textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder={tr('目标、思路、需要准备的内容')}
                />
              </Field>
              <div className="form-grid">
                <DateTimeField
                  label={tr('计划时间')}
                  optionalTime
                  timeZone={zone}
                  value={
                    form.plannedDate +
                    (form.plannedTime ? 'T' + form.plannedTime : '')
                  }
                  disabled={!!(editing && taskPlan(w, editing))}
                  onChange={(value) => changeTaskTime('planned', value)}
                />
                <DateTimeField
                  label={tr('截止时间')}
                  optionalTime
                  timeZone={zone}
                  value={
                    form.deadlineDate +
                    (form.deadlineTime ? 'T' + form.deadlineTime : '')
                  }
                  onChange={(value) => changeTaskTime('deadline', value)}
                />
              </div>
              <fieldset className="task-date-shortcuts">
                <legend className="microcopy">{tr('计划日期')}</legend>
                <div className="task-date-shortcut-buttons">
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={!!(editing && taskPlan(w, editing))}
                    onClick={() =>
                      changeTaskTime(
                        'planned',
                        today +
                          (form.plannedTime ? 'T' + form.plannedTime : ''),
                      )
                    }
                  >
                    {tr('今天')}
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={!!(editing && taskPlan(w, editing))}
                    onClick={() =>
                      changeTaskTime(
                        'planned',
                        shiftDate(today, 1) +
                          (form.plannedTime ? 'T' + form.plannedTime : ''),
                      )
                    }
                  >
                    {tr('明天')}
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={!!(editing && taskPlan(w, editing))}
                    onClick={() => changeTaskTime('planned', '')}
                  >
                    {tr('暂不安排')}
                  </Button>
                </div>
              </fieldset>
              {form.deadlineFollowsPlan && (
                <p className="microcopy">
                  {tr('截止时间默认同计划时间，单独修改后不再跟随。')}
                </p>
              )}
              <p className="muted">{tr('显示时区：{{zone}}', { zone })}</p>
              {editing && taskPlan(w, editing) && (
                <p className="muted">
                  {tr('已安排时段，起止时间和时段提醒可通过“安排”调整。')}
                </p>
              )}
              <Field label={tr('提醒')}>
                <Picker
                  label={tr('待办提醒')}
                  icon={<Bell size={16} />}
                  value={form.remind}
                  onChange={(remind) =>
                    setForm({
                      ...form,
                      remind,
                      reminderAt:
                        form.reminderAt ||
                        (form.plannedDate || form.deadlineDate || today) +
                          'T09:00',
                    })
                  }
                  options={[
                    { value: 'none', label: tr('不提醒') },
                    ...(form.plannedTime && !(editing && taskPlan(w, editing))
                      ? [
                          { value: 'planned:0', label: tr('到计划时刻') },
                          { value: 'planned:10', label: tr('计划前 10 分钟') },
                          { value: 'planned:30', label: tr('计划前 30 分钟') },
                        ]
                      : []),
                    ...(form.deadlineTime
                      ? [
                          { value: 'deadline:0', label: tr('到截止时刻') },
                          { value: 'deadline:60', label: tr('截止前 1 小时') },
                        ]
                      : []),
                    ...(form.remind !== 'none' &&
                    form.remind !== 'custom' &&
                    ![
                      'planned:0',
                      'planned:10',
                      'planned:30',
                      'deadline:0',
                      'deadline:60',
                    ].includes(form.remind)
                      ? [{ value: form.remind, label: tr('已设置的提前提醒') }]
                      : []),
                    { value: 'custom', label: tr('自选提醒时间') },
                  ]}
                />
              </Field>
              {form.remind === 'custom' && (
                <DateTimeField
                  label={tr('提醒时间')}
                  timeZone={zone}
                  required
                  value={form.reminderAt}
                  onChange={(reminderAt) => setForm({ ...form, reminderAt })}
                />
              )}
              {form.plannedDate &&
                form.deadlineDate &&
                form.plannedDate > form.deadlineDate && (
                  <p className="task-overdue">
                    {tr('计划日期晚于截止日期，保存后仍会显示逾期提醒。')}
                  </p>
                )}
              <div className="form-grid">
                <Field label={tr('预计总用时（分钟）')}>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    value={form.estimate}
                    placeholder={tr('可选，例如 90')}
                    onChange={(e) =>
                      setForm({ ...form, estimate: e.target.value })
                    }
                  />
                </Field>
                <Field label={tr('分类')}>
                  <Picker
                    label={tr('任务分类')}
                    icon={<Folder size={16} />}
                    value={form.categoryId}
                    onChange={(v) => setForm({ ...form, categoryId: v })}
                    onCreate={(initialName) =>
                      requestQuickCategory(
                        (id) => setForm({ ...form, categoryId: id }),
                        initialName,
                      )
                    }
                    createLabel={tr('新建分类')}
                    options={[
                      { value: 'none', label: tr('未分类') },
                      ...w.categories
                        .filter(
                          (c) => !c.archivedAt || c.id === form.categoryId,
                        )
                        .map((c) => ({
                          value: c.id,
                          label: categoryPath(w, c.id),
                          icon: <CategoryIcon category={c} size={16} />,
                        })),
                    ]}
                  />
                </Field>
              </div>
              <div className="form-grid">
                <Field label={tr('重复')}>
                  <Picker
                    label={tr('待办重复规则')}
                    icon={<Repeat2 size={16} />}
                    value={form.repeat}
                    onChange={(repeat) =>
                      setForm((current) => ({
                        ...(repeat !== 'none' && !current.plannedDate
                          ? changeTaskTimeFields(current, 'planned', today)
                          : current),
                        repeat,
                      }))
                    }
                    options={[
                      { value: 'none', label: tr('不重复') },
                      ...Object.entries(recurrenceNames).map(
                        ([value, label]) => ({ value, label: tr(label) }),
                      ),
                    ]}
                  />
                </Field>
                {form.repeat !== 'none' && (
                  <Field label={tr('重复到（可选）')}>
                    <Input
                      type="date"
                      aria-label={tr('待办重复结束日期')}
                      value={form.until}
                      min={form.plannedDate}
                      onChange={(e) =>
                        setForm({ ...form, until: e.target.value })
                      }
                    />
                  </Field>
                )}
              </div>
              {form.repeat !== 'none' && (
                <p className="microcopy">
                  {tr(
                    '完成后按计划日期生成下一次；跳过已错过的日期，每次用时独立统计。每月重复遇到没有该日期的月份会跳过。',
                  )}
                </p>
              )}
              {editing?.nextTaskId && (
                <p className="microcopy">
                  {tr(
                    '下一次已生成。重新打开本次不会重复生成；请在下一次任务中修改重复规则。',
                  )}
                </p>
              )}
              <Field label={tr('标签')}>
                <Input
                  value={form.tags}
                  onChange={(e) => setForm({ ...form, tags: e.target.value })}
                  placeholder={tr('多个标签用逗号分隔')}
                />
              </Field>
              {error && (
                <p className="form-error" role="alert">
                  {localizeMessage(error)}
                </p>
              )}
              <div className="form-footer">
                <EditorCancel disabled={busy} />
                <Button className="primary" type="submit" disabled={busy}>
                  {busy ? tr('正在保存…') : tr('保存任务')}
                </Button>
              </div>
            </fieldset>
          </form>
        </DialogContent>
      </EditorDialog>
      <Dialog
        open={!!detail && editing === undefined}
        onOpenChange={(open) => {
          if (!open) setDetailId(null);
        }}
      >
        <DialogContent
          closeLabel={tr('关闭')}
          className="editor-dialog task-detail"
        >
          <DialogTitle>{detail?.title}</DialogTitle>
          <DialogDescription>{tr('任务详情与每次实际投入')}</DialogDescription>
          {detail && detailStats && (
            <>
              {detail.notes && <p className="task-notes">{detail.notes}</p>}
              <div className="task-detail-stats">
                <div>
                  <span>{tr('已投入')}</span>
                  <strong>{duration(detailStats.actualMs)}</strong>
                </div>
                <div>
                  <span>{tr('预计总用时')}</span>
                  <strong>
                    {detail.estimateMinutes
                      ? duration(detail.estimateMinutes * 60000)
                      : tr('未设置')}
                  </strong>
                </div>
                <div>
                  <span>{tr('记录片段')}</span>
                  <strong>
                    {detailStats.sessions} {tr(' 次')}
                  </strong>
                </div>
              </div>
              <p className="muted">
                {tr('计划：')}
                {taskInstant(w, detail)
                  ? localInput(taskInstant(w, detail)!.at, zone).replace(
                      'T',
                      ' ',
                    )
                  : taskDate(w, detail, 'planned', zone) || tr('未安排')}
                　{tr('　截止：')}
                {detail.deadlineAt
                  ? localInput(detail.deadlineAt.at, zone).replace('T', ' ')
                  : detail.deadlineDate || tr('未设置')}
                　
                {detail.deletedAt
                  ? tr('已删除')
                  : detail.completedAt
                    ? tr('已完成')
                    : tr('待办')}
              </p>
              {detailStats.running.length > 0 && (
                <p className="task-running">
                  {tr('仍有 ')}
                  {detailStats.running.length}{' '}
                  {tr('段计时进行中。完成任务不会结束这些计时。')}
                </p>
              )}
              <div className="task-detail-actions">
                {detail.deletedAt && (
                  <Button
                    variant="outline"
                    disabled={busy || locked(detail.id)}
                    onClick={() =>
                      void run(() =>
                        patch(detail, { deletedAt: null }, tr('任务已恢复')),
                      )
                    }
                  >
                    <RotateCcw size={16} />
                    {tr('恢复')}
                  </Button>
                )}
                {detail.nextTaskId && (
                  <Button
                    variant="outline"
                    onClick={() => setDetailId(detail.nextTaskId!)}
                  >
                    {tr('查看下一次任务')}
                  </Button>
                )}
                {!detail.deletedAt && (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setDetailId(null);
                        scheduleTask(detail.id);
                      }}
                    >
                      {tr('安排到日历')}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busy || locked(detail.id)}
                      onClick={() => edit(detail)}
                    >
                      <Pencil size={16} />
                      {tr('编辑')}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setDetailId(null);
                        addRecord(detail.id);
                      }}
                    >
                      <Plus size={16} />
                      {tr('补记投入')}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={
                        busy || locked(detail.id) || !!taskPlan(w, detail)
                      }
                      onClick={() =>
                        void run(() =>
                          patch(
                            detail,
                            { plannedDate: today },
                            tr('已安排到今天'),
                          ),
                        )
                      }
                    >
                      {tr('安排今天')}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy || locked(detail.id)}
                      onClick={() =>
                        void run(async () => {
                          await patch(
                            detail,
                            { deletedAt: new Date().toISOString() },
                            tr('任务已移入回收站，时间记录仍保留'),
                          );
                          setDetailId(null);
                        })
                      }
                    >
                      <Trash2 size={16} />
                      {tr('删除任务')}
                    </Button>
                  </>
                )}
              </div>
              <h3>{tr('投入记录')}</h3>
              <div className="task-history">
                {detailStats.entries.map((e) => (
                  <button
                    key={e.id}
                    onClick={() => {
                      setDetailId(null);
                      openEntry(e);
                    }}
                  >
                    <span>
                      <strong>{e.description || tr('待补充内容')}</strong>
                      <small>
                        {localInput(e.startedAt, zone).replace('T', ' ')} ·{' '}
                        {e.endedAt
                          ? duration(
                              Date.parse(e.endedAt) - Date.parse(e.startedAt),
                            )
                          : tr('进行中')}
                      </small>
                    </span>
                    <ArrowRight size={16} />
                  </button>
                ))}
                {!detailStats.entries.length && (
                  <p className="muted">
                    {tr('开始一次计时，或补记已发生的投入。')}
                  </p>
                )}
              </div>
              {error && (
                <p role="alert" className="form-error">
                  {localizeMessage(error)}
                </p>
              )}
              <p className="microcopy">
                {tr(
                  '已结束记录按片段累计，重叠时间分别计入；未解决冲突的记录暂不计入。',
                )}
              </p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
