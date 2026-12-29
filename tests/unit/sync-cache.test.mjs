import 'fake-indexeddb/auto';
import { IDBObjectStore } from 'fake-indexeddb';
import { DEVICE_KEYS } from '../../lib/device-settings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { getPlatform } from '../../lib/platform/index.ts';
import { budgetedBodies } from '../../lib/platform/sync-cache.ts';
import { releaseSnapshotBodies, blobOid } from '../../lib/github-snapshot.ts';
import { clone, updateEntry, uid } from '../../lib/core.ts';
import {
  backup,
  readState,
  transact,
  createLocalBackup,
  listLocalBackups,
  readLocalBackup,
} from '../../lib/browser-store.ts';
import { mixedWorkspace } from '../../scripts/fixtures/mixed-workspace.mjs';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
void test('cache budget counts both UTF-8 and UTF-16, skips an oversized body and still admits a smaller one', () => {
  const id = 'a'.repeat(40);
  const pairs = [
    [id, '旧'.repeat(80)],
    ['b'.repeat(40), 'small'],
    ['c'.repeat(40), 'z'.repeat(150)],
  ];
  assert.deepEqual(budgetedBodies(pairs, 279), [pairs[1]]);
  assert.deepEqual(budgetedBodies(pairs, 280), [pairs[0]]);
  assert.deepEqual(budgetedBodies(pairs, 330), pairs.slice(0, 2));
  assert.deepEqual(budgetedBodies(pairs, 0), []);
});

void test('manual cache cleanup preserves offline history, pending edits, tombstones, conflicts, uncertain upload, checkpoints, inventory and backups', async () => {
  const w = mixedWorkspace(200);
  const cache = getPlatform().syncCache;
  const scope = 'github:example/synthetic:main';
  const text = 'cached file';
  const row = [await blobOid(text), text];
  await cache.write({ key: scope, blobs: [row] });
  await cache.stage(scope, [row]);
  await cache.saveVersions({ body: 'inventory', checksum: 'inventory-check' });
  const original = w.entries[1];
  await transact((s) => {
    s.workspace = clone(w);
    s.baseline = clone(w);
    s.baselineHead = 'verified';
    updateEntry(s.workspace, w.entries[0].id, { description: 'offline edit' });
    updateEntry(s.workspace, w.entries[2].id, {
      deletedAt: '2026-10-06T00:00:00Z',
    });
    s.conflicts = [
      {
        id: uid(),
        collection: 'entries',
        entityId: original.id,
        base: original,
        local: original,
        remote: { ...original, description: 'other edit' },
      },
    ];
    s.flight = {
      batchId: uid(),
      expectedHead: 'verified',
      captured: clone(s.workspace),
      sent: clone(s.workspace),
    };
  });
  await createLocalBackup();
  const state = backup(await readState()),
    snapshots = await listLocalBackups();
  const raw = await readLocalBackup(snapshots[0].id);
  assert.ok((await cache.bodyBytes()) > 0);
  await releaseSnapshotBodies();
  assert.equal(await cache.bodyBytes(), 0);
  assert.deepEqual(await cache.download(scope), [row]);
  assert.equal((await cache.versions()).body, 'inventory');
  const restarted =
    await import('../../lib/platform/web-store.ts?restart=offline-clear');
  assert.deepEqual(
    backup(await restarted.readState()).workspace,
    state.workspace,
  );
  assert.deepEqual(
    backup(await restarted.readState()).recovery,
    state.recovery,
  );
  assert.deepEqual(await listLocalBackups(), snapshots);
  assert.equal(await readLocalBackup(snapshots[0].id), raw);
});

void test('settings reads only the cached byte count and uses the eviction budget for ASCII and multilingual bodies', async (t) => {
  const cache = getPlatform().syncCache;
  const text = '旧'.repeat(80);
  const more = 'test';
  const rows = [
    [await blobOid(text), text],
    [await blobOid(more), more],
  ];
  await cache.write({ key: 'synthetic', blobs: rows });
  const gets = [];
  const get = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'get',
  ).value;
  t.mock.method(IDBObjectStore.prototype, 'get', function (key) {
    gets.push(key);
    return get.call(this, key);
  });
  assert.equal(await cache.bodyBytes(), 280 + 48);
  assert.equal(await cache.bodyBytes(), 280 + 48);
  assert.equal(gets.filter((key) => key === 'snapshot').length, 0);
  await cache.clearBodies();
  assert.equal(await cache.bodyBytes(), 0);
  assert.equal(await cache.read(), null);
});

void test('legacy snapshot acquires a size once and subsequent writes replace it', async (t) => {
  const cache = getPlatform().syncCache;
  const text = '旧'.repeat(100);
  const old = { key: 'legacy', blobs: [[await blobOid(text), text]] };
  await cache.clearBodies();
  const db = await new Promise((ok, fail) => {
    const request = indexedDB.open(DEVICE_KEYS.syncCacheDatabase, 1);
    request.onsuccess = () => ok(request.result);
    request.onerror = () => fail(request.error);
  });
  try {
    await new Promise((ok, fail) => {
      const tx = db.transaction('cache', 'readwrite');
      tx.objectStore('cache').put(old, 'snapshot');
      tx.oncomplete = ok;
      tx.onabort = () => fail(tx.error);
    });
  } finally {
    db.close();
  }
  const get = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'get',
  ).value;
  let payloads = 0;
  t.mock.method(IDBObjectStore.prototype, 'get', function (key) {
    if (key === 'snapshot') payloads++;
    return get.call(this, key);
  });
  assert.equal(await cache.bodyBytes(), 340);
  assert.equal(await cache.bodyBytes(), 340);
  assert.equal(payloads, 1);
  assert.deepEqual(await cache.read(), old);
  await cache.write({ key: 'next', blobs: [[await blobOid('a'), 'a']] });
  assert.equal(await cache.bodyBytes(), 42);
  await cache.clearBodies();
});

void test('an aborted cache write never mixes an old payload with a new size', async (t) => {
  const cache = getPlatform().syncCache;
  const row = [await blobOid('first'), 'first'];
  await cache.write({ key: 'first', blobs: [row] });
  const put = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'put',
  ).value;
  let aborted = false;
  t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    const request = put.apply(this, args);
    if (args[1] === 'snapshot') {
      this.transaction.abort();
      aborted = true;
    }
    return request;
  });
  await cache.write({
    key: 'other',
    blobs: [[await blobOid('other-body'), 'other-body']],
  });
  assert(aborted);
  assert.equal(await cache.bodyBytes(), 50);
  assert.deepEqual(await cache.read(), { key: 'first', blobs: [row] });
  await cache.clearBodies();
});
