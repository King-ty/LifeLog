'use client';
import { run as runOperation } from '@/lib/operation';
import { useMemo, useState } from 'react';
import {
  CalendarClock,
  Check,
  ChevronRight,
  Link2,
  Plus,
  SkipForward,
} from 'lucide-react';
import { useI18n } from './i18n-provider';
import { Input } from './ui/input';
import { dateKey, timeLabel, type Entry, type Plan } from '@/lib/core';
import type { LocalState } from '@/lib/local-state';
import type { WorkspaceChange } from '@/lib/entry-transaction';
import { linkEntryProgram } from '@/lib/plan-links';
import { setPlanOutcomeProgram } from '@/lib/plans';
import {
  checkPendingPlan,
  linkCandidates,
  pendingPlans,
} from '@/lib/pending-plans';

export type PendingActions = {
  change: WorkspaceChange;
  logPlan: (plan: Plan, date: string) => void;
  reschedule: (plan: Plan) => void;
};
type Props = PendingActions & {
  state: LocalState;
  date: string;
  zone: string;
  now: number;
};
function RecordChoice({
  state,
  plan,
  date,
  zone,
  disabled,
  onChoose,
}: {
  state: LocalState;
  plan: Plan;
  date: string;
  zone: string;
  disabled: boolean;
  onChoose: (entry: Entry) => void;
}) {
  const { tr, categoryPath } = useI18n();
  const [text, setText] = useState('');
  const [limit, setLimit] = useState(8);
  const entries = useMemo(
    () =>
      linkCandidates(state.workspace, plan, date, zone, state.conflicts, text),
    [state, plan, date, zone, text],
  );
  return (
    <div className="review-link-options">
      <Input
        type="search"
        aria-label={tr('按描述查找其他日期的记录')}
        placeholder={tr('按描述查找其他日期的记录')}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setLimit(8);
        }}
      />
      {entries.length === 0 && (
        <p className="microcopy">{tr('没有可关联的已结束记录')}</p>
      )}
      {entries.slice(0, limit).map((entry) => {
        const day = dateKey(entry.startedAt, zone),
          endDay = dateKey(entry.endedAt!, zone);
        return (
          <button
            type="button"
            key={entry.id}
            disabled={disabled}
            onClick={() => onChoose(entry)}
          >
            <span>
              {entry.description ||
                categoryPath(state.workspace, entry.categoryId)}
              <small>
                {day !== date ? day + ' ' : ''}
                {timeLabel(entry.startedAt, zone)} –{' '}
                {day !== endDay ? endDay + ' ' : ''}
                {timeLabel(entry.endedAt!, zone)}
              </small>
            </span>
            <ChevronRight size={16} />
          </button>
        );
      })}
      {limit < entries.length && (
        <button type="button" onClick={() => setLimit(limit + 20)}>
          {tr('显示更多')}
        </button>
      )}
    </div>
  );
}
export function PendingPlans({
  state,
  date,
  zone,
  now,
  change,
  logPlan,
  reschedule,
}: Props) {
  const { tr } = useI18n();
  const [choosing, setChoosing] = useState<string | null>(null);
  const [limit, setLimit] = useState(5);
  const [busy, setBusy] = useState(false);
  const plans = useMemo(
    () =>
      state.historyRemaining
        ? []
        : pendingPlans(state.workspace, date, date, zone, now, state.conflicts),
    [state, date, zone, now],
  );
  if (!plans.length) return null;
  async function apply(p: Plan, choice: Entry | 'completed' | 'skipped') {
    if (busy) return;
    setBusy(true);
    try {
      await change(
        async (w, s) => {
          checkPendingPlan(w, p, zone, s.conflicts);
          if (typeof choice === 'string')
            await runOperation(setPlanOutcomeProgram(w, p.id, choice));
          else await runOperation(linkEntryProgram(w, choice, p, s.conflicts));
        },
        choice === 'completed'
          ? tr('本次日程已完成，实际计时保持独立')
          : choice === 'skipped'
            ? tr('已跳过本次日程')
            : tr('已关联日程'),
      );
      setChoosing(null);
    } catch {
      // change() reports stale selections and storage errors in the app notice.
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel pending-plans" aria-label={tr('待确认日程')}>
      <div className="panel-title">
        <h2>{tr('待确认日程')}</h2>
        <span>{plans.length}</span>
      </div>
      <p className="microcopy">
        {tr(
          '这些日程已结束，暂时没有关联记录。可以按实际情况处理，也可以稍后再看。',
        )}
      </p>
      {plans.slice(0, limit).map((p) => {
        const s = p.schedule;
        const format = (time: string) =>
          (dateKey(time, zone) === date ? '' : dateKey(time, zone) + ' ') +
          timeLabel(time, zone);
        const open = choosing === p.id;
        return (
          <article key={p.id} className="pending-plan">
            <h3>{p.title}</h3>
            <p>
              {s.kind === 'timed'
                ? format(s.start) + ' – ' + format(s.end)
                : tr('全天')}
            </p>
            <div className="pending-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => logPlan(p, date)}
              >
                <Plus size={15} />
                {tr('补记实际')}
              </button>
              <button
                type="button"
                disabled={busy}
                aria-expanded={open}
                onClick={() => setChoosing(open ? null : p.id)}
              >
                <Link2 size={15} />
                {tr('关联已有记录')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void apply(p, 'completed')}
              >
                <Check size={15} />
                {tr('标记完成')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => reschedule(p)}
              >
                <CalendarClock size={15} />
                {tr('改期')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void apply(p, 'skipped')}
              >
                <SkipForward size={15} />
                {tr('跳过')}
              </button>
            </div>
            {open && (
              <RecordChoice
                state={state}
                date={date}
                zone={zone}
                plan={p}
                disabled={busy}
                onChoose={(entry) => void apply(p, entry)}
              />
            )}
          </article>
        );
      })}
      {plans.length > limit && (
        <button type="button" onClick={() => setLimit(limit + 10)}>
          {tr('显示更多')}
        </button>
      )}
    </section>
  );
}
