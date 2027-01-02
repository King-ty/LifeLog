import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntryProgram,
  updateEntryProgram,
  createWorkspace,
  clone,
} from '../../lib/core.ts';
import { run } from '../../lib/operation.ts';

const day = {
  startedAt: '2025-06-30T23:45:00Z',
  endedAt: '2025-07-01T01:00:00Z',
  timeZone: 'UTC',
};
void test('rejected creation cannot leak tags, opaque annotation data or a partial entry', async () => {
  const w = createWorkspace();
  const before = clone(w);
  const fields = {
    ...day,
    description: 'private'.repeat(200000),
    extensions: { foreign: 'opaque'.repeat(200000) },
    tags: ['one', 'two'],
  };
  const program = addEntryProgram(w, fields, 'synthetic');
  const frame = program.next().value;
  assert.equal(frame.op, 'entryWrite');
  assert.doesNotMatch(JSON.stringify(frame), /private|opaque|"one"|"two"/);
  assert.throws(() => program.next({ row: { id: 'wrong' } }), {
    code: 'core.command',
  });
  assert.deepEqual(w, before);
  await assert.rejects(
    run(addEntryProgram(w, { ...fields, endedAt: day.startedAt }, 'synthetic')),
    /结束时间必须晚于开始时间/,
  );
  assert.deepEqual(w, before);
  const row = await run(addEntryProgram(w, fields, 'synthetic'));
  assert.equal(w.tags.length, 2);
  assert.equal(row.description, fields.description);
  const next = await run(
    updateEntryProgram(w, row.id, {
      id: 'bad',
      createdAt: 'bad',
      startedAt: '2025-07-01T00:01:00Z',
    }),
  );
  assert.equal(next.id, row.id);
  assert.equal(next.createdAt, row.createdAt);
  assert.equal(next.extensions.foreign, fields.extensions.foreign);
  assert.deepEqual(next.tagIds, row.tagIds);
});
