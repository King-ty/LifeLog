// Cross-check native confirmations with the application and the stable r2 wire format.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { archiveBlob, readArchive } from '../lib/archive-backup.ts';
import { computeRestoreSummaryCode } from '../legacy/cli/shared/backup-ops.ts';
import {
  restoreDifferences,
  restoreKind,
} from '../legacy/lib/restore-review.ts';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
const { root, path, call, run, portable, state, close } =
  await nativeWorkspace();
const zip = join(root, '例.zip');
const sha = (b) => createHash('sha256').update(b).digest('hex');
async function preview(args, ok = true) {
  const before = await state();
  const resp = run(...args);
  assert.equal(resp.status, ok ? 0 : 2, resp.stderr);
  assert.match(resp.stderr, /\[lifelog-cli\] native/);
  assert.doesNotMatch(
    resp.stderr,
    /credential_read|workspace_(?:record|read|commit)\b/,
  );
  assert.equal(await state(), before);
  return ok && JSON.parse(resp.stdout);
}
try {
  call('init');
  const baseline = await portable();
  const e = call(
    'add',
    '--from',
    '2024-05-12T09:00',
    '--to',
    '2024-05-12T09:10',
    '--text',
    'draft',
  );
  const original = await portable();
  const rows = Array.from({ length: 1040 }, (_, i) => ({
    ...e,
    id: 'archive-' + i,
    description: '读书 ' + i,
  }));
  const incoming = {
    ...original,
    entries: [{ ...e, description: 'saved' }, ...rows],
  };
  const bytes = Buffer.from(
    await (
      await archiveBlob({ workspace: incoming, conflicts: [], joinBackups: [] })
    ).arrayBuffer(),
  );
  await writeFile(zip, bytes);
  const parsed = await readArchive(new Blob([bytes]));
  const diff = restoreDifferences(original, parsed.workspace);
  const source = JSON.parse(await state());
  const review = await computeRestoreSummaryCode({
    source: zip,
    sourceSha256: sha(bytes),
    preview: {
      ...diff,
      fromFile: true,
      original: { ...source, workspace: original },
      parsed,
    },
  });
  const args = ['import', zip, '--replace', '--preview'];
  const normal = await preview(args);
  assert.equal(normal.version, review);
  assert.deepEqual(normal.counts, diff.counts);
  assert.deepEqual(
    normal.changes,
    diff.changes.slice(0, 50).map((c) => ({
      id: c.entityId,
      collection: c.collection,
      action: restoreKind(c),
    })),
  );
  assert.equal(normal.page.returned, 50);
  assert.equal(normal.pagedEntries, 1041);
  const details = await preview([...args, '--details']);
  assert.equal(details.version, normal.version);
  assert.equal(details.changes.length, 50);
  assert.deepEqual(details.changes[0].fields, ['description']);
  assert.equal(details.changes[0].current.description, 'draft');
  assert.equal(details.changes[0].backup.description, 'saved');
  const cleared = join(root, 'empty.zip');
  const empty = Buffer.from(
    await (
      await archiveBlob({ workspace: baseline, conflicts: [], joinBackups: [] })
    ).arrayBuffer(),
  );
  await writeFile(cleared, empty);
  const removed = await preview(['import', cleared, '--replace', '--preview']);
  assert.equal(removed.counts.removed, 1);
  const info = JSON.parse(run('backup', 'create').stdout);
  const snapshot = ['backup', 'restore', info.id, '--preview'];
  const snap = await preview(snapshot);
  assert.equal((await preview(snapshot)).version, snap.version);
  assert.equal(snap.total, 0);
  const before = await state();
  for (const bad of [
    bytes.subarray(0, bytes.length - 5),
    Buffer.from('not a backup'),
    (() => {
      const b = Buffer.from(bytes);
      b[80] ^= 1;
      return b;
    })(),
  ]) {
    await writeFile(zip, bad);
    await preview(args, false);
  }
  await writeFile(zip, bytes);
  assert.equal(await state(), before);
  assert.equal((await preview(args)).version, review);
  call('edit', e.id, '--text', 'changed after review');
  assert.notEqual((await preview(args)).version, review);
  assert.equal(
    (await portable()).entries[0].description,
    'changed after review',
  );
  assert.deepEqual(await readFile(zip), bytes);
  const current = await portable();
  const originalState = JSON.parse(await state());
  const replacement = ['import', zip, '--replace', '--expect-review'];
  const reject = async (version, code, ...extra) => {
    const prior = await state();
    const result = run(...replacement, version, ...extra);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /\[lifelog-cli\] native/);
    assert.ok(result.stderr.includes(code), result.stderr);
    assert.equal(await state(), prior);
    assert.deepEqual(await portable(), current);
  };
  await reject(review, 'backup.staleReview');
  const valid = (await preview(args)).version;
  await reject(valid, 'backup.destination', '--backup', zip);
  await reject(valid, 'backup.reviewRequired', '--preview');
  await writeFile(zip, empty);
  await reject(valid, 'backup.staleReview');
  await writeFile(zip, bytes);
  const safe = join(root, 'protected.zip');
  function restore(...argv) {
    const response = run(...argv);
    assert.equal(response.status, 0, response.stderr);
    assert.match(response.stderr, /\[lifelog-cli\] native/);
    assert.doesNotMatch(
      response.stderr,
      /workspace_(read|commit|record)\b|credential_read/,
    );
    const data = JSON.parse(response.stdout);
    assert.equal(data.status, 'restored');
    return data;
  }
  const saved = restore(...replacement, valid, '--backup', safe);
  assert.equal(saved.version, valid);
  assert.equal(saved.revision, originalState.revision + 1);
  assert.deepEqual(
    (await readArchive(new Blob([await readFile(safe)]))).workspace,
    current,
  );
  const restored = await portable();
  assert.deepEqual(
    restored.entries,
    parsed.workspace.entries.toSorted((a, b) => (a.id < b.id ? -1 : 1)),
  );
  const after = JSON.parse(await state());
  assert.equal(after.deviceId, originalState.deviceId);
  assert.equal(after.remote, null);
  assert.equal(after.dirty, true);
  assert.equal(after.entryUndo, null);
  assert.equal(after.localRevision, originalState.localRevision + 1);
  assert.equal(
    after.connectionRevision,
    (originalState.connectionRevision || 0) + 1,
  );
  const index = JSON.parse(
    await readFile(join(path, '.timeflow-local', 'entry-catalog.json'), 'utf8'),
  );
  assert.equal(JSON.parse(index.body).count, 1041);
  const snapNow = await preview(snapshot);
  restore('backup', 'restore', info.id, '--expect-review', snapNow.version);
  assert.deepEqual(await portable(), original);
  const clearNow = await preview(['import', cleared, '--replace', '--preview']);
  restore('import', cleared, '--replace', '--expect-review', clearNow.version);
  assert.deepEqual(await portable(), baseline);
  console.log(
    'Native review and replacement verified revisions, protected output, snapshots, stale inputs and monthly counts',
  );
} finally {
  await close();
}
