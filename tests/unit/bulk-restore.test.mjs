import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, clone } from '../../lib/core.ts';
import { readState, transact } from '../../lib/browser-store.ts';
import { applyRestore } from '../../lib/restore-workspace.ts';
import { previewArchive } from '../../lib/bulk-restore.ts';
import {
  archiveBlob,
  writeArchive,
  readArchive,
} from '../../lib/archive-backup.ts';
import { webBulk } from '../../lib/platform/web-bulk.ts';
import { initialState } from '../../lib/local-state.ts';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
function fixture(count) {
  const s = initialState();
  const e = addEntry(
    s.workspace,
    {
      description: 'sample',
      timeZone: 'UTC',
      startedAt: '2020-01-01T00:00Z',
      endedAt: '2020-01-01T00:50Z',
    },
    'fixture',
  );
  s.workspace.entries = Array.from({ length: count }, (_, i) => {
    const t = Date.UTC(2020, 0, 1) + i * 86400000;
    return {
      ...e,
      id: 'sample-row-' + (count - i),
      description: 'item ' + i,
      startedAt: new Date(t).toISOString(),
      endedAt: i === count - 1 ? null : new Date(t + 3600000).toISOString(),
      deletedAt: i === 1 ? '2020-03-01T00:00:00Z' : null,
    };
  });
  return s;
}
void test('ZIP review pages and safety export keep complete bodies out of both catalogs and publish atomically', async () => {
  await readState();
  const state = fixture(137);
  await transact((s) => {
    s.workspace = { ...clone(state.workspace), entries: [] };
    s.revision++;
  });
  const file = await archiveBlob(state);
  const review = await previewArchive(file);
  assert.equal(review.paged.count, 137);
  assert.equal(review.parsed.workspace.entries.length, 0);
  assert.equal(review.counts.added, 137);
  assert.equal(review.changes.length, 50);
  assert.equal((await review.paged.page(100, 'added')).length, 37);
  assert.equal((await readState()).workspace.entries.length, 0);
  await assert.rejects(
    applyRestore(review, async () => {
      throw Error('destination unavailable');
    }),
    /destination/,
  );
  assert.equal((await readState()).workspace.entries.length, 0);
  const view = await applyRestore(review);
  assert.equal(view.workspace.entryWindow.total, 137);
  assert.deepEqual(
    (await readState()).workspace.entries,
    state.workspace.entries,
  );
  const next = clone(state);
  next.workspace.entries[0].description = 'changed';
  next.workspace.entries.reverse();
  const r = await previewArchive(await archiveBlob(next));
  assert.equal(r.original.workspace.entries.length, 0);
  assert.equal(r.changes.length, 1);
  assert.equal(r.changes[0].local.description, 'item 0');
  let saved;
  await applyRestore(r, async (s, streams) => {
    const chunks = [];
    await writeArchive(
      s,
      new WritableStream({
        write(b) {
          chunks.push(b);
        },
      }),
      undefined,
      streams,
    );
    saved = await readArchive(new Blob(chunks));
  });
  assert.deepEqual(saved.workspace.entries, state.workspace.entries);
  assert.deepEqual(
    (await readState()).workspace.entries,
    next.workspace.entries,
  );
  const stale = await previewArchive(file);
  await transact((s) => {
    s.revision++;
    s.workspace.entries[0].description = 'intervening edit';
  });
  await assert.rejects(
    applyRestore(stale),
    (e) => e.code === 'backup.staleReview',
  );
  assert.equal(
    (await readState()).workspace.entries[0].description,
    'intervening edit',
  );
  const refreshed = await stale.paged.refresh();
  assert.equal(refreshed.changes.length, 2);
  await refreshed.paged.dispose();
});
void test('paged restore keeps distinct base, pending edits, active entries and deletions', async () => {
  const s = fixture(101);
  s.linkedRemoteKey = 'github:fixture/test:main';
  s.linkedWorkspaceId = s.workspace.manifest.workspaceId;
  s.baselineHead = 'original';
  s.baseline = clone(s.workspace);
  s.workspace.entries[8].description = 'late edit';
  await applyRestore(await previewArchive(await archiveBlob(s)));
  const stored = await readState();
  assert.equal(stored.recoveryPending, true);
  assert.equal(stored.remote, null);
  assert.equal(stored.workspace.entries[8].description, 'late edit');
  const byId = (w) => [...w.entries].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId(stored.baseline), byId(s.baseline));
  const session = await webBulk();
  try {
    const local = await session.current();
    assert.equal(local.base.count, 101);
    assert.equal(local.entries.count, 101);
  } finally {
    await session.dispose();
  }
});

