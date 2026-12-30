import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  createWorkspace,
  clone,
  uid,
  updateEntry,
  toFiles,
} from '../../lib/core.ts';
import {
  adjacentEntries,
  editWithNeighbors,
} from '../../lib/adjacent-entries.ts';

function fixture() {
  const w = createWorkspace();
  const add = (startedAt, endedAt) =>
    addEntry(
      w,
      { startedAt, endedAt, timeZone: 'UTC', source: 'manual' },
      uid(),
    );
  const first = add('2025-01-31T23:30:00Z', '2025-02-01T00:00:14Z');
  const second = add('2025-02-01T00:00:14Z', '2025-02-01T01:00:00Z');
  return { w, add, first, second };
}
void test('link by instant across UTC months, preserve seconds and stable IDs', () => {
  const { w, first, second } = fixture();
  const at = '2025-01-31T23:59:51.000Z';
  const rows = editWithNeighbors(
    w,
    first,
    { endedAt: at, endTimeZone: 'Asia/Shanghai' },
    adjacentEntries(w.entries, first),
    [],
  );
  assert.deepEqual(
    rows.map((x) => x.id),
    [first.id, second.id],
  );
  assert.equal(rows[1].startedAt, at);
  assert.equal(rows[1].startTimeZone, 'Asia/Shanghai');
  assert.equal(rows[1].endedAt, second.endedAt);
  const files = toFiles(w);
  assert.deepEqual(
    JSON.parse(files['entries/2025/01/31.json']).map((e) => e.id),
    [first.id, second.id].sort(),
  );
  assert.equal(files['entries/2025/02/01.json'], undefined);
  assert.equal(adjacentEntries(w.entries, rows[1]).previous.id, first.id);
});
void test('ambiguous boundaries and rounded minutes do not enable linkage', () => {
  const { w, add, first, second } = fixture();
  const third = add(second.startedAt, '2025-02-01T00:11:00Z');
  assert.equal(adjacentEntries(w.entries, first).next, undefined);
  assert.equal(adjacentEntries(w.entries, second).previous, undefined);
  updateEntry(w, third.id, { deletedAt: new Date().toISOString() });
  assert.equal(adjacentEntries(w.entries, first).next.id, second.id);
  updateEntry(w, second.id, { startedAt: '2025-02-01T00:00:15Z' });
  assert.equal(adjacentEntries(w.entries, first).next, undefined);
});
for (const reason of [
  'source changed',
  'neighbor changed',
  'another neighbor',
  'invalid duration',
  'conflict',
]) {
  void test('link changes neither row on ' + reason, () => {
    const { w, first, second, add } = fixture();
    const links = clone(adjacentEntries(w.entries, first));
    if (reason.endsWith('changed'))
      updateEntry(w, reason.startsWith('source') ? first.id : second.id, {
        description: 'another edit',
      });
    if (reason === 'another neighbor')
      add(second.startedAt, '2025-02-01T00:05:01Z');
    const changes =
      reason === 'conflict'
        ? [{ collection: 'entries', entityId: second.id }]
        : [];
    const before = clone(w);
    assert.throws(() =>
      editWithNeighbors(
        w,
        first,
        {
          endedAt:
            reason === 'invalid duration'
              ? second.endedAt
              : '2025-02-01T00:00:38Z',
        },
        links,
        changes,
      ),
    );
    assert.deepEqual(w, before);
  });
}
