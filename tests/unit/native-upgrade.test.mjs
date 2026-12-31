import test from 'node:test';
import assert from 'node:assert/strict';
import { beforeDayFiles } from '../fixtures/pre-day.mjs';
import { createNativeStore } from '../../lib/platform/native-store.ts';
import { clone, toFiles, createWorkspace } from '../../lib/core.ts';
import { DAY_FEATURE } from '../../lib/entry-path.ts';

function setup() {
  const { workspace, snapshot } = beforeDayFiles();
  const ops = [];
  const disk = clone(snapshot);
  const client = createNativeStore(async (name, args) => {
    ops.push(name);
    if (name === 'workspace_manifest')
      return disk.files['manifest.json'] ?? null;
    if (name === 'workspace_read') return clone(disk);
    assert.equal(name, 'workspace_commit');
    assert.equal(args.upgrade, true);
    assert.equal(args.forceBackup, false);
    assert.equal(JSON.parse(args.entryIndex.catalog).count, 3);
    if (args.expected !== disk.version) return null;
    Object.assign(disk, { files: args.files, meta: args.meta, version: 'new' });
    return clone(disk);
  }, true);
  return { ops, disk, client, workspace, snapshot };
}
void test('fresh and current file stores only probe the manifest', async () => {
  const { client, ops, disk } = setup();
  disk.files = {};
  assert.equal(await client.reviewUpgrade(), null);
  disk.files = toFiles(createWorkspace());
  assert.equal(await client.reviewUpgrade(), null);
  assert.deepEqual(ops, ['workspace_manifest', 'workspace_manifest']);
});
void test('file conversion is explicit, builds the month index and retains offline edits and the merge base', async () => {
  const { client, disk, ops, workspace, snapshot } = setup();
  const preview = await client.reviewUpgrade();
  assert.equal(preview.remote, true);
  assert.deepEqual(disk, snapshot);
  assert.deepEqual(ops, ['workspace_manifest', 'workspace_read']);
  await preview.apply();
  const state = await client.read();
  assert.equal(state.autoSync, false);
  assert.equal(state.remote.repo, 'fixture');
  assert.equal(state.baselineHead, null);
  assert.ok(state.workspace.manifest.requiredFeatures.includes(DAY_FEATURE));
  const records = (rows) => new Map(rows.map((row) => [row.id, row]));
  assert.deepEqual(
    records(state.workspace.entries),
    records(workspace.entries),
  );
  assert.deepEqual(
    records(state.baseline.entries),
    records(snapshot.meta.baseline.entries),
  );
  assert.equal(disk.meta.dirty, true);
  assert.equal(state.revision, 8);
  assert.equal(state.localRevision, 4);
  assert.deepEqual(
    Object.keys(disk.files)
      .filter((f) => f.startsWith('entries/'))
      .sort(),
    ['entries/2026/04/30.json', 'entries/2026/05/01.json'],
  );
  assert.equal(await client.reviewUpgrade(), null);
  await assert.rejects(preview.apply(), { code: 'migration.changed' });
});
void test('changed files, duplicate IDs and unresolved transfers never get a blind retry', async () => {
  const { client, disk, ops } = setup();
  const pending = await client.reviewUpgrade();
  disk.version = 'racing-edit';
  const before = clone(disk);
  await assert.rejects(pending.apply(), { code: 'migration.changed' });
  assert.deepEqual(disk, before);
  assert.equal(ops.filter((x) => x === 'workspace_commit').length, 1);
  const path = Object.keys(disk.files).find((k) => k.startsWith('entries/'));
  disk.files[path.replace('/06/', '/07/')] = disk.files[path];
  await assert.rejects((await client.reviewUpgrade()).apply(), {
    code: 'migration.duplicates',
  });
  disk.meta.flight = {};
  await assert.rejects((await client.reviewUpgrade()).apply(), {
    code: 'migration.pending',
  });
  assert.equal(ops.filter((x) => x === 'workspace_commit').length, 1);
});
