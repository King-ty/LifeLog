import { dateKey, duration, type Workspace, type Conflict } from './core.ts';
import { planList, planEffort } from './plans.ts';
import { effortIndex } from './effort.ts';
export function planReview(
  w: Workspace,
  from: string,
  to: string,
  zone: string,
  now = Date.now(),
  conflicts: Conflict[] = [],
) {
  const excluded = conflicts
    .filter((c) => c.collection === 'entries')
    .map((c) => c.entityId);
  const byPlan = effortIndex(w.entries, 'planId', excluded);
  const rows = planList(w, { from, to }, zone)
    .filter((p) => {
      const start =
        p.schedule.kind === 'timed'
          ? dateKey(p.schedule.start, zone)
          : p.schedule.startDate;
      return (
        start >= from &&
        start <= to &&
        !conflicts.some(
          (c) =>
            (c.collection === 'plans' && c.entityId === p.id) ||
            (c.collection === 'planSeries' &&
              c.entityId === p.occurrence?.seriesId),
        )
      );
    })
    .map((plan) => {
      const stats = planEffort(plan, byPlan.get(plan.id) || [], now);
      const ended =
        plan.schedule.kind === 'timed'
          ? Date.parse(plan.schedule.end) <= now
          : plan.schedule.endDate <= dateKey(now, zone);
      const started =
        plan.schedule.kind === 'timed'
          ? Date.parse(plan.schedule.start) <= now
          : plan.schedule.startDate <= dateKey(now, zone);
      const status =
        plan.outcome?.status === 'skipped'
          ? '已跳过'
          : plan.outcome?.status === 'completed'
            ? '已完成'
            : stats.runningMs > 0
              ? '计时中'
              : stats.entries.length === 0
                ? ended
                  ? '未记录投入'
                  : started
                    ? '进行时段'
                    : '尚未开始'
                : stats.plannedMs !== null && stats.actualMs > stats.plannedMs
                  ? '超出计划'
                  : '已有记录';
      return {
        plan,
        ...stats,
        status,
        ended,
        deltaMs:
          stats.plannedMs === null ? null : stats.actualMs - stats.plannedMs,
      };
    });
  return {
    from,
    to,
    zone,
    rows,
    total: {
      count: rows.length,
      plannedMs: rows.reduce((s, r) => s + (r.plannedMs || 0), 0),
      actualMs: rows.reduce((s, r) => s + r.actualMs, 0),
      runningMs: rows.reduce((s, r) => s + r.runningMs, 0),
      missing: rows.filter((r) => r.status === '未记录投入').length,
      over: rows.filter((r) => r.plannedMs !== null && r.actualMs > r.plannedMs)
        .length,
    },
  };
}
export function reviewCsv(review: ReturnType<typeof planReview>) {
  const cell = (value: string | number | null | undefined) =>
    '"' +
    String(value ?? '')
      .replace(/^[=+@\-\t\r]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  return (
    '\ufeff' +
    [
      [
        '日程',
        '开始',
        '结束',
        '报表时区',
        '计划分钟',
        '实际分钟',
        '计时中分钟',
        '差额分钟',
        '状态',
        '日程 ID',
      ],
      ...review.rows.map((r) => [
        r.plan.title,
        r.plan.schedule.kind === 'timed'
          ? r.plan.schedule.start
          : r.plan.schedule.startDate,
        r.plan.schedule.kind === 'timed'
          ? r.plan.schedule.end
          : r.plan.schedule.endDate,
        review.zone,
        r.plannedMs === null ? '' : r.plannedMs / 60000,
        r.actualMs / 60000,
        r.runningMs / 60000,
        r.deltaMs === null ? '' : r.deltaMs / 60000,
        r.status,
        r.plan.id,
      ]),
    ]
      .map((row) => row.map(cell).join(','))
      .join('\r\n') +
    '\r\n'
  );
}
export function deltaLabel(ms: number | null) {
  return ms === null
    ? '全天，无时长预算'
    : ms === 0
      ? '与计划一致'
      : `${ms > 0 ? '多' : '少'} ${duration(Math.abs(ms))}`;
}

export type ReviewFilter =
  | 'all'
  | 'unlogged'
  | 'over'
  | 'completed'
  | 'skipped';
type ReviewRow = ReturnType<typeof planReview>['rows'][number];
// Stable filter identifiers are separate from presentation language. Preserve
// the existing report/CSV status values for backwards-compatible exports.
export function matchesReviewFilter(row: ReviewRow, filter: ReviewFilter) {
  if (filter === 'all') return true;
  if (filter === 'over')
    return row.plannedMs !== null && row.actualMs > row.plannedMs;
  const status = {
    unlogged: '未记录投入',
    completed: '已完成',
    skipped: '已跳过',
  };
  return row.status === status[filter];
}
export function reviewAwaitingExecution(row: ReviewRow) {
  return row.status === '尚未开始' || row.status === '进行时段';
}
