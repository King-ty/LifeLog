import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  addEntry,
  report,
  rangeBounds,
} from '../../lib/core.ts';
import {
  intervalCoverage,
  share,
  dayPortion,
} from '../../lib/time-coverage.ts';
const hour = 3600000;
const day = '2026-03-02';
const base = Date.parse(day + 'T00:00:00Z');
const at = (h) => new Date(base + h * hour).toISOString();
function add(w, start, end, categoryId) {
  return addEntry(
    w,
    {
      startedAt: at(start),
      endedAt: end == null ? null : at(end),
      categoryId,
      timeZone: 'UTC',
    },
    start === 7 ? 'device-other' : 'device-interval',
  );
}

void test('coverage sweep agrees with a minute-by-minute oracle including contained, triple and touching intervals', () => {
  for (const intervals of [
    [
      [0, 60],
      [30, 60],
    ],
    [
      [0, 30],
      [0, 30],
      [0, 30],
    ],
    [
      [0, 60],
      [0, 20],
      [10, 45],
      [20, 55],
      [50, 60],
    ],
    [
      [0, 30],
      [30, 60],
    ],
    [],
    ...Array.from({ length: 90 }, (_, i) =>
      Array.from({ length: i % 18 }, (_, j) => {
        const a = (i * 11 + j * 13) % 50;
        return [a, a + ((i * 3 + j * 7) % 40) + 1];
      }).sort((a, b) => a[0] - b[0]),
    ),
  ]) {
    const counts = Array.from(
      { length: 100 },
      (_, i) => intervals.filter(([a, b]) => a <= i && i < b).length,
    );
    const output = intervalCoverage(intervals, 73, 100);
    assert.equal(
      output.totalMs,
      counts.reduce((s, c) => s + c, 0),
    );
    assert.equal(output.coveredMs, counts.filter((n) => n).length);
    assert.equal(output.overlapMs, counts.filter((n) => n >= 2).length);
    assert.equal(
      output.occupiedMs,
      counts.filter((n, index) => n || index >= 73).length,
    );
  }
  const w = createWorkspace();
  for (let i = 0; i < 3; i++) add(w, 8, 8.5);
  const r = report(w, day, day, 'UTC', { endAt: base + 9 * hour });
  assert.deepEqual(
    [r.totalMs, r.coveredMs, r.overlapMs, r.unrecordedMs],
    [1.5 * hour, 0.5 * hour, 0.5 * hour, 8.5 * hour],
  );
});
void test('shares use raw totals, elapsed wall period and actual calendar length', () => {
  const w = createWorkspace();
  add(w, 0, 6, w.categories[0].id);
  add(w, 6, 12, w.categories[1].id);
  const r = report(w, day, day, 'UTC', { endAt: base + 18 * hour });
  assert.equal(share(6 * hour, r, 'recorded'), 0.5);
  assert.equal(share(6 * hour, r, 'elapsed'), 1 / 3);
  assert.equal(share(6 * hour, r, 'calendar'), 0.25);
  assert.equal(r.unrecordedMs, 6 * hour);
  assert.equal(r.remainingMs, 6 * hour);
  const empty = report(w, day, day, 'UTC', { endAt: base });
  for (const basis of ['recorded', 'elapsed', 'calendar'])
    assert.equal(share(0, empty, basis), 0);
  add(w, 0, 12);
  add(w, 0, 12);
  const parallel = report(w, day, day, 'UTC', { endAt: base + 18 * hour });
  assert.equal(share(parallel.totalMs, parallel, 'calendar'), 1.5);
  assert.equal(share(parallel.totalMs, parallel, 'elapsed'), 2);
  assert.equal(parallel.unrecordedMs, 6 * hour);
  for (const [date, hours] of [
    ['2026-03-08', 23],
    ['2026-11-01', 25],
  ]) {
    const r = report(w, date, date, 'America/New_York');
    assert.equal(r.calendarMs, hours * hour);
    assert.equal(share(hour, r, 'calendar'), 1 / hours);
  }
});
void test('running timers cover gaps but conflicts, tombstones and all unfinished entries stay out of totals', () => {
  const w = createWorkspace();
  add(w, 1, 5);
  add(w, 4, 6);
  add(w, 5, null);
  add(w, 7, null);
  const conflict = add(w, 0, 1);
  const deleted = add(w, 0, 1);
  deleted.deletedAt = at(7);
  const r = report(w, day, day, 'UTC', {
    endAt: base + 8 * hour,
    excludedIds: [conflict.id],
  });
  assert.deepEqual(
    [
      r.totalMs,
      r.coveredMs,
      r.overlapMs,
      r.occupiedMs,
      r.unrecordedMs,
      r.runningCount,
    ],
    [6 * hour, 5 * hour, hour, 7 * hour, hour, 2],
  );
});
void test('a single record has two partial day views, moved by display zone only', () => {
  const w = createWorkspace(),
    e = add(w, -1, 7);
  const results = ['2026-03-01', day].map((date) =>
    dayPortion(e, rangeBounds(date, date, 'UTC'), base + 24 * hour),
  );
  assert.deepEqual(
    results.map((v) => [v.dayMs, v.totalMs, v.crosses]),
    [
      [hour, 8 * hour, true],
      [7 * hour, 8 * hour, true],
    ],
  );
  assert.equal(
    dayPortion(e, rangeBounds(day, day, 'Asia/Shanghai'), base + 24 * hour)
      .dayMs,
    8 * hour,
  );
  const dst = { startedAt: '2026-11-01T03:00Z', endedAt: '2026-11-01T12:00Z' };
  assert.equal(
    dayPortion(
      dst,
      rangeBounds('2026-11-01', '2026-11-01', 'America/New_York'),
      0,
    ).dayMs,
    8 * hour,
  );
});
