'use client';
import { useApplicationQuery } from '@/hooks/use-application-query';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, NotebookPen, Plus } from 'lucide-react';
import { dayPortion } from '@/lib/time-coverage';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { shiftDate, timeLabel, validDate, type Entry } from '@/lib/core';
import { snapshotResult } from '@/lib/snapshot-result';
import { loadOnThisDay } from '@/lib/insight-series';
import { loadDailyReview } from '@/lib/insights';
import { PendingPlans, type PendingActions } from './pending-plans';
import { DayClock } from '@/components/advanced-insights';
import type { LocalState } from '@/lib/browser-store';

const reviewOf = snapshotResult(loadDailyReview);
const anniversaries = snapshotResult(
  (snapshot: LocalState, date: string, zone: string, now: number) =>
    loadOnThisDay(
      snapshot.workspace,
      date,
      zone,
      now,
      snapshot.conflicts.map((c) => c.entityId),
    ),
);

export function DailyReview({
  state,
  date,
  today,
  zone,
  now,
  setDate,
  openEntry,
  openNotes,
  showConflicts,
  logTime,
  pending,
}: {
  pending: PendingActions;
  state: LocalState;
  date: string;
  today: string;
  zone: string;
  now: number;
  setDate: (date: string) => void;
  openEntry: (entry: Entry) => void;
  openNotes: (date: string, id?: string) => void;
  showConflicts: (entityId?: string) => void;
  logTime: () => void;
}) {
  const { tr, duration, message } = useI18n();
  const [limit, setLimit] = useState(50);
  const [view, setView] = useState('timeline');
  const [historyLimit, setHistoryLimit] = useState(6);
  const read = useMemo(
    () => async () => {
      const [value, history] = await Promise.all([
        reviewOf(state.workspace, date, zone, now, state.conflicts),
        anniversaries(state, date, zone, now),
      ]);
      return { value, history };
    },
    [state, date, zone, now],
  );
  const result = useApplicationQuery(read);
  const history = result?.value?.history ?? [];
  const move = (next: string) => {
    if (validDate(next)) {
      setDate(next);
      setLimit(50);
      setHistoryLimit(6);
    }
  };
  const value = result?.value?.value;
  return (
    <div className="daily-review">
      <div className="section-toolbar daily-review-toolbar">
        <Button
          variant="ghost"
          size="icon"
          aria-label={tr('前一天')}
          onClick={() => move(shiftDate(date, -1))}
        >
          <ChevronLeft size={18} />
        </Button>
        <Input
          type="date"
          aria-label={tr('每日回顾日期')}
          value={date}
          max={today}
          onChange={(e) => move(e.target.value)}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label={tr('后一天')}
          disabled={date >= today}
          onClick={() => move(shiftDate(date, 1))}
        >
          <ChevronRight size={18} />
        </Button>
        <Button variant="ghost" onClick={() => move(today)}>
          {tr('今天')}
        </Button>
      </div>
      {result && 'error' in result && (
        <p role="alert">{message(result.error)}</p>
      )}
      {value && (
        <>
          <section className="panel daily-review-summary">
            <h2>{tr('这一天的记录')}</h2>
            <div className="daily-review-metrics">
              {[
                [tr('累计投入'), value.report.totalMs],
                [tr('时间覆盖'), value.report.coveredMs],
                [tr('未记录时长'), value.unrecordedMs],
              ].map(([title, ms]) => (
                <div key={title}>
                  <span>{title}</span>
                  <strong>{duration(Number(ms))}</strong>
                </div>
              ))}
            </div>
            <p className="microcopy">
              {tr(
                '按 {{zone}} 回顾。未记录只计算已过去的空档，进行中的时段已扣除。冲突记录暂不参与统计。',
                { zone },
              )}
            </p>
            <p className="microcopy">
              {tr('排除冲突 {{conflicts}} 条，进行中 {{running}} 条', {
                conflicts: value.report.excludedCount,
                running: value.report.runningCount,
              })}
            </p>
          </section>
          <PendingPlans
            key={date}
            {...pending}
            state={state}
            date={date}
            now={now}
            zone={zone}
          />
          <section className="panel">
            <fieldset className="insight-mode" aria-label={tr('当天记录视图')}>
              <button
                aria-pressed={view === 'timeline'}
                onClick={() => setView('timeline')}
              >
                {tr('实际时间线')}
              </button>
              <button
                aria-pressed={view === 'clock'}
                onClick={() => setView('clock')}
              >
                {tr('时钟图')}
              </button>
            </fieldset>
            {view === 'clock' && (
              <DayClock
                key={date}
                current={value.report}
                date={date}
                openEntry={openEntry}
              />
            )}
            <div hidden={view !== 'timeline'}>
              <div className="panel-title">
                <h2>{tr('实际时间线')}</h2>
                <Button
                  variant="outline"
                  onClick={logTime}
                  disabled={date > today}
                >
                  <Plus size={16} />
                  {tr('补记')}
                </Button>
              </div>
              {!value.entries.length && (
                <p className="muted">{tr('这一天还没有时间记录。')}</p>
              )}
              {value.entries.slice(0, limit).map((entry) => {
                const part = dayPortion(
                  entry,
                  { start: value.report.startAt, end: value.report.endAt },
                  now,
                );
                const { start, end } = part;
                const color =
                  state.workspace.categories.find(
                    (c) => c.id === entry.categoryId,
                  )?.color || '#9aa4b7';
                const conflict = value.excluded.has(entry.id);
                return (
                  <button
                    key={entry.id}
                    className="daily-review-entry"
                    onClick={() =>
                      conflict ? showConflicts(entry.id) : openEntry(entry)
                    }
                  >
                    <i style={{ background: color }} />
                    <span>
                      <strong>{entry.description || tr('待补充内容')}</strong>
                      <small>
                        {timeLabel(start, zone)} —{' '}
                        {entry.endedAt
                          ? end === value.report.endAt && date < today
                            ? '24:00'
                            : timeLabel(end, zone)
                          : tr('进行中')}
                        {conflict
                          ? ' · ' + tr('有冲突，未计入统计')
                          : !entry.endedAt
                            ? ' · ' + tr('进行中估算')
                            : ''}
                      </small>
                    </span>
                    <span>
                      {part.crosses
                        ? tr('当天 {{day}} · 共 {{total}}', {
                            day: duration(part.dayMs),
                            total: duration(part.totalMs),
                          })
                        : duration(part.dayMs)}
                    </span>
                  </button>
                );
              })}
              {value.entries.length > limit && (
                <Button variant="outline" onClick={() => setLimit(limit + 50)}>
                  {tr('查看更多')}
                </Button>
              )}
            </div>
          </section>
          <section className="panel">
            <h2>{tr('往年今日')}</h2>
            <p className="microcopy">
              {tr(
                '查看往年同月同日留下的时间记录和随手记；只显示有内容的日期。',
              )}
            </p>
            {!history.length && (
              <p className="muted">{tr('往年的这一天还没有留下记录。')}</p>
            )}
            {history.slice(0, historyLimit).map((day) => (
              <button
                className="daily-review-note"
                key={day.date}
                onClick={() => move(day.date)}
              >
                <strong>{day.date}</strong>
                <p>
                  {duration(day.totalMs)} ·{' '}
                  {tr('{{entries}} 条记录，{{notes}} 条随手记', {
                    entries: day.recordCount,
                    notes: day.noteCount,
                  })}
                </p>
              </button>
            ))}
            {history.length > historyLimit && (
              <Button
                variant="ghost"
                onClick={() => setHistoryLimit(historyLimit + 6)}
              >
                {tr('加载更多')}
              </Button>
            )}
          </section>
          <section className="panel">
            <div className="panel-title">
              <h2>{tr('当天随手记')}</h2>
              <Button variant="outline" onClick={() => openNotes(date)}>
                <NotebookPen size={16} />
                {tr('写一条')}
              </Button>
            </div>
            <p className="microcopy">
              {tr('随手记按记录时选定的日期归档，不计入投入时长。')}
            </p>
            {!value.notes.length && (
              <p className="muted">{tr('这一天还没有随手记。')}</p>
            )}
            {value.notes.slice(0, limit).map((note) => (
              <button
                className="daily-review-note"
                key={note.id}
                onClick={() =>
                  value.noteConflicts.has(note.id)
                    ? showConflicts(note.id)
                    : openNotes(date, note.id)
                }
              >
                <p>{note.text}</p>
                {value.noteConflicts.has(note.id) && (
                  <small>{tr('有冲突，请先处理')}</small>
                )}
              </button>
            ))}
            {value.notes.length > limit && (
              <Button variant="outline" onClick={() => setLimit(limit + 50)}>
                {tr('查看更多')}
              </Button>
            )}
          </section>
        </>
      )}
    </div>
  );
}
