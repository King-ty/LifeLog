import test from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, createWorkspace, toFiles, uid } from '../../lib/core.ts';
import { countOverlappingEntries } from '../../lib/entry-intervals.ts';
import { fileChangePlan } from '../../lib/github-upload.ts';
import {
  workspaceSize,
  syncCapacityFromFiles,
} from '../../lib/github-snapshot.ts';

void test('workspace size is informational and does not block uploads above 60,000 files', () => {
  const w = createWorkspace();
  assert.deepEqual(workspaceSize(w), syncCapacityFromFiles(toFiles(w)));
  const sample = addEntry(
    w,
    {
      startedAt: '2026-01-01T00:00:00Z',
      endedAt: '2026-01-01T00:01:00Z',
      timeZone: 'UTC',
    },
    'd',
  );
  w.entries = Array.from({ length: 60001 }, (_, i) => ({
    ...sample,
    startedAt: new Date(
      Date.parse(sample.startedAt) + i * 86400000,
    ).toISOString(),
    endedAt: new Date(Date.parse(sample.endedAt) + i * 86400000).toISOString(),
    id: 'entry-' + String(i).padStart(8, '0'),
  }));
  const changes = fileChangePlan(null, w).changes;
  assert(changes.length > 60001);
  assert.equal(
    fileChangePlan(w, { ...w, entries: w.entries.slice(1) }).changes.length,
    1,
  );
});

void test('countOverlappingEntries counts only candidates overlapping another finished entry', () => {
  const w = createWorkspace(),
    d = uid();
  const make = (start, end, deleted = false) => {
    const e = addEntry(
      w,
      { startedAt: start, endedAt: end, timeZone: 'UTC' },
      d,
    );
    if (deleted) e.deletedAt = '2026-09-02T00:00:00Z';
    return e.id;
  };
  const a = make('2026-09-01T09:00:00Z', '2026-09-01T10:00:00Z');
  const b = make('2026-09-01T09:30:00Z', '2026-09-01T09:45:00Z');
  const c = make('2026-09-01T09:50:00Z', '2026-09-01T11:00:00Z');
  const touching = make('2026-09-01T11:00:00Z', '2026-09-01T12:00:00Z');
  const removed = make('2026-09-01T11:30:00Z', '2026-09-01T11:45:00Z', true);
  const running = make('2026-09-01T11:30:00Z', null);
  assert.equal(
    countOverlappingEntries(w.entries, [a, b, c, touching, removed, running]),
    3,
  );
  assert.equal(
    countOverlappingEntries(w.entries, [touching, removed, running]),
    0,
  );
  assert.equal(countOverlappingEntries(w.entries, [b]), 1);
  assert.equal(countOverlappingEntries(w.entries, []), 0);
});