void test('a failed write after clearing live rows aborts the whole replacement and permits a retry', async (t) => {
  const original = await readState();
  const incoming = fixture(370);
  const preview = await previewArchive(await archiveBlob(incoming));
  const add = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'add',
  ).value;
  let writes = 0;
  const failure = t.mock.method(
    IDBObjectStore.prototype,
    'add',
    function (...args) {
      if (this.name === 'entries' && ++writes === 131)
        throw new DOMException('no space', 'QuotaExceededError');
      return add.apply(this, args);
    },
  );
  await assert.rejects(
    applyRestore(preview),
    (e) => e.code === 'storage.write',
  );
  failure.mock.restore();
  assert.equal(writes, 131);
  assert.deepEqual((await readState()).workspace, original.workspace);
  await applyRestore(preview);
  assert.deepEqual((await readState()).workspace, incoming.workspace);
});

void test('aborted parsing drops staged records and never changes the active revision', async () => {
  const original = await readState();
  const file = await archiveBlob(fixture(450));
  const controller = new AbortController();
  const input = {
    size: file.size,
    read: async (offset, n) => {
      const body = await file.slice(offset, offset + n).arrayBuffer();
      controller.abort();
      return new Uint8Array(body);
    },
  };
  await assert.rejects(previewArchive(input, controller.signal));
  assert.ok(controller.signal.aborted);
  assert.deepEqual((await readState()).workspace, original.workspace);
  const { database } = await import('../../lib/platform/web-store.ts');
  const { request } = await import('../../lib/platform/web-entries.ts');
  const db = await database();
  const count = await request(
    db
      .transaction('state')
      .objectStore('state')
      .count(IDBKeyRange.bound(['transfer-v1'], ['transfer-v1', []])),
  );
  assert.equal(count, 0);
});

void test('a large sparse base uses bounded preimage pages and rejects any damaged temporary page', async (t) => {
  const next = fixture(1100);
  next.baseline = clone(next.workspace);
  next.baselineHead = 'reviewed';
  next.linkedRemoteKey = 'github:example/example:main';
  next.linkedWorkspaceId = next.workspace.manifest.workspaceId;
  for (const e of next.workspace.entries) e.description += ' local';
  await applyRestore(await previewArchive(await archiveBlob(next)));
  const all = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'getAll',
  ).value;
  const guard = t.mock.method(
    IDBObjectStore.prototype,
    'getAll',
    function (...args) {
      if (this.name === 'state' || this.name === 'entries')
        assert.ok(args[1] > 0);
      return all.apply(this, args);
    },
  );
  const session = await webBulk();
  try {
    const source = await session.current();
    assert.equal(source.base.count, 1100);
    const id = next.workspace.entries[1099].id;
    assert.equal(
      (await source.base.select([id])).get(id).description,
      'item 1099',
    );
    const get = source.entries.io.get.bind(source.entries.io);
    source.entries.io.get = async (i) => (i === 1 ? '[]' : get(i));
    await assert.rejects(
      source.entries.validate(source.state.workspace),
      (e) => e.code === 'storage.journal',
    );
  } finally {
    guard.mock.restore();
    await session.dispose();
  }
  assert.deepEqual((await readState()).workspace, next.workspace);
});

void test('CLI confirmation preserves the ordered detail digest without paging through entry bodies', async () => {
  const { computeRestoreSummaryCode } =
    await import('../../legacy/cli/shared/backup-ops.ts');
  const incoming = fixture(1042);
  const current = clone(incoming.workspace);
  current.entries = current.entries.slice(0, 4);
  current.entries[0].description = 'different';
  current.entries[1].deletedAt = null;
  current.entries[2].deletedAt = '2020-03-01T00:00:00Z';
  current.entries[3].id = 'local-only';
  current.categories[0].name = '测试';
  await applyRestore(
    await previewArchive(await archiveBlob({ ...incoming, workspace: current })),
  );
  const preview = await previewArchive(await archiveBlob(incoming));
  try {
    const { paged } = preview;
    const changes = [];
    for (;;) {
      const rows = await paged.page(changes.length);
      changes.push(...rows);
      if (rows.length < 50) break;
    }
    assert.equal(changes.at(-1).collection, 'categories');
    assert.equal(changes.length, 1044);
    assert.equal(preview.counts.removed, 2);
    assert.equal(preview.counts.changed, 2);
    const item = {
      source: 'fixture.zip',
      sourceSha256: 'a'.repeat(64),
      preview,
    };
    const expected = await computeRestoreSummaryCode({
      ...item,
      preview: { ...preview, changes, paged: undefined },
    });
    // Do not let a confirmation re-read all staged bodies, even once.
    paged.page = async () => assert.fail('unexpected detail read');
    assert.equal(await computeRestoreSummaryCode(item), expected);
    assert.equal(await computeRestoreSummaryCode(item), expected);
    const refreshed = await paged.refresh();
    assert.equal(
      await computeRestoreSummaryCode({ ...item, preview: refreshed }),
      expected,
    );
  } finally {
    await preview.paged.dispose();
  }
});
