import test from 'node:test';
import assert from 'node:assert/strict';
import { dialSlices, concurrentItems } from '../../lib/day-dial.ts';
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
