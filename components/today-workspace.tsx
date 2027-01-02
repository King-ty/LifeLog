'use client';
import { run as runOperation } from '@/lib/operation';
import { useApplicationQuery } from '@/hooks/use-application-query';
import {
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  ArrowLeftRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  NotebookPen,
  Pin,
  PinOff,
  Play,
  Plus,
  Square,
  Tag as TagIcon,
} from 'lucide-react';
import { ActivityBar, beginActivity } from './activity-bar';
import { CommonCategories } from '@/components/common-categories';
import { useDevicePreference } from '@/hooks/use-device-preference';
import { isList, isFlag, oneOf } from '@/lib/device-layout';
import {
  LayoutButton,
  ModuleBlock,
  useModuleLayout,
} from '@/components/module-layout';
import { PlanSuggestions } from './plan-suggestions';
import { linkEntryProgram } from '@/lib/plan-links';
import { planList } from '@/lib/plans';
import { createPortal } from 'react-dom';
import { MobileHomeActions } from '@/components/mobile-home-actions';
import { DayDial } from '@/components/day-dial';
import { dayPortion } from '@/lib/time-coverage';
import { shortcutSettings, updateShortcuts } from '@/lib/activity-suggestions';
import { AppError } from '@/lib/errors';
import { concurrentSwitches } from '@/lib/timer-origin';
import { useI18n } from '@/components/i18n-provider';
import { requestQuickCategory } from '@/lib/quick-category';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Picker } from '@/components/timeflow-controls';
import { ProjectPicker } from '@/components/project-picker';
import { LiveDuration } from '@/components/live-duration';
import { TodayAgenda } from '@/components/today-agenda';
import { HabitsWorkspace } from '@/components/habits-workspace';
import { TasksWorkspace } from '@/components/tasks-workspace';
import { CategoryRanking, useBasis } from '@/components/category-ranking';
import { StatCards } from '@/components/stat-cards';
import { EmptyState as Empty } from '@/components/empty-state';
import { entryDeviceName } from '@/lib/device-settings';
import {
  rangeBounds,
  loadReport,
  timeLabel,
  shiftDate,
  type Category,
  type Entry,
} from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import { unrecordedIntervals, type TimeInterval } from '@/lib/entry-intervals';
import type { RunningTimer } from '@/hooks/use-running-timer';
import type { EntryEditor } from '@/hooks/use-entry-editor';

