'use client';
import { useI18n } from '@/components/i18n-provider';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { dateKey, localInput, shiftDate, type Plan } from '@/lib/core';
import { calendarDates } from '@/lib/plans';
import {
  matchesReviewFilter,
  reviewAwaitingExecution,
  type ReviewFilter,
  planReview,
  reviewCsv,
} from '@/lib/plan-review';
import type { LocalState } from '@/lib/browser-store';
const monthEnd = (date: string) => {
  const d = new Date(date.slice(0, 8) + '01T12:00Z');
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
};
export function PlanReview({
  state,
  zone,
  now,
  openPlan,
  exportFile,
}: {
  state: LocalState;
  zone: string;
  now: number;
  openPlan: (p: Plan) => void;
  exportFile: (name: string, contents: string) => Promise<void>;
}) {
  const { tr, duration, message: localizeMessage } = useI18n();

  const [date, setDate] = useState(dateKey(now, zone));
  const [view, setView] = useState<'day' | 'week' | 'month'>('week');
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [error, setError] = useState('');
  const dates = calendarDates(date, view);
  const from = view === 'month' ? date.slice(0, 8) + '01' : dates[0];
  const to = view === 'month' ? monthEnd(date) : dates.at(-1)!;
  const review = useMemo(
    () => planReview(state.workspace, from, to, zone, now, state.conflicts),
    [state, from, to, zone, now],
  );
  const matches = (row: (typeof review.rows)[number]) =>
    matchesReviewFilter(row, filter);
  const delta = (ms: number | null) =>
    ms === null
      ? tr('全天，无时长预算')
      : ms === 0
        ? tr('与计划一致')
        : tr(ms > 0 ? '比计划多 {{duration}}' : '比计划少 {{duration}}', {
            duration: duration(Math.abs(ms)),
          });
  function move(step: number) {
    if (view !== 'month')
      setDate(shiftDate(date, step * (view === 'day' ? 1 : 7)));
    else {
      const d = new Date(from + 'T12:00Z');
      d.setUTCMonth(d.getUTCMonth() + step);
      setDate(d.toISOString().slice(0, 10));
    }
  }
  return (
    <section className="review-workspace">
      <div className="review-toolbar">
        <Tabs value={view} onValueChange={(v) => setView(v as typeof view)}>
          <TabsList>
            <TabsTrigger value="day">{tr('日')}</TabsTrigger>
            <TabsTrigger value="week">{tr('周')}</TabsTrigger>
            <TabsTrigger value="month">{tr('月')}</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="review-date">
          <Button
            variant="ghost"
            aria-label={tr('上一期')}
            onClick={() => move(-1)}
          >
            <ChevronLeft size={18} />
          </Button>
          <Input
            aria-label={tr('复盘日期')}
            type="date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
          <Button
            variant="ghost"
            aria-label={tr('下一期')}
            onClick={() => move(1)}
          >
            <ChevronRight size={18} />
          </Button>
        </div>
        <Button variant="outline" onClick={() => setDate(dateKey(now, zone))}>
          {tr('本期')}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            void exportFile(
              `lifelog-review-${from}-${to}.csv`,
              reviewCsv(review),
            ).catch((e) => setError(String(e)))
          }
        >
          <Download size={16} />
          {tr('导出复盘')}
        </Button>
      </div>
      <p className="muted">
        {from} — {to}{' '}
        {tr(
          ' · 按日程开始日期归期，比较每个日程的完整计划与关联记录。计时中的投入单列；全天日程没有时长预算。',
        )}
      </p>
      <div className="review-metrics">
        {[
          [tr('计划时长'), duration(review.total.plannedMs)],
          [tr('已记录投入'), duration(review.total.actualMs)],
          [tr('未记录投入'), tr('事项数量', { count: review.total.missing })],
          [tr('超出计划'), tr('事项数量', { count: review.total.over })],
        ].map(([label, value]) => (
          <div className="panel" key={label}>
            <span className="muted">{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {review.total.runningMs > 0 && (
        <p className="muted">
          {tr('另有计时中投入 ')}
          {duration(review.total.runningMs)}
        </p>
      )}
      {state.conflicts.length > 0 && (
        <p className="muted">{tr('有同步冲突的日程或时间记录暂不计入。')}</p>
      )}
      <div className="review-filters">
        {(
          [
            { value: 'all', label: tr('全部日程') },
            { value: 'unlogged', label: tr('未记录投入') },
            { value: 'over', label: tr('超出计划') },
            { value: 'completed', label: tr('已完成') },
            { value: 'skipped', label: tr('已跳过') },
          ] as const
        ).map(({ value, label }) => (
          <Button
            key={value}
            variant={filter === value ? 'default' : 'outline'}
            onClick={() => setFilter(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="form-error">
          {localizeMessage(error)}
        </p>
      )}
      <div className="panel review-list">
        {review.rows.filter(matches).map((r) => (
          <button
            className="review-row"
            aria-label={tr('{{value0}} · {{value1}}，查看日程', {
              value0: r.plan.title,
              value1: localizeMessage(r.status),
            })}
            key={r.plan.id}
            onClick={() => openPlan(r.plan)}
          >
            <div>
              <strong>
                {r.plan.occurrence ? '↻ ' : ''}
                {r.plan.title}
              </strong>
              <span className="muted">
                {r.plan.schedule.kind === 'timed'
                  ? localInput(r.plan.schedule.start, zone).replace('T', ' ')
                  : r.plan.schedule.startDate + tr(' · 全天')}{' '}
                · {localizeMessage(r.status)}
              </span>
            </div>
            <div className="review-effort">
              <span>
                {tr('计划 ')}
                {r.plannedMs === null ? tr('全天') : duration(r.plannedMs)}{' '}
                {tr(' · 实际 ')}
                {duration(r.actualMs)}
              </span>
              <span className="muted">
                {reviewAwaitingExecution(r)
                  ? tr('待执行后比较')
                  : delta(r.deltaMs)}
              </span>
            </div>
          </button>
        ))}
        {!review.rows.some(matches) && (
          <p className="muted review-empty">
            {tr('这段时间没有符合条件的日程。先到日历安排一件事。')}
          </p>
        )}
      </div>
      <p className="muted">
        {tr(
          '完成和跳过由你确认，不会新增或停止计时。未记录投入表示到期但未确认、也没有关联记录；跳过的日程仍保留原计划和已有投入。',
        )}
      </p>
    </section>
  );
}
