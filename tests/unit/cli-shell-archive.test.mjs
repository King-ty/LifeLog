import test from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, createWorkspace, uid } from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import { readArchive, writeArchive } from '../../lib/archive-backup.ts';

async function exportBlob(state, exportedAt) {
  const chunks = [];
  await writeArchive(
    state,
    new WritableStream({
      write(c) {
        chunks.push(new Uint8Array(c.slice()));
      },
    }),
    undefined,
    undefined,
    exportedAt,
  );
  return new Blob(chunks);
}

void test('writeArchive keeps an explicit exportedAt (deterministic snapshot preview) and onCatalog runs before streamed rows', async () => {
  const w = createWorkspace();
  addEntry(
    w,
    {
      startedAt: '2025-02-02T08:00:00Z',
      endedAt: '2025-02-02T08:30:00Z',
      timeZone: 'UTC',
      description: 'row',
    },
    uid(),
  );
  const state = { ...initialState(), workspace: w };
  const at = '2026-01-02T03:04:05.000Z';
  const blob = await exportBlob(state, at);
  const order = [];
  let seen = null;
  await readArchive(
    blob,
    undefined,
    undefined,
    async () => {
      order.push('part');
    },
    (header) => {
      order.push('catalog');
      seen = header;
    },
  );
  assert.deepEqual(order[0], 'catalog');
  assert.ok(!order.includes('after'));
  assert.equal(seen.exportedAt, at);
  // Full read (no sink) validates exportedAt & workspace roundtrip as well.
  const parsed = await readArchive(blob);
  assert.equal(parsed.workspace.entries.length, 1);
  // onCatalog failures abort before streaming parts (and thus before writes).
  await assert.rejects(
    readArchive(
      blob,
      undefined,
      undefined,
      async () => {
        order.push('after');
      },
      () => {
        throw new Error('identity mismatch');
      },
    ),
    (e) => e.message === 'identity mismatch',
  );
});
