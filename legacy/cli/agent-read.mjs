import { report } from '../lib/report.ts';
import {
  categoryIncludes,
  dateKey,
  rangeBounds,
  validDate,
} from '../../lib/core.ts';
import { unrecordedIntervals } from '../../lib/entry-intervals.ts';
import { runningTimers } from '../../lib/entry-time.ts';
import { dayPortion } from '../../lib/time-coverage.ts';
import { planList } from '../../lib/plans.ts';
import { digest, fail, fields, instant, text } from './agent-protocol.mjs';

import { collections } from '../../cli/agent-spec.mjs';
export { collections } from '../../cli/agent-spec.mjs';

const iso = (ms) => new Date(ms).toISOString();
const interval = ({ start, end }) => ({
  from: iso(start),
  to: iso(end),
  ms: end - start,
});

function dates(input, zone, now) {
  const from = input.from ?? dateKey(now, zone),
    to = input.to ?? from;
  if (
    !validDate(from) ||
    !validDate(to) ||
    from > to ||
    Date.parse(to) - Date.parse(from) >= 366 * 86400000
  )
    fail('invalid_time');
  try {
    return { from, to, range: rangeBounds(from, to, zone) };
  } catch {
    fail('invalid_time');
  }
}

export function queryScope(input, zone, now) {
  const { collection = 'entries', id } = input;
  if (!collections.includes(collection)) fail();
  const keys = ['workspace', 'collection'];
  const scope = { basic: collection === 'entries' };
  if (collection === 'notes') scope.profile = 'notes';
  if (collection === 'habitLogs') scope.profile = 'habit-logs';
  if (id !== undefined) {
    text(id);
    if (collection === 'entries') {
      if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) fail();
      keys.push('startedAt');
      if (input.startedAt !== undefined) {
        const start = Date.parse(instant(input.startedAt, zone));
        scope.range = { start, end: start + 1 };
      } else scope.ids = [id];
    }
    fields(input, [...keys, 'id']);
    return { scope };
  }
  keys.push('search');
  if (input.search !== undefined) text(input.search);
  if (collection === 'entries') {
    keys.push('include', 'categoryId', 'tagId');
    for (const name of ['categoryId', 'tagId'])
      if (input[name] !== undefined) text(input[name]);
    if (
      input.include !== undefined &&
      (!Array.isArray(input.include) ||
        input.include.some(
          (k) => !['entries', 'gaps', 'overlaps', 'daily'].includes(k),
        ))
    )
      fail();
    // A filtered gap must never be mistaken for unrecorded time.
    if (
      input.include?.includes('gaps') &&
      (input.search || input.tagId || input.categoryId)
    )
      fail();
  }
  const dated = ['entries', 'plans', 'notes', 'habitLogs'].includes(collection);
  if (dated) keys.push('from', 'to');
  fields(input, keys);
  const period = dated ? dates(input, zone, now) : null;
  if (collection === 'entries') scope.range = period.range;
  return { scope, period };
}

function rowInfo(row) {
  const {
    id,
    description,
    startedAt,
    endedAt,
    categoryId,
    tagIds,
    taskId,
    planId,
    projectId,
    habitId,
  } = row;
  return {
    id,
    version: digest(row),
    text: description,
    startedAt,
    endedAt,
    ...(categoryId && { categoryId }),
    ...(tagIds.length && { tagIds }),
    ...(taskId && { taskId }),
    ...(planId && { planId }),
    ...(projectId && { projectId }),
    ...(habitId && { habitId }),
  };
}

export function timers(w, meta) {
  return runningTimers(w.entries, meta.deviceId).all.map(rowInfo);
}

function project(row, collection) {
  if (collection === 'entries') return rowInfo(row);
  const {
    id,
    name,
    title,
    date,
    text,
    plannedDate,
    deadlineDate,
    schedule,
    completedAt,
    kind,
    unit,
    habitId,
    amount,
    status,
  } = row;
  return {
    id,
    version: digest(row),
    name,
    title,
    date,
    text,
    plannedDate,
    deadlineDate,
    schedule,
    completedAt,
    kind,
    unit,
    habitId,
    amount,
    status,
  };
}

