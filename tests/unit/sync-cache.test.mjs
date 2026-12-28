import 'fake-indexeddb/auto';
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