const wideQuery = '(min-width:1100px)';
function subscribeWide(listener: () => void) {
  const match = window.matchMedia(wideQuery);
  match.addEventListener('change', listener);
  return () => match.removeEventListener('change', listener);
}
const wideSnapshot = () => window.matchMedia(wideQuery).matches;
const narrowSnapshot = () => false;
export function TodayWorkspace({
  state,
  demo,
  isMobile,
  homeToolbar,
  homeDock,
  busy,
  zone,
  now,
  today,
  selectedDate,
  setSelectedDate,
  timer,
  finishCurrent,
  pendingReminders,
  categoryOptions,
  change,
  action,
  setPage,
  navigatePage,
  openCalendar,
  openConflicts,
  openEntry,
  openInterval,
  openRecords,
  openTask,
  toggleDemo,
  setReminderRequest,
  setSchedulingHabit,
  setSchedulingTask,
  cat,
  taskLink,
  manageTemplates,
  rowActions,
}: {
  state: LocalState;
  demo: boolean;
  isMobile: boolean;
  homeToolbar: HTMLDivElement | null;
  homeDock: HTMLDivElement | null;
  busy: boolean;
  zone: string;
  now: number;
  today: string;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  timer: RunningTimer;
  finishCurrent: (entry?: Entry) => Promise<void>;
  pendingReminders: number;
  categoryOptions: { value: string; label: string; icon?: ReactNode }[];
  change: import('@/lib/entry-transaction').WorkspaceChange;
  action: (fn: () => Promise<unknown>) => Promise<void>;
  setPage: (page: string) => void;
  navigatePage: (page: string) => void;
  openCalendar: (
    taskId?: string,
    planId?: string,
    projectId?: string,
    start?: number,
  ) => void;
  openConflicts: (id?: string) => void;
  openEntry: EntryEditor['openEntry'];
  openInterval: (interval: TimeInterval) => void;
  openRecords: (
    category?: string,
    tag?: string,
    range?: { from: string; to: string } | null,
  ) => void;
  openTask: (id?: string, project?: string, create?: boolean) => void;
  toggleDemo: () => Promise<void>;
  setReminderRequest: (update: (n: number) => number) => void;
  setSchedulingHabit: (id: string) => void;
  setSchedulingTask: (id: string) => void;
  cat: (id: string | null) => Category | undefined;
  taskLink: (entry: Entry) => ReactNode;
  manageTemplates: () => void;
  rowActions: (entry: Entry) => ReactNode;
}) {
  const { tr, duration, categoryPath, dateTime, message } = useI18n();
  const wide = useSyncExternalStore(
    subscribeWide,
    wideSnapshot,
    narrowSnapshot,
  );
  const [dialCenter, setDialCenter] = useState<HTMLDivElement | null>(null);
  const timerInput = useRef<HTMLInputElement>(null);
  const w = state.workspace;
  const {
    active,
    displayStart,
    clockFrozenAt,
    remoteEntryName,
    description,
    setDescription,
    categoryId,
    setCategoryId,
    projectId,
    setProjectId,
    tagsInput,
    setTagsInput,
    timerDetails,
    setTimerDetails,
    saveRunning,
    requestStart,
    stop,
    startTask,
    startCalendarPlan,
  } = timer;
  const [seenSwitches, markSeen] = useDevicePreference<string[]>(
    'switches.' + w.manifest.workspaceId,
    [],
    isList,
  );
  const sibling = concurrentSwitches(timer.running).find(
    (item) => !seenSwitches.includes(item.key),
  );
  function pinAction(entry: Entry) {
    const pinned = shortcutSettings(state).pinnedTimers.includes(entry.id);
    const title = remoteEntryName(entry);
    const label = pinned
      ? tr('取消小组件置顶「{{title}}」', { title })
      : tr('在小组件置顶「{{title}}」', { title });
    return (
      <Button
        variant="ghost"
        size="icon"
        className="timer-widget-pin"
        disabled={busy}
        aria-pressed={pinned}
        title={label}
        aria-label={label}
        onClick={() =>
          void action(() =>
            change(
              (ws, s) => {
                const running = new Map(
                  ws.entries
                    .filter((e) => !e.endedAt && !e.deletedAt)
                    .map((e) => [e.id, e]),
                );
                if (running.get(entry.id)?.startedAt !== entry.startedAt)
                  throw new AppError('timer.stale');
                updateShortcuts(s, w.manifest.workspaceId, (local) => {
                  const ids = local.pinnedTimers.filter(
                    (id) => id !== entry.id && running.has(id),
                  );
                  return { pinnedTimers: pinned ? ids : [entry.id, ...ids] };
                });
              },
              pinned ? tr('已取消小组件置顶') : tr('已在小组件置顶'),
              false,
              false,
              { running: true },
            ),
          )
        }
      >
        {pinned ? <PinOff size={15} /> : <Pin size={15} />}
      </Button>
    );
  }
  const [expandedTimers, setExpandedTimers] = useState(false);
  const [showAllGaps, setShowAllGaps] = useState(false);
  const dragStart = useRef<number | null>(null);
  const readToday = useMemo(
    () => () =>
      loadReport(w, selectedDate || today, selectedDate || today, zone, {
        endAt: now,
        excludedIds: state.conflicts
          .filter((c) => c.collection === 'entries')
          .map((c) => c.entityId),
      }),
    [w, selectedDate, today, zone, state.conflicts, now],
  );
  const response = useApplicationQuery(readToday);
  const todayReport = response?.value;
  const dayBounds = useMemo(
    () => rangeBounds(selectedDate || today, selectedDate || today, zone),
    [selectedDate, today, zone],
  );
  const gaps = useMemo(
    () => unrecordedIntervals(w.entries, dayBounds.start, dayBounds.end, now),
    [w, dayBounds, now],
  );
  const hourSlots = Array.from(
    { length: Math.ceil((dayBounds.end - dayBounds.start) / 3600000) },
    (_, i) => ({
      start: dayBounds.start + i * 3600000,
      end: Math.min(dayBounds.end, dayBounds.start + (i + 1) * 3600000),
    }),
  );
  const dayEntries = useMemo(
    () =>
      w.entries
        .filter(
          (e) =>
            !e.deletedAt &&
            Date.parse(e.startedAt) < dayBounds.end &&
            (e.endedAt ? Date.parse(e.endedAt) : now) > dayBounds.start,
        )
        .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)),
    [w.entries, dayBounds, now],
  );
  const [basis, setBasis] = useBasis('home');
  const distribution = (r: Awaited<ReturnType<typeof loadReport>>) => (
    <CategoryRanking
      basis={basis}
      setBasis={setBasis}
      report={r}
      onSelect={(id) => openRecords(id, 'all', { from: r.from, to: r.to })}
      onAll={() => openRecords('all', 'all', { from: r.from, to: r.to })}
    />
  );
  const [homeView, setHomeView] = useDevicePreference<'clock' | 'share'>(
    'home.view',
    'clock',
    oneOf('clock', 'share'),
  );
  const [compare, setCompare] = useDevicePreference(
    'home.compare',
    false,
    isFlag,
  );
  // The dial can revisit an earlier date while the agenda stays on today.
  // Entry-only commits leave these schedule inputs unchanged.
  const catalog = useMemo(
    () => ({ plans: w.plans, planSeries: w.planSeries, tasks: w.tasks }),
    [w.plans, w.planSeries, w.tasks],
  );
  const agendaPlans = useMemo(
    () => planList(catalog, { from: today, to: today }, zone),
    [catalog, today, zone],
  );
  const plans = useMemo(
    () =>
      selectedDate === today
        ? agendaPlans
        : planList(catalog, { from: selectedDate, to: selectedDate }, zone),
    [catalog, today, selectedDate, zone, agendaPlans],
  );
  const validEntries = useMemo(() => {
    const excluded = new Set(
      state.conflicts
        .filter((c) => c.collection === 'entries')
        .map((c) => c.entityId),
    );
    return dayEntries.filter((e) => !excluded.has(e.id));
  }, [dayEntries, state.conflicts]);
  const daily = (
    <>
      <div className="date-nav">
        <Button
          variant="ghost"
          size="icon"
          aria-label={tr('前一天')}
          onClick={() => setSelectedDate(shiftDate(selectedDate, -1))}
        >
          <ChevronLeft size={16} />
        </Button>
        <div className="home-date">
          <span aria-hidden>
            {dateTime(dayBounds.start, zone, {
              month: 'short',
              day: 'numeric',
              weekday: 'short',
              ...(selectedDate.slice(0, 4) !== today.slice(0, 4)
                ? { year: 'numeric' }
                : {}),
            })}
          </span>
          <Input
            type="date"
            aria-label={tr('统计日期')}
            max={today}
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) setSelectedDate(e.target.value);
            }}
          />
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={tr('后一天')}
          disabled={selectedDate >= today}
          onClick={() => setSelectedDate(shiftDate(selectedDate, 1))}
        >
          <ChevronRight size={16} />
        </Button>
        {selectedDate !== today && (
          <Button
            className="home-return-today"
            variant="ghost"
            onClick={() => setSelectedDate(today)}
          >
            {tr('今天')}
          </Button>
        )}
      </div>

      <fieldset
        aria-label={tr('每日时间分布')}
        className="segmented daily-mode"
      >
        <button
          type="button"
          aria-pressed={homeView === 'clock'}
          onClick={() => setHomeView('clock')}
        >
          {tr('时间盘')}
        </button>
        <button
          type="button"
          aria-pressed={homeView === 'share'}
          onClick={() => setHomeView('share')}
        >
          {tr('分类占比')}
        </button>
      </fieldset>
      {response && 'error' in response ? (
        <p role="alert">{message(response.error)}</p>
      ) : !todayReport ? (
        <div aria-busy="true" />
      ) : homeView === 'clock' ? (
        <>
          <DayDial
            key={selectedDate + zone}
            center={
              isMobile && active && selectedDate === today ? (
                <div ref={setDialCenter} className="dial-live-center" />
              ) : undefined
            }
            current={todayReport}
            entries={validEntries}
            date={selectedDate}
            now={now}
            compare={compare}
            plans={plans}
            openEntry={openEntry}
            openGap={openInterval}
            openPlan={(id) => openCalendar(undefined, id)}
            newPlan={(at) => openCalendar(undefined, undefined, undefined, at)}
          />
          <div className="dial-toggle">
            <span>{tr('当前按 {{zone}} 显示', { zone })}</span>
            <label>
              <input
                type="checkbox"
                checked={compare}
                onChange={(event) => setCompare(event.target.checked)}
              />
              {tr('计划对照')}
            </label>
          </div>
        </>
      ) : (
        distribution(todayReport)
      )}
    </>
  );
  const agenda = (
    <TodayAgenda
      plans={agendaPlans}
      compact={isMobile}
      state={state}
      zone={zone}
      now={now}
      change={change}
      openPlan={(id) => openCalendar(undefined, id)}
      startPlan={startCalendarPlan}
      pending={pendingReminders}
      reminders={() => setReminderRequest((n) => n + 1)}
    />
  );
  const habits = w.habits.some((h) => !h.archivedAt && !h.deletedAt) ? (
    <HabitsWorkspace
      compact
      state={state}
      zone={zone}
      now={now}
      change={change}
      stop={stop}
      openEntry={openEntry}
      showConflicts={openConflicts}
      openHabits={() => navigatePage('habits')}
      schedule={setSchedulingHabit}
      guardStart={timer.begin}
    />
  ) : null;
  const tasks = isMobile ? null : (
    <TasksWorkspace
      scheduleTask={setSchedulingTask}
      compact
      state={state}
      zone={zone}
      now={now}
      change={change}
      startTask={startTask}
      stopTask={stop}
      openEntry={openEntry}
      addRecord={(id) => openEntry(undefined, { taskId: id })}
      openTasks={() => openTask()}
    />
  );
  const stats =
    isMobile || !todayReport ? null : (
      <StatCards
        report={todayReport}
        labels={[
          selectedDate === today ? tr('今日已记录') : tr('当日已记录'),
          tr('记录片段'),
          tr('时间覆盖'),
        ]}
      />
    );
  const review = (
    <Button
      variant="outline"
      className="daily-review-entry-link"
      onClick={() => setPage('day-review')}
    >
      <NotebookPen size={17} />
      {tr('回顾这一天')}
    </Button>
  );
  const timeline = (
    <section className="panel timeline-panel">
      <div className="panel-title">
        <div className="flex items-center gap-3">
          <span className="subtle-count">
            {isMobile && todayReport
              ? duration(todayReport.totalMs)
              : tr('记录数量', { count: dayEntries.length })}
          </span>
        </div>
        <Button variant="outline" onClick={() => openEntry()}>
          <Plus size={16} />
          {tr('补记一段')}
        </Button>
        <Button
          className="mobile-history-link"
          variant="ghost"
          onClick={() => openRecords()}
        >
          {tr('所有记录')}
          <ChevronRight size={16} />
        </Button>
      </div>

      <div
        className="day-strip"
        aria-label={tr('选择时间区间进行补记')}
        onPointerCancel={() => {
          dragStart.current = null;
        }}
      >
        {hourSlots.map((slot, index) => {
          const covered = dayEntries.find(
            (e) =>
              Date.parse(e.startedAt) < slot.end &&
              (e.endedAt ? Date.parse(e.endedAt) : now) > slot.start,
          );
          const future = slot.start >= now;
          const label = timeLabel(slot.start, zone);
          return (
            <button
              key={slot.start}
              disabled={future}
              title={
                label +
                (future
                  ? tr('，尚未发生')
                  : covered
                    ? tr('，已有记录，重叠需确认')
                    : tr('，可补记'))
              }
              onPointerDown={() => {
                dragStart.current = index;
              }}
              onPointerUp={() => {
                if (dragStart.current === null) return;
                const first = hourSlots[Math.min(dragStart.current, index)],
                  last = hourSlots[Math.max(dragStart.current, index)];
                dragStart.current = null;
                openInterval({ start: first.start, end: last.end });
              }}
              onClick={(event) => {
                if (event.detail === 0) openInterval(slot);
              }}
            >
              <span>{index % 3 === 0 ? label.slice(0, 2) : ''}</span>
              <i
                style={{
                  background: covered
                    ? cat(covered.categoryId)?.color || '#9aa4b7'
                    : undefined,
                }}
              />
            </button>
          );
        })}
      </div>
      <p className="microcopy">
        {tr(
          '彩色为已有记录，浅色为空白。可点击或拖选时段；重叠记录保存前需确认。',
        )}
      </p>
      <div className="gap-section">
        <div className="panel-title">
          <strong>{tr('未记录时段')}</strong>
          <span className="muted">{tr('仅显示已过去的时间')}</span>
        </div>
        {gaps.length ? (
          <div className="gap-list">
            {(showAllGaps ? gaps : gaps.slice(isMobile ? -1 : -4)).map(
              (gap) => (
                <button key={gap.start} onClick={() => openInterval(gap)}>
                  <Plus size={14} />
                  <span>
                    {timeLabel(gap.start, zone)} —{' '}
                    {gap.end === dayBounds.end
                      ? '24:00'
                      : timeLabel(gap.end, zone)}
                  </span>
                  <small>{duration(gap.end - gap.start)}</small>
                </button>
              ),
            )}
            {gaps.length > (isMobile ? 1 : 4) && (
              <Button
                variant="link"
                onClick={() => setShowAllGaps(!showAllGaps)}
              >
                {showAllGaps
                  ? tr('收起')
                  : tr('查看全部 ') + gaps.length + tr(' 个时段')}
              </Button>
            )}
          </div>
        ) : (
          <p className="muted">{tr('这一天没有空白时段。')}</p>
        )}
      </div>
      {dayEntries.length ? (
        <div className="timeline">
          {dayEntries.map((e) => {
            const part = dayPortion(e, dayBounds, now);
            return (
              <article className="timeline-row" key={e.id}>
                <div className="timeline-time">
                  {timeLabel(part.start, zone)}
                  <span>
                    {part.end === dayBounds.end
                      ? '24:00'
                      : e.endedAt
                        ? timeLabel(part.end, zone)
                        : tr('进行中')}
                  </span>
                </div>
                <div
                  className="timeline-point"
                  style={{
                    background: cat(e.categoryId)?.color || '#9aa4b7',
                  }}
                />
                <div className="timeline-detail">
                  <button
                    className="entry-title timeline-open-entry"
                    onClick={() => openEntry(e)}
                    aria-label={
                      tr('编辑记录') +
                      ': ' +
                      (e.description || tr('待补充内容'))
                    }
                  >
                    {e.description || (
                      <span className="incomplete">{tr('待补充内容')}</span>
                    )}
                  </button>
                  <div className="entry-meta">
                    <button
                      className="category-badge"
                      onClick={() => openRecords(e.categoryId || 'none')}
                      style={{ color: cat(e.categoryId)?.color }}
                    >
                      {categoryPath(w, e.categoryId)}
                    </button>
                    {taskLink(e)}
                    {e.tagIds.map((id) => (
                      <button
                        className="tag-chip"
                        key={id}
                        onClick={() => openRecords('all', id)}
                      >
                        #{w.tags.find((t) => t.id === id)?.name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="entry-duration">
                  {part.crosses
                    ? tr('当天 {{day}} · 共 {{total}}', {
                        day: duration(part.dayMs),
                        total: duration(part.totalMs),
                      })
                    : duration(part.dayMs)}
                  {!e.endedAt && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void action(() => stop(e))}
                    >
                      {tr('结束')}
                    </Button>
                  )}
                </div>
                {rowActions(e)}
              </article>
            );
          })}
        </div>
      ) : (
        <Empty
          title={tr('从第一段记录开始')}
          text={tr('点击开始，或补记已经完成的事情。')}
          action={
            !demo && (
              <Button variant="link" onClick={() => void toggleDemo()}>
                {tr('先看看示例 ')}
                <ArrowUpRight size={14} />
              </Button>
            )
          }
        />
      )}
    </section>
  );
  const layout = useModuleLayout('home', [
    {
      id: 'daily',
      title: tr('每日时间分布'),
      content: daily,
      actions: (
        <Button
          variant="ghost"
          size="icon"
          aria-label={tr('管理分类')}
          onClick={() => setPage('categories')}
        >
          <ArrowUpRight size={18} />
        </Button>
      ),
    },
    {
      id: 'agenda',
      title: isMobile ? tr('即将开始的日程') : tr('今日安排'),
      content: agenda,
    },
    { id: 'timeline', title: tr('时间轴'), content: timeline },
    { id: 'habits', title: tr('今日习惯'), content: habits },
    { id: 'review', title: tr('每日回顾'), content: review },
    ...(!isMobile
      ? [
          { id: 'tasks', title: tr('今日待办'), content: tasks },
          { id: 'summary', title: tr('投入概况'), content: stats },
        ]
      : []),
  ]);
  const block = (item: (typeof layout.visible)[number]) => (
    <ModuleBlock
      key={item.id}
      model={layout}
      item={item}
      className={item.id === 'daily' ? 'panel today-analysis' : 'panel'}
    />
  );
  const aside = wide
    ? layout.visible.filter((_, i) => i === 0 || (i >= 3 && i % 2 === 1))
    : layout.visible.slice(0, 1);
  const main = layout.visible.filter((m) => !aside.includes(m));
  return (
    <div
      className={
        'dashboard home-dashboard home-stack' +
        (!layout.visible.length ? ' no-modules' : '')
      }
    >
      {isMobile &&
        homeToolbar &&
        createPortal(
          <LayoutButton iconOnly model={layout} label={tr('调整首页布局')} />,
          homeToolbar,
        )}
      {isMobile &&
        homeDock &&
        createPortal(
          <MobileHomeActions
            timer={timer}
            center={dialCenter}
            busy={busy}
            edit={() => {
              timerInput.current?.focus({ preventScroll: true });
              timerInput.current?.scrollIntoView({ block: 'center' });
            }}
            record={() =>
              void action(active ? () => finishCurrent(active) : requestStart)
            }
            manual={() => openEntry()}
          />,
          homeDock,
        )}
      <div className="home-top">
        <section
          className={'timer-card ' + (active ? 'is-running' : '')}
          data-density={timer.running.length > 1 ? 'compact' : 'regular'}
        >
          {!isMobile && (
            <>
              {' '}
              <div className="timer-label">
                <span
                  className={
                    'size-2 rounded-full ' +
                    (active ? 'bg-emerald-500 animate-pulse' : 'bg-indigo-400')
                  }
                />
                {active
                  ? tr('正在记录 · ') +
                    timeLabel(active.startedAt, zone) +
                    tr(' 开始')
                  : tr('准备开始一段新的投入')}
                <span className="timer-shortcut">
                  {active ? tr('已自动保存') : tr('随时记录')}
                </span>
                <LayoutButton
                  iconOnly
                  model={layout}
                  label={tr('调整首页布局')}
                />
              </div>
              <div className="timer-digits timer-clock">
                {active ? (
                  <LiveDuration
                    starts={[displayStart || active.startedAt]}
                    seconds
                    frozenAt={clockFrozenAt}
                  />
                ) : (
                  duration(0, true)
                )}
              </div>
            </>
          )}
          <input
            ref={timerInput}
            className="timer-input"
            aria-label={tr('正在做什么')}
            placeholder={tr('正在做什么？也可以稍后填写')}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              saveRunning(e.target.value, categoryId, tagsInput);
            }}
          />
          {(active?.taskId || active?.planId) && (
            <p className="task-timer-link">{taskLink(active)}</p>
          )}
          {active && (
            <PlanSuggestions
              key={active.id}
              showLinked={false}
              workspace={w}
              zone={zone}
              busy={busy}
              day={selectedDate}
              plans={plans}
              conflicts={state.conflicts}
              query={{
                start: Date.parse(active.startedAt),
                end: Math.max(Date.parse(active.startedAt) + 1, now),
                categoryId,
                projectId,
                taskId: active.taskId,
                planId: active.planId,
              }}
              onSelect={(plan) =>
                void action(async () => {
                  await timer.flushRunningDraft();
                  await change(
                    async (ws, s) => {
                      if (ws.manifest.workspaceId !== w.manifest.workspaceId)
                        throw new Error(
                          tr('所选记录已变化，请重新打开整理窗口'),
                        );
                      await runOperation(
                        linkEntryProgram(ws, active, plan, s.conflicts),
                      );
                    },
                    plan ? tr('已关联日程') : tr('已解除日程关联'),
                    false,
                    false,
                    { ids: [active.id] },
                  );
                })
              }
            />
          )}
          <CommonCategories
            now={now}
            workspace={w}
            value={categoryId}
            onChange={(id) => {
              setCategoryId(id);
              saveRunning(description, id, tagsInput);
            }}
          />
          <div className="timer-meta">
            <Picker
              value={categoryId}
              onChange={(v) => {
                setCategoryId(v);
                saveRunning(description, v, tagsInput);
              }}
              options={categoryOptions}
              label={tr('计时分类')}
              icon={<Folder size={16} />}
              onCreate={(initialName) =>
                requestQuickCategory((id) => {
                  setCategoryId(id);
                  saveRunning(description, id, tagsInput);
                }, initialName)
              }
              createLabel={tr('新建分类')}
            />
            <button
              className="timer-details-toggle"
              aria-expanded={timerDetails}
              aria-controls="timer-details"
              onClick={() => setTimerDetails(!timerDetails)}
            >
              {tr('标签与关联')}
              <ChevronDown size={15} />
            </button>
          </div>
          <div
            id="timer-details"
            className="timer-details"
            hidden={!timerDetails}
          >
            <ProjectPicker
              workspace={w}
              value={projectId}
              onChange={(v) => {
                setProjectId(v);
                saveRunning(description, categoryId, tagsInput, v);
              }}
            />
            <div className="tag-input">
              <TagIcon size={15} />
              <input
                aria-label={tr('计时标签')}
                placeholder={tr('添加标签，用逗号分隔')}
                value={tagsInput}
                onChange={(e) => {
                  setTagsInput(e.target.value);
                  saveRunning(description, categoryId, e.target.value);
                }}
              />
            </div>
          </div>
          {sibling && (
            <section className="overlap-notice">
              {tr('两台设备从同一活动切换，已保留两项计时。')}
              <Button
                variant="ghost"
                onClick={() => {
                  setExpandedTimers(true);
                  void action(() => timer.focusTimer(sibling.items[0].id));
                  markSeen([...seenSwitches.slice(-99), sibling.key]);
                }}
              >
                {tr('查看并处理')}
              </Button>
            </section>
          )}
          {state.entryUndo?.kind === 'switch' && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  await timer.flushRunningDraft();
                  const { undoEntryEdit } =
                    await import('@/lib/entry-organizer');
                  await change((ws, s) => {
                    if (
                      s.entryUndo?.kind !== 'switch' ||
                      s.entryUndo.at !== state.entryUndo?.at
                    )
                      throw new Error(tr('当前计时已变化，请重新选择'));
                    return undoEntryEdit(ws, s);
                  }, tr('已撤销切换'));
                })
              }
            >
              {tr('撤销切换')}
            </Button>
          )}
          {!!timer.running.length && (
            <div className="timer-parallel">
              <div className="timer-current-actions">
                {active && (
                  <>
                    <small>
                      {active.createdOnDeviceId === state.deviceId
                        ? tr('本机')
                        : entryDeviceName(active) || tr('其他设备')}
                    </small>
                    {pinAction(active)}
                    {!isMobile && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => timer.setComposer({ target: active })}
                      >
                        {tr('切换活动')}
                      </Button>
                    )}
                  </>
                )}
                {!isMobile && (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={tr('新增并行计时')}
                    disabled={busy}
                    onClick={() => timer.setComposer({})}
                  >
                    <Plus size={16} />
                    {tr('同时计时')}
                  </Button>
                )}
              </div>
              {timer.running
                .filter((entry) => entry.id !== active?.id)
                .slice(0, expandedTimers ? undefined : active ? 2 : 3)
                .map((entry) => (
                  <div
                    className={
                      entry.createdOnDeviceId === state.deviceId
                        ? 'timer-parallel-row'
                        : 'timer-parallel-row remote-running-row'
                    }
                    key={entry.id}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        void action(() => timer.focusTimer(entry.id))
                      }
                    >
                      <strong>{remoteEntryName(entry)}</strong>
                      <small>
                        <span className="parallel-device">
                          {entry.createdOnDeviceId === state.deviceId
                            ? tr('本机')
                            : entryDeviceName(entry)
                              ? tr('{{device}} 正在计时', {
                                  device: entryDeviceName(entry),
                                })
                              : tr('另一台设备正在计时')}
                        </span>
                        <span className="parallel-elapsed">
                          <LiveDuration
                            seconds
                            starts={[entry.startedAt]}
                            frozenAt={
                              timer.shortStop?.entry.id === entry.id
                                ? timer.shortStop.atMs
                                : null
                            }
                          />
                        </span>
                      </small>
                    </button>
                    {pinAction(entry)}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => timer.setComposer({ target: entry })}
                      className="parallel-action"
                      aria-label={tr('切换活动')}
                      title={tr('切换活动')}
                    >
                      <ArrowLeftRight size={16} aria-hidden />
                      <span>{tr('切换活动')}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void action(() => stop(entry))}
                      className="parallel-action parallel-stop"
                      aria-label={tr('结束')}
                      title={tr('结束')}
                    >
                      <Square size={13} fill="currentColor" aria-hidden />
                      <span>{tr('结束')}</span>
                    </Button>
                  </div>
                ))}
              {timer.running.length > 3 && (
                <Button
                  variant="ghost"
                  className="w-full"
                  aria-expanded={expandedTimers}
                  onClick={() => setExpandedTimers((v) => !v)}
                >
                  {expandedTimers
                    ? tr('收起')
                    : tr('另有 {{count}} 项计时', {
                        count: timer.running.length - 3,
                      })}
                </Button>
              )}
            </div>
          )}
          <div className="timer-bottom">
            <div className="timer-actions">
              <Button
                className="timer-calendar"
                variant="outline"
                onClick={() => openCalendar()}
              >
                <CalendarDays size={17} />
                {tr('日历安排')}
              </Button>
              <Button variant="outline" onClick={() => openEntry()}>
                <Plus size={17} />
                {tr('补记')}
              </Button>
              <Button
                className="primary"
                disabled={busy}
                onClick={() =>
                  void action(
                    active ? () => finishCurrent(active) : requestStart,
                  )
                }
              >
                {active ? (
                  <Square size={17} fill="currentColor" />
                ) : (
                  <Play size={17} fill="currentColor" />
                )}
                {active ? tr('结束计时') : tr('开始计时')}
              </Button>
            </div>
          </div>
          <ActivityBar
            state={state}
            now={now}
            busy={busy}
            manage={manageTemplates}
            start={(option) =>
              void action(() => beginActivity(option, timer.begin, zone))
            }
          />
        </section>
      </div>
      {layout.visible.length ? (
        <>
          <div className="home-focus">{aside.map(block)}</div>
          <div className="home-rest">{main.map(block)}</div>
        </>
      ) : (
        <p className="microcopy">{tr('所有模块已隐藏，可随时调整布局。')}</p>
      )}
    </div>
  );
}
