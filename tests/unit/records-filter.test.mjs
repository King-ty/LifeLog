import test from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, createWorkspace, uid, updateEntry } from '../../lib/core.ts';
import { filterRecords, recordRangeBounds } from '../../lib/records-filter.ts';

const device = 'device-records-1';
const base = {
  mode: 'active',
  search: '',
  category: 'all',
  tag: 'all',
  bounds: null,
};

function sampleWorkspace() {
  const w = createWorkspace();
  const work = w.categories[0];
  const child = {
    ...work,
    id: uid(),
    name: '工作/会议',
    parentId: work.id,
  };
  w.categories.push(child);
  const add = (description, startedAt, endedAt, extra = {}) =>
    addEntry(
      w,
      {
        description,
        startedAt,
        endedAt,
        timeZone: 'UTC',
        source: 'manual',
        ...extra,
      },
      device,
    );
  const meeting = add(
    'Weekly Sync',
    '2026-09-01T02:00:00.000Z',
    '2026-09-01T03:00:00.000Z',
    { categoryId: child.id, tags: ['紧急'] },
  );
  const urgent = meeting.tagIds[0];
  const reading = add(
    '看书',
    '2026-09-02T12:00:00.000Z',
    '2026-09-02T13:00:00.000Z',
  );
  const blank = add(
    '   ',
    '2026-09-03T12:00:00.000Z',
    '2026-09-03T13:00:00.000Z',
  );
  const running = add('进行中', '2026-09-01T05:00:00.000Z', null);
  const trashed = add(
    '已删除',
    '2026-09-01T06:00:00.000Z',
    '2026-09-01T07:00:00.000Z',
  );
  updateEntry(w, trashed.id, { deletedAt: '2026-09-01T08:00:00.000Z' });
  return { w, work, child, urgent, meeting, reading, blank, running, trashed };
}

void test('records default to active entries sorted newest first', () => {
  const { w, blank, reading, meeting, running } = sampleWorkspace();
  const list = filterRecords(w, base);
  assert.deepEqual(
    list.map((e) => e.id),
    [blank.id, reading.id, running.id, meeting.id],
  );
});

void test('trash and incomplete modes select their own subsets', () => {
  const { w, trashed, blank } = sampleWorkspace();
  assert.deepEqual(
    filterRecords(w, { ...base, mode: 'trash' }).map((e) => e.id),
    [trashed.id],
  );
  assert.deepEqual(
    filterRecords(w, { ...base, mode: 'incomplete' }).map((e) => e.id),
    [blank.id],
  );
});

void test('search is case-insensitive and combines with category and tag', () => {
  const { w, work, child, urgent, meeting } = sampleWorkspace();
  assert.deepEqual(
    filterRecords(w, { ...base, search: 'weekly' }).map((e) => e.id),
    [meeting.id],
  );
  assert.deepEqual(
    filterRecords(w, { ...base, category: work.id }).map((e) => e.id),
    [meeting.id],
  );
  assert.deepEqual(
    filterRecords(w, { ...base, category: child.id }).map((e) => e.id),
    [meeting.id],
  );
  assert.deepEqual(
    filterRecords(w, { ...base, tag: urgent }).map((e) => e.id),
    [meeting.id],
  );
  const uncategorized = filterRecords(w, { ...base, category: 'none' });
  assert.ok(uncategorized.every((e) => e.categoryId === null));
});

void test('a date range keeps overlapping finished entries and drops running or conflicted ones', () => {
  const { w, meeting, running } = sampleWorkspace();
  const bounds = recordRangeBounds(
    { from: '2026-09-01', to: '2026-09-01' },
    'UTC',
  );
  assert.equal(recordRangeBounds(null, 'UTC'), null);
  assert.deepEqual(
    filterRecords(w, { ...base, bounds }).map((e) => e.id),
    [meeting.id],
  );
  assert.ok(
    !filterRecords(w, { ...base, bounds }).some((e) => e.id === running.id),
  );

  const conflicts = [{ collection: 'entries', entityId: meeting.id }];
  assert.deepEqual(filterRecords(w, { ...base, bounds }, conflicts), []);
  assert.ok(
    filterRecords(w, { ...base }, conflicts).some((e) => e.id === meeting.id),
  );
});

void test('archive sorting parses each start at most once and keeps ties in source order', (t) => {
  const { w, meeting } = sampleWorkspace();
  const starts = [
    '2026-09-01T11:00:00+09:00',
    '2026-09-01T03:00:00Z',
    '2026-09-01T00:05:00Z',
    '2026-09-01T02:00:00Z',
    '2026-09-01T02:00:01Z',
    '2026-09-01T01:00:00Z',
  ];
  w.entries = starts.map((startedAt, i) => ({
    ...meeting,
    id: 'archive-' + i,
    startedAt,
    endedAt: '2026-09-01T04:00:00Z',
  }));
  const original = w.entries.slice();
  const parse = t.mock.method(Date, 'parse');
  const rows = filterRecords(w, base);
  assert.deepEqual(
    rows,
    [1, 4, 0, 3, 5, 2].map((i) => original[i]),
  );
  assert.deepEqual(w.entries, original);
  assert.ok(parse.mock.callCount() <= starts.length);
});

void test('bounded records ignore unrelated conflicts and preserve exclusive endpoints', () => {
  const { w, meeting } = sampleWorkspace();
  const start = Date.parse(meeting.startedAt);
  const end = Date.parse(meeting.endedAt);
  const adjacent = [
    {
      ...meeting,
      id: 'before',
      startedAt: '2026-09-01T01:00:00Z',
      endedAt: meeting.startedAt,
    },
    {
      ...meeting,
      id: 'after',
      startedAt: meeting.endedAt,
      endedAt: '2026-09-01T04:00:00Z',
    },
  ];
  w.entries = [...adjacent, meeting];
  assert.deepEqual(
    filterRecords(w, { ...base, bounds: { start, end } }, [
      { collection: 'tasks', entityId: meeting.id },
      { collection: 'entries', entityId: 'other' },
    ]),
    [meeting],
  );
});
