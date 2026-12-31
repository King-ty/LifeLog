import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  addEntry,
  report,
  rangeBounds,
} from '../../lib/core.ts';
import {
  daySegments,
  trendSeries,
  annualSummary,
  calendarMonth,
  onThisDay,
} from '../../lib/insight-series.ts';
const hour = 3600000;
function put(w, start, end, extra = {}) {
  return addEntry(
    w,
    {
      startedAt: start,
      endedAt: end,
      timeZone: 'UTC',
      description: 'synthetic',
      ...extra,
    },
    'synthetic-device',
  );
}
void test('clock/map clip midnight and cutoff, preserve overlap lanes and category colors', () => {
  const w = createWorkspace(),
    root = w.categories[0],
    child = w.categories[1];
  child.parentId = root.id;
  put(w, '2025-01-01T23:00Z', '2025-01-02T02:00Z', { categoryId: child.id });
  put(w, '2025-01-02T01:00Z', '2025-01-02T03:00Z');
  put(w, '2025-01-02T02:00Z', '2025-01-02T04:00Z');
  const excluded = put(w, '2025-01-02T00:00Z', '2025-01-02T03:00Z');
  put(w, '2025-01-02T00:00Z', null);
  const r = report(w, '2025-01-02', '2025-01-02', 'UTC', {
    endAt: Date.parse('2025-01-02T03:30Z'),
    excludedIds: [excluded.id],
  });
  const day = daySegments(r, r.from);
  assert.equal(day.totalMs, r.totalMs);
  assert.equal(day.totalMs, 5.5 * hour);
  assert.equal(day.laneCount, 2);
  assert.equal(day.segments[0].color, root.color);
  assert.equal(day.segments[0].categoryId, root.id);
  assert.equal(day.segments[2].lane, day.segments[0].lane);
  assert.equal(daySegments(r, '2025-01-03').segments.length, 0);
});
void test('clock ticks and map retain repeated, skipped and half-hour DST transitions', () => {
  for (const [date, zone, hours] of [
    ['2025-03-09', 'America/New_York', 23],
    ['2025-11-02', 'America/New_York', 25],
    ['2025-10-05', 'Australia/Lord_Howe', 23.5],
  ]) {
    const w = createWorkspace(),
      bounds = rangeBounds(date, date, zone);
    put(
      w,
      new Date(bounds.start).toISOString(),
      new Date(bounds.end).toISOString(),
    );
    const d = daySegments(report(w, date, date, zone), date);
    assert.equal(d.hours, hours);
    assert.equal(d.totalMs, hours * hour);
    assert.equal(d.ticks.length, Math.ceil(hours));
    assert.ok(d.ticks.every((t, i) => i === 0 || t.at > d.ticks[i - 1].at));
    if (hours === 25)
      assert.equal(d.ticks.filter((t) => t.label === '01:00').length, 2);
    if (hours === 23)
      assert.equal(d.ticks.filter((t) => t.label === '02:00').length, 0);
  }
});
void test('weekly trends start Monday, partial boundaries conserve total and future buckets stay empty', () => {
  const w = createWorkspace();
  put(w, '2024-12-29T23:00Z', '2024-12-30T01:00Z');
  put(w, '2025-01-02T01:00Z', '2025-01-02T03:00Z');
  const r = report(w, '2024-12-29', '2025-01-08', 'UTC', {
    endAt: Date.parse('2025-01-03T12:00Z'),
  });
  const weeks = trendSeries(r, 'week');
  assert.deepEqual(
    weeks.map((x) => [x.from, x.to, x.totalMs / hour, x.future]),
    [
      ['2024-12-29', '2024-12-29', 1, false],
      ['2024-12-30', '2025-01-05', 3, false],
      ['2025-01-06', '2025-01-08', 0, true],
    ],
  );
  for (const unit of ['day', 'week', 'month'])
    assert.equal(
      trendSeries(r, unit).reduce((a, b) => a + b.totalMs, 0),
      r.totalMs,
    );
});
void test('annual review separates missing days from filtered zero and ignores future days', () => {
  const w = createWorkspace();
  put(w, '2024-02-29T01:00Z', '2024-02-29T03:00Z', {
    categoryId: w.categories[0].id,
  });
  put(w, '2024-03-01T01:00Z', '2024-03-01T04:00Z', {
    categoryId: w.categories[1].id,
  });
  const opts = { endAt: Date.parse('2024-03-01T12:00Z') };
  const all = report(w, '2024-01-01', '2024-12-31', 'UTC', opts);
  const selected = report(w, all.from, all.to, 'UTC', {
    ...opts,
    categoryId: w.categories[0].id,
  });
  const s = annualSummary(selected, all, [
    { date: '2024-02-29', deletedAt: null },
    { date: '2024-03-01', deletedAt: 'deleted' },
    { date: '2023-01-01', deletedAt: null },
  ]);
  assert.equal(s.activeDays, 1);
  assert.equal(s.elapsedDays, 61);
  assert.equal(s.averageActiveMs, 2 * hour);
  assert.equal(s.most.date, '2024-02-29');
  assert.equal(s.noteCount, 1);
  assert.ok(s.knownDays.has('2024-03-01'));
  assert.ok(!s.knownDays.has('2024-03-02'));
  assert.equal(s.months.length, 12);
  assert.equal(s.months[3].future, true);
  const feb = calendarMonth(2024, 2);
  assert.equal(feb.filter(Boolean).length, 29);
  assert.equal(feb[3], '2024-02-01');
  assert.equal(calendarMonth(2025, 2).filter(Boolean).length, 28);
});
void test('dense overlap lanes do not lose records or overlap inside a lane', () => {
  const w = createWorkspace(),
    sample = put(w, '2025-01-02T01:00Z', '2025-01-02T02:00Z');
  w.entries = Array.from({ length: 10000 }, (_, i) => ({
    ...sample,
    id: `entry-${i}`,
  }));
  const r = report(w, '2025-01-02', '2025-01-02', 'UTC');
  const start = performance.now(),
    d = daySegments(r, r.from);
  assert.equal(d.laneCount, 10000);
  assert.equal(d.totalMs, 10000 * hour);
  assert.equal(new Set(d.segments.map((s) => s.lane)).size, 10000);
  assert.ok(
    performance.now() - start < 3000,
    '10k overlap allocation should not be quadratic',
  );
});

void test('on-this-day keeps past local-date clips and notes, skips non-leap anniversaries and excluded entries', () => {
  const w = createWorkspace();
  const e = put(w, '2024-02-28T23:30Z', '2024-02-29T00:30Z');
  const excluded = put(w, '2020-02-29T01:00Z', '2020-02-29T02:00Z');
  w.notes = [{ id: 'synthetic-note', date: '2020-02-29', deletedAt: null }];
  const result = onThisDay(
    w,
    '2028-02-29',
    'UTC',
    Date.parse('2028-03-01T00:00Z'),
    [excluded.id],
  );
  assert.deepEqual(result, [
    { date: '2024-02-29', totalMs: 1800000, recordCount: 1, noteCount: 0 },
    { date: '2020-02-29', totalMs: 0, recordCount: 0, noteCount: 1 },
  ]);
  assert.deepEqual(
    onThisDay(
      w,
      '2028-02-29',
      'Asia/Shanghai',
      Date.parse('2028-03-01T00:00Z'),
      [e.id, excluded.id, 'synthetic-note'],
    ),
    [],
  );
});
