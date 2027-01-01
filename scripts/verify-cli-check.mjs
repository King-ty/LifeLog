// Explicit local checks examine every day, but neither reformat local input
// nor publish an external edit. Use a new bare repository for this fixture.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { workspaceSize } from '../lib/github-snapshot.ts';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';

const { root, path, state, call, run, portable, close } =
  await nativeWorkspace();
function check(ok = true, fetch = false) {
  const r = run('check');
  assert.equal(r.status, ok ? 0 : 2, r.stderr);
  assert.match(r.stderr, /\[lifelog-cli\] native/);
  assert.match(r.stderr, /sync_acquire/);
  assert.match(r.stderr, /sync_release/);
  assert.doesNotMatch(
    r.stderr,
    /workspace_(?:commit|read|record)\b|credential_/,
  );
  if (fetch) assert.match(r.stderr, /git_cache/);
  else assert.doesNotMatch(r.stderr, /git_cache/);
  return ok && JSON.parse(r.stdout);
}
function must(...args) {
  const r = run(...args);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
try {
  call('init');
  const row = call(
    'add',
    '--from',
    '2024-02-29T23:59',
    '--to',
    '2024-03-01T00:30',
    '--text',
    '初期',
  );
  const initial = await portable();
  // A restored archive with no outstanding recovery work persists false.
  const local = join(path, '.timeflow-local', 'state.json');
  await writeFile(
    local,
    JSON.stringify({ ...JSON.parse(await state()), recoveryPending: false }),
  );
  const before = await state();
  assert.deepEqual(check(), {
    entries: 1,
    workspaceId: initial.manifest.workspaceId,
    revision: JSON.parse(before).revision,
    pending: false,
    ...workspaceSize(initial),
  });
  assert.equal(await state(), before);
  const repo = join(root, 'sync.git');
  await mkdir(repo);
  must('remote', 'set', repo);
  const synced = must('sync', '--yes');
  assert.equal(check().pending, false);
  const base = JSON.parse(await state());
  const localFile = join(path, 'entries', '2024', '02', '29.json');
  const raw = JSON.stringify([{ ...row, description: '外部 edit 🙂 e\u0301' }]);
  await writeFile(localFile, raw);
  const after = check(true, true);
  assert.equal(await readFile(localFile, 'utf8'), raw);
  assert.equal(after.pending, true);
  assert.equal(after.revision, base.revision + 1);
  const updated = JSON.parse(await state());
  assert.equal(updated.baselineHead, synced.head);
  assert.equal(updated.baseline.checksum, base.baseline.checksum);
  assert.deepEqual(updated.baseline.originals['entries/' + row.id], row);
  assert.deepEqual(Object.keys(updated.pendingEntries), [row.id]);
  assert.deepEqual(check(), after);
  assert.notEqual(must('sync', '--yes').head, synced.head);
  assert.equal(check().pending, false);
  const original = await state();
  await writeFile(localFile, '{');
  check(false);
  assert.equal(await state(), original);
  await rm(localFile);
  const missing = run('check');
  assert.equal(missing.status, 2, missing.stderr);
  assert.match(missing.stderr, /sync\.baseInvalid/);
  assert.equal(await state(), original);
  await writeFile(localFile, raw);
  assert.equal(check().pending, false);
  console.log(
    'Native verification counted canonical bytes and recovered external edits without publishing or rewriting files',
  );
} finally {
  await close();
}
