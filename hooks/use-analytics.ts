'use client';
import { useApplicationQuery } from '@/hooks/use-application-query';
import { useMemo, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { useLocalRange } from '@/hooks/use-local-range';
import type { LocalState } from '@/lib/local-state';
import { previousPeriod } from '@/lib/insights';
import { periodRange, loadReport, type Conflict } from '@/lib/core';

export function useAnalytics({
  state,
  conflicts,
  zone,
  today,
  now,
  active,
  clockKey,
}: {
  state: LocalState | null;
  conflicts: Conflict[] | undefined;
  zone: string;
  today: string;
  now: number;
  active: boolean;
  clockKey: string;
}) {
  const { message } = useI18n();
  const [view, setView] = useState('overview');
  const [category, setCategory] = useState('all');
  const [tag, setTag] = useState('all');
  const [period, setPeriod] = useState('week');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const minute = Math.floor(now / 60000) * 60000;
  const excludedIds = useMemo(
    () =>
      conflicts
        ?.filter((c) => c.collection === 'entries')
        .map((c) => c.entityId) || [],
    [conflicts],
  );
  const range =
    period === 'custom'
      ? { from: customFrom || today, to: customTo || today }
      : periodRange(period, zone, new Date(now));
  const queryFrom = useMemo(() => {
    if (!active) return '';
    if (view === 'comparison') {
      try {
        return previousPeriod(period, range.from, range.to, zone, now, 'full')
          .from;
      } catch {
        return range.from;
      }
    }
    return range.from;
  }, [active, view, period, range.from, range.to, zone, now]);
  const local = useLocalRange(state, queryFrom, range.to, zone);
  const workspace = local.workspace;
  const taskKey = JSON.stringify([
    workspace?.manifest.workspaceId,
    range.from,
    range.to,
    zone,
    category,
    tag,
  ]);
  const [shownTasks, setShownTasks] = useState({ key: taskKey, limit: 50 });
  const taskLimit = shownTasks.key === taskKey ? shownTasks.limit : 50;
  const fullClockKey = clockKey + ':' + taskKey;
  // Keep chart inputs stable within a minute so unrelated re-renders do not
  // recompute reports; resample on workspace, minute, filter or page changes.
  const [clock, setClock] = useState({
    workspace,
    minute,
    key: fullClockKey,
    value: now,
  });
  const resample =
    clock.workspace !== workspace ||
    clock.minute !== minute ||
    clock.key !== fullClockKey;
  if (resample) setClock({ workspace, minute, key: fullClockKey, value: now });
  const snapshotAt = resample ? now : clock.value;
  const read = useMemo(
    () =>
      workspace && active && !local.loading && !local.error
        ? () =>
            loadReport(workspace, range.from, range.to, zone, {
              categoryId: category === 'all' ? undefined : category,
              tagId: tag === 'all' ? undefined : tag,
              excludedIds,
              endAt: snapshotAt,
            })
        : null,
    [
      workspace,
      active,
      local.loading,
      local.error,
      range.from,
      range.to,
      zone,
      category,
      tag,
      snapshotAt,
      excludedIds,
    ],
  );
  const result = useApplicationQuery(read);
  const analytics = result?.value ?? null;
  const error = result && 'error' in result ? message(result.error) : '';
  function showMoreTasks() {
    setShownTasks({ key: taskKey, limit: taskLimit + 50 });
  }
  function openDistribution(from: string, to: string, categoryId = 'all') {
    setView('distribution');
    setCategory(categoryId);
    setTag('all');
    setPeriod('custom');
    setCustomFrom(from);
    setCustomTo(to);
  }
  return {
    workspace,
    source: state,
    loading: local.loading,
    view,
    setView,
    category,
    setCategory,
    tag,
    setTag,
    period,
    setPeriod,
    customFrom,
    setCustomFrom,
    customTo,
    setCustomTo,
    range,
    excludedIds,
    snapshotAt,
    analytics,
    error: local.error || error,
    taskLimit,
    showMoreTasks,
    openDistribution,
  };
}
export type AnalyticsState = ReturnType<typeof useAnalytics>;
