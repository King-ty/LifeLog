import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  addEntry,
  report,
  categoryBreakdown,
  categoryIncludes,
  rangeBounds,
  localInput,
  uid,
} from '../../lib/core.ts';
import {
  recordedIntervals,
  unrecordedIntervals,
  wholeMinuteInterval,
  overlapDetails,
  resolveEntryInput,
} from '../../lib/entry-intervals.ts';

const ms = (value) => Date.parse(value);
void test('selected instants survive a repeated wall-clock hour in the entry form', () => {
  const from = '2025-11-02T05:00:00.000Z',
    to = '2025-11-02T06:00:00.000Z',
    zone = 'America/New_York';
  assert.equal(localInput(from, zone), localInput(to, zone));
  assert.equal(resolveEntryInput(localInput(from, zone), zone, from), from);
  assert.equal(resolveEntryInput(localInput(to, zone), zone, ms(to)), to);
  assert.equal(
    resolveEntryInput('2025-11-02T02:00', zone, from),
    '2025-11-02T07:00:00.000Z',
  );
});
function add(w, from, to, extra = {}) {
  return addEntry(
    w,
    { startedAt: from, endedAt: to, timeZone: 'UTC', ...extra },
    uid(),
  );
}
void test('uncategorized-only reports have a visible category row and can be filtered', () => {
  const w = createWorkspace();
  add(w, '2025-01-01T09:00Z', '2025-01-01T10:00Z');
  const r = report(w, '2025-01-01', '2025-01-01', 'UTC', {
    categoryId: 'none',
  });
  assert.equal(r.count, 1);
  assert.equal(categoryBreakdown(r)[0].name, '未分类');
  assert.equal(categoryBreakdown(r)[0].totalMs, 3600000);
});
void test('category filters include children and archived history without double counting', () => {
  const w = createWorkspace(),
    parent = w.categories[0],
    child = {
      ...parent,
      id: uid(),
      name: 'child',
      parentId: parent.id,
      archivedAt: '2025-01-03T00:00Z',
    };
  w.categories.push(child);
  add(w, '2025-01-01T09:00Z', '2025-01-01T10:00Z', { categoryId: child.id });
  add(w, '2025-01-01T10:00Z', '2025-01-01T10:30Z');
  assert.equal(categoryIncludes(w, parent.id, child.id), true);
  assert.equal(categoryIncludes(w, 'none', child.id), false);
  assert.equal(
    report(w, '2025-01-01', '2025-01-01', 'UTC', { categoryId: parent.id })
      .count,
    1,
  );
  const r = report(w, '2025-01-01', '2025-01-01', 'UTC');
  assert.equal(
    categoryBreakdown(r).reduce((sum, c) => sum + c.totalMs, 0),
    r.totalMs,
  );
});
void test('gaps use the union of overlapping records and exclude future time', () => {
  const w = createWorkspace();
  add(w, '2025-01-01T09:00Z', '2025-01-01T10:00Z');
  add(w, '2025-01-01T09:30Z', '2025-01-01T11:00Z');
  const start = ms('2025-01-01T08:00Z'),
    end = ms('2025-01-01T14:00Z'),
    now = ms('2025-01-01T12:00Z');
  assert.deepEqual(unrecordedIntervals(w.entries, start, end, now), [
    { start, end: ms('2025-01-01T09:00Z') },
    { start: ms('2025-01-01T11:00Z'), end: now },
  ]);
  assert.deepEqual(
    overlapDetails(
      w.entries,
      ms('2025-01-01T09:00Z'),
      ms('2025-01-01T11:00Z'),
      now,
    ),
    { count: 2, totalMs: 7200000 },
  );
  assert.deepEqual(unrecordedIntervals(w.entries, end, end + 1000, now), []);
});
void test('running cross-midnight timers occupy time and deleted records leave a gap', () => {
  const w = createWorkspace();
  const running = add(w, '2025-01-01T23:00Z', null),
    deleted = add(w, '2025-01-02T00:00Z', '2025-01-02T01:00Z');
  deleted.deletedAt = '2025-01-03T00:00Z';
  const start = ms('2025-01-02T00:00Z'),
    now = ms('2025-01-02T02:00Z');
  assert.deepEqual(
    unrecordedIntervals(w.entries, start, now + 3600000, now),
    [],
  );
  assert.deepEqual(
    recordedIntervals(w.entries, start, now, now, running.id),
    [],
  );
  assert.equal(
    overlapDetails(w.entries, start, now, now, running.id).totalMs,
    0,
  );
});
void test('minute-based suggestions round inward and touching boundaries do not overlap', () => {
  assert.deepEqual(
    wholeMinuteInterval({
      start: ms('2025-01-01T09:00:30Z'),
      end: ms('2025-01-01T10:00:30Z'),
    }),
    { start: ms('2025-01-01T09:01Z'), end: ms('2025-01-01T10:00Z') },
  );
  assert.equal(
    wholeMinuteInterval({
      start: ms('2025-01-01T09:00:30Z'),
      end: ms('2025-01-01T09:01:10Z'),
    }),
    null,
  );
  const w = createWorkspace();
  add(w, '2025-01-01T09:00Z', '2025-01-01T10:00Z');
  assert.equal(
    overlapDetails(
      w.entries,
      ms('2025-01-01T10:00Z'),
      ms('2025-01-01T11:00Z'),
      ms('2025-01-02T00:00Z'),
    ).count,
    0,
  );
});
void test('unrecorded day ranges respect daylight saving transitions', () => {
  for (const [day, hours] of [
    ['2025-03-09', 23],
    ['2025-11-02', 25],
  ]) {
    const { start, end } = rangeBounds(day, day, 'America/New_York');
    const gaps = unrecordedIntervals([], start, end, end);
    assert.equal(gaps[0].end - gaps[0].start, hours * 3600000);
  }
});

void test('second precision keeps the exact split instant across the repeated hour', () => {
  const zone = 'America/New_York';
  for (const at of ['2025-11-02T05:30:27.123Z', '2025-11-02T06:30:27.123Z']) {
    assert.equal(localInput(at, zone, true), '2025-11-02T01:30:27');
    assert.equal(resolveEntryInput(localInput(at, zone, true), zone, at), at);
  }
  assert.equal(
    resolveEntryInput('2025-11-02T02:30:45', zone),
    '2025-11-02T07:30:45.000Z',
  );
});
