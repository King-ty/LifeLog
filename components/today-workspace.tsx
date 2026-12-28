'use client';
import { CommonCategories } from '@/components/common-categories';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  Globe2,
  NotebookPen,
  Play,
  Plus,
  Square,
  Tag as TagIcon,
} from 'lucide-react';
import { dayPortion } from '@/lib/time-coverage';
import { useDevicePreference } from '@/hooks/use-device-preference';
import { isList } from '@/lib/device-layout';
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
  report,
  timeLabel,
  shiftDate,
  type Category,
  type Entry,
  type Workspace,
} from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import {
  unrecordedIntervals,
  wholeMinuteInterval,
  type TimeInterval,
} from '@/lib/entry-intervals';
import type { RunningTimer } from '@/hooks/use-running-timer';
import type { EntryEditor } from '@/hooks/use-entry-editor';

export function TodayWorkspace({
  state,
  demo,
  isMobile,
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
  rowActions,
}: {
  state: LocalState;
  demo: boolean;
  isMobile: boolean;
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
  change: (
    fn: (workspace: Workspace, state: LocalState) => void,
    message?: string,
    forceBackup?: boolean,
    deferSync?: boolean,
  ) => Promise<LocalState>;
  action: (fn: () => Promise<unknown>) => Promise<void>;
  setPage: (page: string) => void;
  navigatePage: (page: string) => void;
  openCalendar: (taskId?: string, planId?: string, projectId?: string) => void;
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
  rowActions: (entry: Entry) => ReactNode;
}) {
  const { tr, duration, categoryPath } = useI18n();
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
  const [expandedTimers, setExpandedTimers] = useState(false);
  const [showAllGaps, setShowAllGaps] = useState(false);
  const dragStart = useRef<number | null>(null);
  const todayReport = useMemo(
    () =>
      report(w, selectedDate || today, selectedDate || today, zone, {
        endAt: now,
        excludedIds: state.conflicts
          .filter((c) => c.collection === 'entries')
          .map((c) => c.entityId),
      }),
    [w, selectedDate, today, zone, state.conflicts, now],
  );
  const dayBounds = useMemo(
    () => rangeBounds(selectedDate || today, selectedDate || today, zone),
    [selectedDate, today, zone],
  );
  const gaps = useMemo(
    () =>
      unrecordedIntervals(w.entries, dayBounds.start, dayBounds.end, now)
        .map(wholeMinuteInterval)
        .filter((i): i is TimeInterval => !!i),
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
  const distribution = (r: ReturnType<typeof report>) => (
    <CategoryRanking
      basis={basis}
      setBasis={setBasis}
      report={r}
      onSelect={(id) => openRecords(id, 'all', { from: r.from, to: r.to })}
      onAll={() => openRecords('all', 'all', { from: r.from, to: r.to })}
    />
  );
  return (
    <div className="dashboard home-dashboard">
      <aside className="side-stack today-analysis">
        <section className="panel">
          <div className="panel-title">
            <h2>{tr('每日时间分布')}</h2>
            <Button
              variant="ghost"
              size="icon"
              aria-label={tr('管理分类')}
              onClick={() => setPage('categories')}
            >
              <ArrowUpRight size={18} />
            </Button>
          </div>
          <div className="date-nav">
            <Button
              variant="ghost"
              size="icon"
              aria-label={tr('前一天')}
              onClick={() => setSelectedDate(shiftDate(selectedDate, -1))}
            >
              <ChevronLeft size={16} />
            </Button>
            <Input
              type="date"
              aria-label={tr('统计日期')}
              max={today}
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
            />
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
          <p className="home-chart-caption">{tr('仅统计已结束的记录')}</p>
          {todayReport && distribution(todayReport)}
        </section>
        <div className="small-note">
          <Globe2 size={17} />
          <p>
            {tr('时间随你转换')}
            <br />
            <span>{tr('当前按 {{zone}} 显示', { zone })}</span>
          </p>
        </div>
      </aside>
      <div>
        <section
          className={'timer-card ' + (active ? 'is-running' : '')}
          data-density={timer.running.length > 1 ? 'compact' : 'regular'}
        >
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
          <input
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
                    undoEntryEdit(ws, s);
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
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => timer.setComposer({ target: active })}
                    >
                      {tr('切换活动')}
                    </Button>
                  </>
                )}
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
                        {entry.createdOnDeviceId === state.deviceId
                          ? tr('本机')
                          : entryDeviceName(entry)
                            ? tr('{{device}} 正在计时', {
                                device: entryDeviceName(entry),
                              })
                            : tr('另一台设备正在计时')}{' '}
                        ·{' '}
                        <LiveDuration
                          seconds
                          starts={[entry.startedAt]}
                          frozenAt={
                            timer.shortStop?.entry.id === entry.id
                              ? timer.shortStop.atMs
                              : null
                          }
                        />
                      </small>
                    </button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => timer.setComposer({ target: entry })}
                    >
                      {tr('切换活动')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void action(() => stop(entry))}
                    >
                      {tr('结束')}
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
        </section>
        <TodayAgenda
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
        {!!w.habits?.some((h) => !h.archivedAt && !h.deletedAt) && (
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
        )}
        {!isMobile && (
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
            addRecord={(id) =>
              openEntry(undefined, undefined, undefined, undefined, id)
            }
            openTasks={() => openTask()}
          />
        )}
        {!isMobile && todayReport && (
          <StatCards
            report={todayReport}
            labels={[
              selectedDate === today ? tr('今日已记录') : tr('当日已记录'),
              tr('记录片段'),
              tr('时间覆盖'),
            ]}
          />
        )}
        <Button
          variant="outline"
          className="daily-review-entry-link"
          onClick={() => setPage('day-review')}
        >
          <NotebookPen size={17} />
          {tr('回顾这一天')}
        </Button>
        <section className="panel timeline-panel">
          <div className="panel-title">
            <div className="flex items-center gap-3">
              <h2>{tr('时间轴')}</h2>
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
              <p className="muted">
                {tr('这一天没有可补记的整分钟空白时段。')}
              </p>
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
      </div>
    </div>
  );
}
