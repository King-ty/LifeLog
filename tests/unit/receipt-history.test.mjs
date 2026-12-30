import test from 'node:test';
import assert from 'node:assert/strict';
import { findReceipt } from '../../lib/receipt-history.ts';

function chain(batchId, distance) {
  const ids = [];
  const search = {
    head: 'c' + distance,
    connectionKey: 'example/records:main',
    connectionRevision: 1,
    workspaceId: 'synthetic',
    flight: { batchId, expectedHead: 'c0' },
    async read(id) {
      ids.push(id);
      const n = Number(id.slice(1));
      return {
        message:
          n === 1
            ? 'saved\r\nTimeFlow-Batch: ' + batchId + '\r\n'
            : 'TimeFlow-Batch: ' + batchId + '-other',
        parents: [{ sha: 'c' + (n - 1) }],
      };
    },
  };
  return { search, ids };
}
const more = (error) =>
  error.code === 'sync.publishUncertain' && error.kind === 'retry';

void test('receipt checks follow new first parents and retain progress across a failed read', async () => {
  const { search, ids } = chain('resume', 201);
  await assert.rejects(findReceipt(search), more);
  assert.equal(ids.length, 100);
  assert.equal(ids.at(-1), 'c102');
  await assert.rejects(
    findReceipt({
      ...search,
      async read(id) {
        assert.equal(id, 'c101');
        throw new Error('offline');
      },
    }),
    /offline/,
  );
  search.head = 'c203';
  await assert.rejects(findReceipt(search), more);
  assert.deepEqual(ids.slice(100, 103), ['c203', 'c202', 'c101']);
  assert.equal(ids.length, 200);
  search.head = 'c204';
  assert.equal(await findReceipt(search), 'c1');
  assert.deepEqual(ids.slice(200), ['c204', 'c3', 'c2', 'c1']);
  assert.equal(new Set(ids).size, 204);
});

void test('an invalid parent stops recovery before another commit is requested', async () => {
  const { search } = chain('invalid', 2);
  let reads = 0;
  await assert.rejects(
    findReceipt({
      ...search,
      async read() {
        reads++;
        return { message: '', parents: [{ sha: 'invalid identifier' }] };
      },
    }),
    (e) => e.code === 'sync.invalidSnapshot' && e.kind === 'blocked',
  );
  assert.equal(reads, 1);
});

void test('a rewritten branch cannot borrow a receipt from disconnected history', async () => {
  const { search } = chain('rewrite', 101);
  await assert.rejects(findReceipt(search), more);
  const ids = [];
  await assert.rejects(
    findReceipt({
      ...search,
      head: 'rewritten',
      async read(id) {
        ids.push(id);
        return {
          message: 'other branch',
          parents:
            id === 'rewritten' ? [{ sha: 'root' }, { sha: search.head }] : [],
        };
      },
    }),
    /无法确认/,
  );
  assert.deepEqual(ids, ['rewritten', 'root']);
});

void test('receipt search progress belongs to one connection, workspace and flight', async () => {
  const { search, ids } = chain('scoped', 101);
  for (const change of [
    {},
    { connectionRevision: 2 },
    { connectionKey: 'example/other:main' },
    { workspaceId: 'different' },
    { flight: { ...search.flight, batchId: 'new' } },
    { flight: { ...search.flight, expectedHead: 'prior' } },
  ]) {
    Object.assign(search, change);
    ids.length = 0;
    await assert.rejects(findReceipt(search), more);
    assert.equal(ids[0], search.head);
    assert.equal(ids.length, 100);
  }
});

void test('only a proven pre-upload head permits an absent receipt, including the last parent of a step', async () => {
  const { search, ids } = chain('absent', 100);
  search.flight.batchId = 'missing';
  assert.equal(await findReceipt(search), null);
  assert.equal(ids.length, 100);
  await assert.rejects(
    findReceipt({
      ...search,
      async read(id) {
        return { message: '', parents: [{ sha: id }] };
      },
    }),
    /无法确认/,
  );
});
