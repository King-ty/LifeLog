'use client';
import { useMemo, useState } from 'react';
import { CalendarDays, Link2, Unlink2, X } from 'lucide-react';
import { useI18n } from './i18n-provider';
import {
  timeLabel,
  type Conflict,
  type Plan,
  type Workspace,
} from '@/lib/core';
import { planSuggestions, type PlanQuery } from '@/lib/plan-links';
import { getPlan } from '@/lib/recurrence';

export function PlanSuggestions({
  workspace,
  query,
  zone,
  day,
  plans,
  conflicts,
  busy,
  onSelect,
  showLinked = true,
}: {
  workspace: Workspace;
  query: PlanQuery;
  zone: string;
  day?: string;
  plans?: Plan[];
  conflicts?: Conflict[];
  busy: boolean;
  onSelect: (plan: Plan | null) => void;
  showLinked?: boolean;
}) {
  const { tr } = useI18n();
  const [dismissed, setDismissed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { start, end, categoryId, taskId, projectId, planId } = query;
  const options = useMemo(
    () =>
      dismissed
        ? []
        : planSuggestions(
            workspace,
            { start, end, categoryId, taskId, projectId, planId },
            zone,
            { day, plans, conflicts },
          ),
    [
      workspace,
      start,
      end,
      categoryId,
      taskId,
      projectId,
      planId,
      zone,
      day,
      plans,
      conflicts,
      dismissed,
    ],
  );
  const linked =
    planId && planId !== 'none' ? getPlan(workspace, planId) : null;
  if (linked)
    return (
      <div className="plan-linked">
        {showLinked && (
          <span>
            <CalendarDays size={15} />
            {linked.title}
          </span>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setDismissed(true);
            onSelect(null);
          }}
        >
          <Unlink2 size={14} />
          {tr('解除关联')}
        </button>
      </div>
    );
  if (!options.length) return null;
  return (
    <aside className="plan-suggestions" aria-label={tr('推荐关联日程')}>
      <div>
        <span>{tr('推荐关联日程')}</span>
        <button
          type="button"
          aria-label={tr('忽略这次建议')}
          onClick={() => setDismissed(true)}
        >
          <X size={14} />
          {tr('忽略')}
        </button>
      </div>
      {options.slice(0, expanded ? options.length : 2).map((p) => (
        <button
          type="button"
          disabled={busy}
          key={p.id}
          onClick={() => onSelect(p)}
        >
          <CalendarDays size={16} />
          <span>
            {p.title}
            <small>
              {p.schedule.kind === 'timed'
                ? timeLabel(p.schedule.start, zone) +
                  ' – ' +
                  timeLabel(p.schedule.end, zone)
                : tr('全天')}
            </small>
          </span>
          <span>
            <Link2 size={14} />
            {tr('关联')}
          </span>
        </button>
      ))}
      {options.length > 2 && (
        <button type="button" onClick={() => setExpanded(!expanded)}>
          {expanded
            ? tr('收起')
            : tr('显示全部 {{count}} 项', { count: options.length })}
        </button>
      )}
    </aside>
  );
}
