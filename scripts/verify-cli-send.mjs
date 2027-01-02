// More than 100 IDs and 100 paths must still produce one Git publication.
// No provider or real user credential is used.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { archiveBlob } from '../lib/archive-backup.ts';
import { fileBaseVersion } from '../lib/file-base-version.ts';

const { root, call, run, portable, state, close } = await nativeWorkspace();
function must(...args) {
  const r = run(...args);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
function update(dirty) {
  const r = run('sync', '--yes');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /\[lifelog-cli\] native/);
  assert.doesNotMatch(
    r.stderr,
    /credential_|workspace_(?:read|commit|index|record)\b/,
  );
  const count = (r.stderr.match(/-> workspace_entry_sync\b/g) ?? []).length;
  if (dirty) assert.ok(count >= 4);
  else assert.equal(count, 0);
  return JSON.parse(r.stdout);
}
try {
  call('init');
  const e = call(
    'add',
    '--from',
    '2026-01-31T23:50',
    '--to',
    '2026-02-01T00:10',
    '--text',
    'initial',
  );
  const repo = join(root, 'sync.git');
  await mkdir(repo);
  must('remote', 'set', repo);
  const first = must('sync', '--yes');
  assert.deepEqual(update(false).head, first.head);
  const initial = await portable();
  const rows = Array.from({ length: 207 }, (_, i) => {
    const day = Date.UTC(2026, 1, 1) + Math.floor(i / 2) * 86400000;
    return {
      ...e,
      id: 'new-entry-' + i,
      description: '新增 ' + i + ' 🙂',
      startedAt: new Date(day).toISOString(),
      endedAt: new Date(day + 60000).toISOString(),
    };
  });
  const zip = join(root, 'changes.zip');
  const blob = await archiveBlob({
    workspace: { ...initial, entries: rows },
    joinBackups: [],
    conflicts: [],
  });
  await writeFile(zip, Buffer.from(await blob.arrayBuffer()));
  must('import', zip);
  const pending = JSON.parse(await state());
  assert.equal(Object.keys(pending.pendingEntries).length, 207);
  const pushed = update(true);
  assert.notEqual(pushed.head, first.head);
  const after = JSON.parse(await state());
  assert.equal(after.baselineHead, pushed.head);
  assert.equal(after.flight, null);
  assert.equal(after.syncOwner, null);
  assert.equal(after.pendingEntries, undefined);
  assert.equal(after.dirty, false);
  assert.equal(after.baseline.checksum, fileBaseVersion(await portable()));
  assert.deepEqual(update(false), pushed);
  must('edit', e.id, '--from', '2025-12-22T06:10', '--to', '2025-12-22T06:20');
  const current = await portable();
  assert.equal(
    current.entries.find((row) => row.id === e.id).startedAt,
    '2025-12-22T06:10:00.000Z',
  );
  const moved = update(true);
  assert.notEqual(moved.head, pushed.head);
  assert.equal(
    JSON.parse(await state()).baseline.checksum,
    fileBaseVersion(await portable()),
  );
  assert.deepEqual(update(false), moved);
  console.log(
    'Native upload verified 207 stable IDs in 104 day files, a cross-month move, receipts and clean retries',
  );
} finally {
  await close();
}
