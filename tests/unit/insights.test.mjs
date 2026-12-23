import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  categoryBreakdown,
  createWorkspace,
  rangeBounds,
  report,
  uid,
} from '../../lib/core.ts';
import { addNote } from '../../lib/notes.ts';
import {
  changeInTime,
  comparisonRows,
  dailyReview,
  previousPeriod,
} from '../../lib/insights.ts';

const hour = 3600000;
function entry(w, start, end, extra = {}) {
  return addEntry(
    w,
    {
      startedAt: start,
      endedAt: end,
      timeZone: 'UTC',
      description: 'synthetic',
      ...extra,
    },
    uid(),
  );
}
void test('daily category buckets clip midnight, use one root and preserve archived categories', () => {
  const w = createWorkspace(),
    root = w.categories[0],
    child = w.categories[1];
  child.parentId = root.id;
  root.archivedAt = '2026-01-01T00:00:00Z';
  entry(w, '2026-09-18T23:30Z', '2026-09-19T01:30Z', { categoryId: child.id });
  entry(w, '2026-09-19T00:00Z', '2026-09-19T01:00Z');
  const r = report(w, '2026-09-18', '2026-09-19', 'UTC');
  assert.equal(r.totalMs, 3 * hour);
  assert.equal(r.coveredMs, 2 * hour);
  assert.equal(r.count, 2);
  assert.deepEqual(
    r.daily.map((d) => d.categoryTotals),
    [{ [root.id]: hour / 2 }, { [root.id]: 1.5 * hour, none: hour }],
  );
  assert.equal(
    categoryBreakdown(r).reduce((sum, c) => sum + c.totalMs, 0),
    r.totalMs,
  );
  assert.equal(
    r.daily.reduce(
      (sum, d) =>
        sum + Object.values(d.categoryTotals).reduce((a, b) => a + b, 0),
      0,
    ),
    r.totalMs,
  );
  assert.equal(
    report(w, r.from, r.to, 'UTC', { categoryId: child.id }).totalMs,
    2 * hour,
  );
});
void test('cutoff, tags, running, conflicts, deletion and zero-width future ranges agree', () => {
  const w = createWorkspace();
  entry(w, '2026-09-19T09:00Z', '2026-09-19T11:00Z', { tags: ['qa'] });
  const conflict = entry(w, '2026-09-19T09:00Z', '2026-09-19T10:00Z', {
    tags: ['qa'],
  });
  entry(w, '2026-09-19T09:00Z', null, { tags: ['qa'] });
  const deleted = entry(w, '2026-09-19T09:00Z', '2026-09-19T10:00Z', {
    tags: ['qa'],
  });
  deleted.deletedAt = '2026-09-19T10:00:00Z';
  entry(w, '2026-09-19T09:00Z', '2026-09-19T10:00Z');
  const r = report(w, '2026-09-19', '2026-09-19', 'UTC', {
    tagId: w.tags[0].id,
    excludedIds: [conflict.id],
    endAt: Date.parse('2026-09-19T10:15:30.500Z'),
  });
  assert.equal(r.totalMs, 75 * 60000 + 30500);
  assert.equal(r.count, 1);
  assert.equal(r.excludedCount, 1);
  assert.equal(r.runningCount, 1);
  const future = report(w, '2026-09-20', '2026-09-20', 'UTC', {
    endAt: r.endAt,
  });
  assert.equal(future.totalMs, 0);
  assert.equal(future.count, 0);
  assert.equal(future.startAt, future.endAt);
});
void test('calendar buckets use actual 23 and 25 hour DST days', () => {
  for (const [date, hours] of [
    ['2025-03-09', 23],
    ['2025-11-02', 25],
  ]) {
    const w = createWorkspace(),
      bounds = rangeBounds(date, date, 'America/New_York');
    entry(
      w,
      new Date(bounds.start).toISOString(),
      new Date(bounds.end).toISOString(),
    );
    const r = report(w, date, date, 'America/New_York');
    assert.equal(r.daily[0].totalMs, hours * hour);
    assert.equal(r.daily[0].categoryTotals.none, hours * hour);
  }
});
void test('future daily review keeps dated notes without presenting future actual time', () => {
  const w = createWorkspace();
  entry(w, '2025-09-19T09:00Z', '2025-09-21T11:00Z');
  const note = addNote(w, '2025-09-20', 'future dated note', uid());
  const now = Date.parse('2025-09-19T12:00Z');
  const r = dailyReview(w, '2025-09-20', 'UTC', now);
  assert.equal(r.entries.length, 0);
  assert.equal(r.report.totalMs, 0);
  assert.equal(r.unrecordedMs, 0);
  assert.equal(r.notes[0].id, note.id);
  assert.throws(
    () => previousPeriod('day', '2026-09-19', '2026-09-19', 'UTC', NaN),
    /无效时间/,
  );
});
void test('week comparison aligns weekday and exact clock including seconds, full mode uses previous Sunday end', () => {
  const now = Date.parse('2026-09-19T02:15:30.500Z');
  const r = previousPeriod(
    'week',
    '2026-09-14',
    '2026-09-19',
    'Asia/Shanghai',
    now,
  );
  assert.equal(r.from, '2026-09-07');
  assert.equal(r.to, '2026-09-12');
  assert.equal(r.endAt, Date.parse('2026-09-12T02:15:30.500Z'));
  const full = previousPeriod(
    'week',
    '2026-09-14',
    '2026-09-19',
    'Asia/Shanghai',
    now,
    'full',
  );
  assert.equal(full.to, '2026-09-13');
  assert.equal(full.endAt, Date.parse('2026-09-13T16:00Z'));
});
void test('month comparison clamps missing dates, handles leap years and year boundary', () => {
  for (const [year, end] of [
    ['2025', '2025-02-28'],
    ['2024', '2024-02-29'],
  ]) {
    const r = previousPeriod(
      'month',
      `${year}-03-01`,
      `${year}-03-31`,
      'UTC',
      Date.parse(`${year}-03-31T12:00Z`),
    );
    assert.equal(r.to, end);
    assert.equal(r.endAt, Date.parse(`${year}-03-01T00:00Z`));
    assert.equal(r.shorter, true);
  }
  const jan = previousPeriod(
    'month',
    '2026-01-01',
    '2026-01-12',
    'UTC',
    Date.parse('2026-01-12T15:30Z'),
  );
  assert.equal(jan.from, '2025-12-01');
  assert.equal(jan.endAt, Date.parse('2025-12-12T15:30Z'));
});
void test('custom previous period is adjacent with the same natural day count and clips unfinished ranges', () => {
  const r = previousPeriod(
    'custom',
    '2026-09-10',
    '2026-09-12',
    'UTC',
    Date.parse('2026-09-19T12:00Z'),
  );
  assert.equal(r.from, '2026-09-07');
  assert.equal(r.to, '2026-09-09');
  const running = previousPeriod(
    'custom',
    '2026-09-18',
    '2026-09-20',
    'UTC',
    Date.parse('2026-09-19T12:00Z'),
  );
  assert.equal(running.from, '2026-09-15');
  assert.equal(running.endAt, Date.parse('2026-09-16T12:00Z'));
  assert.throws(
    () =>
      previousPeriod('custom', '2026-09-20', '2026-09-19', 'UTC', Date.now()),
    /结束日期/,
  );
  assert.throws(
    () => report(createWorkspace(), '2024-01-01', '2025-01-01', 'UTC'),
    /366/,
  );
});
void test('comparison cutoff handles DST gaps and folds explicitly', () => {
  const gap = previousPeriod(
    'week',
    '2025-03-10',
    '2025-03-16',
    'America/New_York',
    Date.parse('2025-03-16T06:30Z'),
  );
  assert.equal(gap.clockAdjusted, true);
  assert.equal(gap.endAt, Date.parse('2025-03-09T07:00Z'));
  const fold = previousPeriod(
    'week',
    '2025-11-03',
    '2025-11-09',
    'America/New_York',
    Date.parse('2025-11-09T06:30Z'),
  );
  assert.equal(fold.endAt, Date.parse('2025-11-02T05:30Z'));
});
void test('comparison includes categories present only in the previous period and no infinite percentages', () => {
  const w = createWorkspace();
  entry(w, '2026-09-01T09:00Z', '2026-09-01T10:00Z', {
    categoryId: w.categories[0].id,
  });
  const before = report(w, '2026-09-01', '2026-09-01', 'UTC'),
    after = report(w, '2026-09-02', '2026-09-02', 'UTC');
  const rows = comparisonRows(after, before);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].currentMs, 0);
  assert.equal(rows[0].previousMs, hour);
  assert.deepEqual(changeInTime(hour, 0), {
    deltaMs: hour,
    percent: null,
    state: 'new',
  });
  assert.deepEqual(changeInTime(0, 0), {
    deltaMs: 0,
    percent: null,
    state: 'empty',
  });
  assert.equal(changeInTime(0, hour).percent, -100);
});
void test('daily review combines original entities, clips actual time and leaves chosen note dates unchanged on travel', () => {
  const w = createWorkspace();
  const e = entry(w, '2026-09-18T23:30Z', '2026-09-19T01:30Z');
  const live = entry(w, '2026-09-19T02:00Z', null);
  const n = addNote(w, '2026-09-19', 'original note', uid());
  const deleted = addNote(w, '2026-09-19', 'deleted', uid());
  deleted.deletedAt = new Date().toISOString();
  const before = JSON.stringify(w),
    now = Date.parse('2026-09-19T03:00Z');
  const r = dailyReview(w, '2026-09-19', 'UTC', now);
  assert.deepEqual(
    r.entries.map((e) => e.id),
    [e.id, live.id],
  );
  assert.equal(r.notes[0].id, n.id);
  assert.equal(r.report.totalMs, 1.5 * hour);
  assert.equal(r.unrecordedMs, 1.5 * hour);
  const travel = dailyReview(w, '2026-09-19', 'Asia/Shanghai', now);
  assert.equal(travel.notes[0].id, n.id);
  assert.equal(travel.report.totalMs, 2 * hour);
  const conflict = dailyReview(w, '2026-09-19', 'UTC', now, [
    { collection: 'entries', entityId: e.id },
    { collection: 'notes', entityId: n.id },
  ]);
  assert.equal(conflict.report.totalMs, 0);
  assert.equal(conflict.entries.length, 2);
  assert.ok(conflict.noteConflicts.has(n.id));
  assert.equal(JSON.stringify(w), before);
});
