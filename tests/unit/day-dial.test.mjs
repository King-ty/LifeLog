import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dialSlices,
  concurrentItems,
  dialTime,
  planDiscrepancy,
} from '../../lib/day-dial.ts';
void test('only the overlapping half-hour splits into rings; touching boundaries stay single', () => {
  const items = [
    { id: 'bus', start: 480, end: 540 },
    { id: 'podcast', start: 510, end: 540 },
    { id: 'office', start: 540, end: 550 },
  ];
  const slices = dialSlices(items, { start: 470, end: 560 });
  assert.deepEqual(
    slices.map((s) => [s.start, s.end, s.count]),
    [
      [470, 480, 0],
      [480, 510, 1],
      [510, 540, 2],
      [540, 550, 1],
      [550, 560, 0],
    ],
  );
  assert.deepEqual(
    concurrentItems(items, slices[2]).map((x) => x.id),
    ['bus', 'podcast'],
  );
  const dense = Array.from({ length: 10000 }, (_, i) => ({
    id: String(i),
    start: 100,
    end: 102 + i,
  }));
  const [first] = dialSlices(dense, { start: 100, end: 11000 });
  assert.equal(first.items.length, 6);
  assert.equal(first.count, 10000);
  assert.equal(concurrentItems(dense, first).length, 10000);
});
void test('clock coordinates follow the same day length as the dated time scale', () => {
  const day = { start: 0, end: 86400000 };
  for (const [x, y, h] of [
    [150, 35, 0],
    [255, 150, 6],
    [150, 245, 12],
    [50, 150, 18],
  ])
    assert.equal(dialTime(x, y, day, day), h * 3600000);
  const short = { start: 0, end: 23 * 3600000 };
  assert.equal(dialTime(150, 245, short, short), 11.5 * 3600000);
});
void test('plan comparison only considers explicitly linked entries, reports late start and early finish without inferring completion', () => {
  const at = (minutes) => new Date(minutes * 60000).toISOString();
  const plan = {
    id: 'p',
    schedule: { kind: 'timed', start: at(0), end: at(60) },
  };
  const entries = [
    { planId: 'p', startedAt: at(20), endedAt: at(40) },
    { planId: 'p', startedAt: at(42), endedAt: at(55) },
    { planId: 'q', startedAt: at(0), endedAt: at(60) },
  ];
  assert.deepEqual(planDiscrepancy(plan, entries, 120 * 60000), {
    missing: false,
    lateMs: 20 * 60000,
    earlyMs: 5 * 60000,
  });
  assert.equal(planDiscrepancy(plan, [], 120 * 60000).missing, true);
  assert.equal(plan.outcome, undefined);
});
