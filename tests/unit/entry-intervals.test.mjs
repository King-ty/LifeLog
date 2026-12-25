import test from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, createWorkspace } from '../../lib/core.ts';
import { defaultEntryInterval } from '../../lib/entry-intervals.ts';

const device = 'device-interval-1';

void test('default manual interval refuses a day that has not started yet', () => {
  const now = Date.parse('2026-09-01T10:00:00.000Z');
  assert.equal(defaultEntryInterval([], '2026-09-02', 'UTC', now), null);
});

void test('default manual interval picks the latest whole-minute gap capped to one hour', () => {
  const w = createWorkspace();
  addEntry(
    w,
    {
      startedAt: '2026-09-01T08:00:00.000Z',
      endedAt: '2026-09-01T09:30:00.000Z',
      timeZone: 'UTC',
      source: 'manual',
    },
    device,
  );
  const now = Date.parse('2026-09-01T12:00:42.000Z');
  const interval = defaultEntryInterval(w.entries, '2026-09-01', 'UTC', now);
  assert.deepEqual(interval, {
    start: Date.parse('2026-09-01T11:00:00.000Z'),
    end: Date.parse('2026-09-01T12:00:00.000Z'),
  });
});

void test('default manual interval respects a short gap and never crosses midnight', () => {
  const w = createWorkspace();
  addEntry(
    w,
    {
      startedAt: '2026-09-01T11:30:00.000Z',
      endedAt: '2026-09-01T11:40:00.000Z',
      timeZone: 'UTC',
      source: 'manual',
    },
    device,
  );
  const shortGap = defaultEntryInterval(
    w.entries,
    '2026-09-01',
    'UTC',
    Date.parse('2026-09-01T11:50:00.000Z'),
  );
  assert.deepEqual(shortGap, {
    start: Date.parse('2026-09-01T11:40:00.000Z'),
    end: Date.parse('2026-09-01T11:50:00.000Z'),
  });

  const justAfterMidnight = defaultEntryInterval(
    [],
    '2026-09-01',
    'UTC',
    Date.parse('2026-09-01T00:20:00.000Z'),
  );
  assert.deepEqual(justAfterMidnight, {
    start: Date.parse('2026-09-01T00:00:00.000Z'),
    end: Date.parse('2026-09-01T00:20:00.000Z'),
  });
});
