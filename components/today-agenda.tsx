'use client';
import { useI18n } from '@/components/i18n-provider';
import { useMemo, useState } from 'react';
import { CalendarDays, Play, Bell, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PlanOutcomeActions } from '@/components/plan-outcome-actions';
import { dateKey, localInput, type Workspace } from '@/lib/core';
import { planList } from '@/lib/plans';
import type { LocalState } from '@/lib/browser-store';

export function TodayAgenda({
  state,
  zone,
  now,
  change,
  openPlan,
  startPlan,
  pending,
  reminders,
  compact = false,
}: {
  state: LocalState;
  zone: string;
  now: number;
  pending: number;
  reminders: () => void;
  compact?: boolean;
  change: (
    fn: (w: Workspace, s: LocalState) => void,
    message?: string,
  ) => Promise<unknown>;
  openPlan: (id?: string) => void;
  startPlan: (id: string) => Promise<unknown>;
}) {
  const { tr, message: localizeMessage } = useI18n();

  const today = dateKey(now, zone),
    w = state.workspace;
  const plans = useMemo(
    () => planList(w, { from: today, to: today }, zone),
    [w, today, zone],
  );
  const [all, setAll] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const done = plans.filter((p) => p.outcome?.status === 'completed').length;
  async function start(id: string) {
    setBusy(true);
    setError('');
    try {
      await startPlan(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('无法开始计时'));
    } finally {
      setBusy(false);
    }
  }
  if (compact) {
    const next = plans.find(
      (p) =>
        !p.outcome &&
        (p.schedule.kind === 'all-day' || Date.parse(p.schedule.end) > now),
    );
    if (!next)
      return (
        <div className="agenda-empty">
          <p>{tr('暂无即将开始的日程')}</p>
          <Button variant="outline" onClick={() => openPlan()}>
            {tr('去日历安排')}
          </Button>
        </div>
      );
    return (
      <button className="mobile-next-plan" onClick={() => openPlan(next.id)}>
        <CalendarDays size={19} />
        <span>
          <strong>
            {tr('接下来')} · {next.title}
          </strong>
          <small>
            {next.schedule.kind === 'all-day'
              ? tr('全天')
              : `${localInput(next.schedule.start, zone).slice(11)} – ${localInput(next.schedule.end, zone).slice(11)}`}
          </small>
        </span>
        <ArrowRight size={17} />
      </button>
    );
  }
  return (
    <section className="panel today-agenda">
      <div className="panel-title">
        <div className="task-heading">
          <CalendarDays size={20} />
          <h2>{tr('今日安排')}</h2>
          <span className="subtle-count">
            {tr('事项数量', { count: plans.length })}
          </span>
          <span className="muted">
            {tr('完成 ')}
            {done}
          </span>
        </div>
        <div className="task-heading">
          <Button variant="ghost" onClick={reminders}>
            <Bell size={16} />
            {pending
              ? tr('{{value0}} 条待处理提醒', { value0: pending })
              : tr('提醒')}
          </Button>
          <Button variant="outline" onClick={() => openPlan()}>
            {tr('打开日历')}
            <ArrowRight size={16} />
          </Button>
        </div>
      </div>
      {!plans.length && (
        <div className="agenda-empty">
          <p>{tr('今天还没有日程，给想做的事留一段时间。')}</p>
          <Button variant="outline" onClick={() => openPlan()}>
            {tr('去日历安排')}
          </Button>
        </div>
      )}
      {(all ? plans : plans.slice(0, 5)).map((p) => {
        const locked = state.conflicts.some(
          (c) =>
            (c.collection === 'plans' && c.entityId === p.id) ||
            (c.collection === 'planSeries' &&
              c.entityId === p.occurrence?.seriesId),
        );
        const running = w.entries.some(
          (e) => e.planId === p.id && !e.endedAt && !e.deletedAt,
        );
        const status = locked
          ? tr('待解决冲突')
          : p.outcome?.status === 'completed'
            ? tr('已完成')
            : p.outcome?.status === 'skipped'
              ? tr('已跳过')
              : p.schedule.kind === 'timed' && Date.parse(p.schedule.end) < now
                ? tr('待确认')
                : tr('待进行');
        return (
          <article
            key={p.id}
            className={'agenda-row ' + (p.outcome ? 'is-finished' : '')}
          >
            <span
              className="agenda-mark"
              style={{
                background:
                  w.categories.find((c) => c.id === p.categoryId)?.color ||
                  '#8293a2',
              }}
            />
            <button
              className="agenda-description"
              onClick={() => openPlan(p.id)}
            >
              <strong>{p.title}</strong>
              <span>
                {p.schedule.kind === 'all-day'
                  ? tr('全天')
                  : `${localInput(p.schedule.start, zone).slice(11)} – ${localInput(p.schedule.end, zone).slice(11)}`}{' '}
                · {status}
                {running ? tr(' · 仍在计时') : ''}
              </span>
            </button>
            <div className="agenda-actions">
              {!p.outcome && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={tr('开始日程：') + p.title}
                  disabled={busy || locked}
                  onClick={() => void start(p.id)}
                >
                  <Play size={16} />
                </Button>
              )}
              <PlanOutcomeActions
                plan={p}
                change={change}
                disabled={locked || busy}
              />
              <Button variant="ghost" onClick={() => openPlan(p.id)}>
                {tr('改期')}
              </Button>
            </div>
          </article>
        );
      })}
      {plans.length > 5 && (
        <Button variant="ghost" onClick={() => setAll(!all)}>
          {all
            ? tr('收起')
            : tr('查看全部 {{value0}} 项安排', { value0: plans.length })}
        </Button>
      )}
      {error && (
        <p className="form-error" role="alert">
          {localizeMessage(error)}
        </p>
      )}
    </section>
  );
}