// Half-open intervals. Return contact windows once, including triple overlaps.
function overlapWindows(entries, bounds, now) {
  const points = new Map();
  for (const entry of entries) {
    const { start, end, dayMs } = dayPortion(entry, bounds, now);
    if (!dayMs) continue;
    points.set(start, (points.get(start) || 0) + 1);
    points.set(end, (points.get(end) || 0) - 1);
  }
  const result = [];
  let active = 0,
    start;
  for (const [at, delta] of [...points].sort(([a], [b]) => a - b)) {
    if (active < 2 && active + delta >= 2) start = at;
    if (active >= 2 && active + delta < 2)
      result.push(interval({ start, end: at }));
    active += delta;
  }
  return result;
}

export function queryResult({ workspace: w, meta }, input, period, zone, now) {
  const {
    collection = 'entries',
    id,
    search,
    include = [],
    categoryId,
    tagId,
  } = input;
  const conflicts = new Set(
    (meta.conflicts || [])
      .filter((c) => c.collection === collection)
      .map((c) => c.entityId),
  );
  if (id) {
    const row = w[collection].find((r) => r.id === id && !r.deletedAt);
    if (!row) fail('not_found');
    if (conflicts.has(id)) fail('conflict');
    return { collection, record: project(row, collection) };
  }
  if (collection !== 'entries') {
    const data =
      collection === 'plans' ? planList(w, period, zone) : w[collection];
    const rows = data.filter(
      (r) =>
        !r.deletedAt &&
        !r.archivedAt &&
        !conflicts.has(r.id) &&
        (!period ||
          collection === 'plans' ||
          (r.date >= period.from && r.date <= period.to)) &&
        (!search ||
          (r.name ?? r.title ?? r.text ?? '')
            .toLowerCase()
            .includes(search.toLowerCase())),
    );
    return { collection, records: rows.map((r) => project(r, collection)) };
  }
  const { from, to, range } = period;
  const stats = report(w, from, to, zone, {
    categoryId,
    tagId,
    search,
    excludedIds: [...conflicts],
    endAt: now,
  });
  const {
    totalMs,
    coveredMs,
    occupiedMs,
    overlapMs,
    unrecordedMs,
    runningCount,
    excludedCount,
    count,
  } = stats;
  const result = {
    from,
    to,
    totalMs,
    coveredMs,
    occupiedMs,
    overlapMs,
    unrecordedMs,
    runningCount,
    excludedCount,
    count,
  };
  if (include.includes('daily'))
    result.daily = stats.daily.map(({ date, totalMs }) => ({ date, totalMs }));
  if (include.includes('overlaps'))
    result.overlaps = overlapWindows(
      stats.entries,
      { start: range.start, end: stats.endAt },
      now,
    );
  if (include.includes('entries') || include.includes('gaps')) {
    const running = w.entries.filter(
      (e) =>
        !e.endedAt &&
        !e.deletedAt &&
        !conflicts.has(e.id) &&
        (!categoryId || categoryIncludes(w, categoryId, e.categoryId)) &&
        (!tagId || e.tagIds.includes(tagId)) &&
        (!search ||
          e.description.toLowerCase().includes(search.toLowerCase())) &&
        dayPortion(e, range, now).dayMs > 0,
    );
    const rows = [...stats.entries, ...running].sort(
      (a, b) =>
        Date.parse(a.startedAt) - Date.parse(b.startedAt) ||
        a.id.localeCompare(b.id),
    );
    if (include.includes('entries'))
      result.entries = rows.map((e) => ({
        ...rowInfo(e),
        ms: dayPortion(e, { start: range.start, end: stats.endAt }, now).dayMs,
      }));
    if (include.includes('gaps'))
      result.gaps = unrecordedIntervals(rows, range.start, range.end, now).map(
        interval,
      );
  }
  return result;
}
