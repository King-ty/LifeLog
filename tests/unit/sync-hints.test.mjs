import test from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, createWorkspace, toFiles, uid } from '../../lib/core.ts';
import { countOverlappingEntries } from '../../lib/entry-intervals.ts';
import { fileChangePlan } from '../../lib/github-upload.ts';
import { MAX_FILES, syncCapacityFromFiles } from '../../lib/github-snapshot.ts';

void test('syncCapacityFromFiles matches upload limits and warns at 80 percent', () => {
  const w = createWorkspace();
  const normal = syncCapacityFromFiles(toFiles(w));
  assert.equal(normal.exceeded, false);
  assert.equal(normal.nearLimit, false);
  assert.ok(normal.files >= 2 + w.categories.length);

  const near = Object.fromEntries(
    Array.from({ length: Math.ceil(MAX_FILES * 0.8) }, (_, i) => [
      `entries/2026/01/${String(i).padStart(8, '0')}.json`,
      '{}',
    ]),
  );
  const status = syncCapacityFromFiles(near);
  assert.equal(status.files, 48000);
  assert.equal(status.nearLimit, true);
  assert.equal(status.exceeded, false);

  const tooMany = { ...near, extra: '{}' };
  for (let i = 0; i <= MAX_FILES - status.files; i++) tooMany['f' + i] = '{}';
  const over = syncCapacityFromFiles(tooMany);
  assert.equal(over.exceeded, true);
  assert.throws(
    () => {
      const big = createWorkspace(),
        template = addEntry(
          big,
          {
            startedAt: '2026-01-01T00:00:00Z',
            endedAt: '2026-01-01T00:01:00Z',
            timeZone: 'UTC',
          },
          'd',
        );
      big.entries = Array.from({ length: MAX_FILES }, (_, i) => ({
        ...template,
        id: 'entry-' + String(i).padStart(8, '0'),
      }));
      fileChangePlan(null, big);
    },
    (error) => error?.code === 'sync.capacity',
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
