import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeBounds } from '../../lib/core.ts';
import {
  monthNeighbors,
  LocalRanges,
  addRange,
} from '../../lib/local-ranges.ts';

void test('display months cross years and DST by local dates and only prefetch near a boundary', () => {
  const zone = 'America/New_York';
  assert.deepEqual(monthNeighbors('2024-12-31', zone), [
    rangeBounds('2024-12-01', '2024-12-31', zone),
    rangeBounds('2025-01-01', '2025-01-31', zone),
  ]);
  assert.deepEqual(monthNeighbors('2024-03-02', zone), [
    rangeBounds('2024-03-01', '2024-03-31', zone),
    rangeBounds('2024-02-01', '2024-02-29', zone),
  ]);
  assert.equal(monthNeighbors('2024-03-10', zone).length, 1);
});

void test('a bounded revision cache reuses the calendar page, evicts distant ranges and retries failed reads', async () => {
  const zone = 'Asia/Shanghai';
  const month = rangeBounds('2025-02-01', '2025-02-28', zone);
  const day = rangeBounds('2025-02-02', '2025-02-02', zone);
  const bridge = {
    id: 'span',
    startedAt: '2020-02-01T09:00:00Z',
    endedAt: '2025-02-02T01:00:00Z',
  };
  const next = {
    id: 'later',
    startedAt: '2025-02-03T09:00:00Z',
    endedAt: null,
  };
  let calls = 0;
  const cache = new LocalRanges(async () => {
    if (++calls === 1) throw new Error('interrupted');
    return [bridge, next];
  });
  await assert.rejects(cache.get(month), /interrupted/);
  await cache.get(month);
  assert.deepEqual(await cache.get(day), [bridge]);
  assert.equal(calls, 2);
  await cache.get(rangeBounds('2011-05-11', '2011-05-12', zone));
  await cache.get(day);
  assert.equal(calls, 4);
  const source = {
    entries: [{ ...bridge, description: 'fresh' }],
    entryWindow: { from: day.start, total: 2 },
  };
  const result = addRange(source, [[bridge, next], [bridge]]);
  assert.deepEqual(result.entries, [source.entries[0], next]);
  assert.equal(source.entries.length, 1);
});
