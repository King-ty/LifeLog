import { runInline, type Operation } from './operation.ts';
import {
  categoryBreakdown,
  dateKey,
  localInput,
  reportProgram,
  type Conflict,
  type Workspace,
} from './core.ts';
import { displayPrefix } from './display-text.ts';
export type WidgetStatistics = {
  date: string;
  timeZone: string;
  asOf: string;
  updated: string;
  totalMs: number;
  coveredMs: number;
  overlapMs: number;
  count: number;
  excludedCount: number;
  runningCount: number;
  totalText: string;
  rows: {
    id: string;
    name: string;
    color: string;
    totalMs: number;
    fraction: number;
    duration: string;
  }[];
  labels: {
    title: string;
    unit: string;
    shortUnit?: string;
    hint: string;
    empty: string;
    detail: string;
  };
};
export function widgetDuration(
  ms: number,
  shortDuration?: (ms: number) => string,
) {
  if (ms <= 0) return '0:00';
  if (ms < 30000) return shortDuration?.(ms) ?? '<1 min';
  const m = Math.round(ms / 60000);
  return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
}
/** A bounded, read-only projection. Never contains note text or sync credentials.
 * Same category rollup, exclusions and timezone boundaries as in-app reports. */
export function* widgetStatisticsProgram(
  w: Workspace,
  conflicts: Conflict[],
  zone: string,
  now: number,
  names: { none: string; other: string },
  labels: WidgetStatistics['labels'],
  shortDuration?: (ms: number) => string,
): Operation<WidgetStatistics> {
  const date = dateKey(now, zone);
  const r = yield* reportProgram(w, date, date, zone, {
    endAt: now,
    excludedIds: conflicts
      .filter((c) => c.collection === 'entries')
      .map((c) => c.entityId),
  });
  const all = categoryBreakdown(r).sort((a, b) => b.totalMs - a.totalMs);
  const rows = all.slice(0, all.length > 4 ? 3 : 4).map((c) => ({
    id: c.id,
    name: c.id === 'none' ? names.none : displayPrefix(c.name, 50),
    color: c.color,
    totalMs: c.totalMs,
  }));
  if (all.length > 4)
    rows.push({
      id: 'other',
      name: names.other,
      color: '#A5ACBE',
      totalMs: all.slice(3).reduce((n, c) => n + c.totalMs, 0),
    });
  return {
    date,
    timeZone: zone,
    asOf: new Date(now).toISOString(),
    updated: localInput(now, zone).replace('T', ' '),
    totalMs: r.totalMs,
    coveredMs: r.coveredMs,
    overlapMs: r.overlapMs,
    count: r.count,
    excludedCount: r.excludedCount,
    runningCount: r.runningCount,
    totalText: widgetDuration(r.totalMs, shortDuration),
    rows: rows.map((c) => ({
      ...c,
      fraction: r.totalMs ? c.totalMs / r.totalMs : 0,
      duration: widgetDuration(c.totalMs, shortDuration),
    })),
    labels: {
      ...labels,
      unit: r.totalMs < 60000 ? (labels.shortUnit ?? labels.unit) : labels.unit,
    },
  };
}

export function widgetStatistics(
  ...args: Parameters<typeof widgetStatisticsProgram>
) {
  return runInline(widgetStatisticsProgram(...args));
}
