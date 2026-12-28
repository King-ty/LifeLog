import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, addEntry, rangeBounds } from '../../lib/core.ts';
import { dayPortion } from '../../lib/time-coverage.ts';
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
    'device-interval',
  );
}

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
