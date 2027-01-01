// Cross-check native confirmations with the application and the stable r2 wire format.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { archiveBlob, readArchive } from '../lib/archive-backup.ts';
import { computeRestoreSummaryCode } from '../cli/shared/backup-ops.ts';
import { restoreDifferences, restoreKind } from '../lib/restore-review.ts';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
const { root, call, run, portable, state, close } = await nativeWorkspace();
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
    diff.changes
      .slice(0, 50)
      .map((c) => ({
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
  console.log(
    'Native preview matches r2, pages, details, snapshot binding and malformed input checks',
  );
} finally {
  await close();
}
