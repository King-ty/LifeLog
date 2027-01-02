// Restore a link from a portable backup on a fresh machine. A saved commit
// must be read from the chosen repository before pending work can be sent.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';

const a = await nativeWorkspace(),
  b = await nativeWorkspace(),
  c = await nativeWorkspace();
const repo = join(a.root, 'source.git'),
  other = join(a.root, 'other.git'),
  zip = join(a.root, 'portable.zip');
function native(r, error) {
  assert.match(r.stderr, /\[lifelog-cli\] native/, r.stderr);
  assert.doesNotMatch(r.stderr, /credential_|workspace_(?:read|commit)\b/);
  if (error) {
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes(error), r.stderr);
  } else {
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
}
function add(w, label, day) {
  return w.call(
    'add',
    '--from',
    day + 'T09:00',
    '--to',
    day + 'T10:00',
    '--text',
    label,
  );
}
const sync = (w) => native(w.run('sync', '--yes'));
async function restore(w) {
  const args = ['import', zip, '--replace'];
  const preview = native(w.run(...args, '--preview'));
  native(w.run(...args, '--expect-review', preview.version));
  const before = JSON.parse(await w.state());
  assert.equal(before.recoveryPending, true);
  assert.match(before.linkedRemoteKey, /^git-local:/);
  assert.equal(before.remote, null);
  assert.ok(!before.approvedTarget);
  native(w.run('remote', 'set', repo));
  assert.equal(JSON.parse(await w.state()).recoveryPending, true);
}
try {
  for (const w of [a, b, c]) w.call('init');
  native(a.run('remote', 'set', repo));
  add(a, 'base', '2025-06-01');
  const first = sync(a);
  const pending = add(a, 'pending', '2025-07-01');
  native(a.run('export', '--output', zip));
  await restore(b);
  native(b.run('sync'), 'review.cancelled');
  const verified = JSON.parse(await b.state());
  assert.ok(!verified.approvedTarget);
  assert.ok(!verified.recoveryPending);
  assert.equal(verified.baselineHead, first.head);
  assert.equal(verified.dirty, true);
  assert.ok(verified.pendingEntries[pending.id]);
  const sent = sync(b);
  assert.notEqual(sent.head, first.head);
  assert.equal(sent.reviewed.length, 1);
  assert.equal(sync(a).head, sent.head);

  add(a, 'advanced', '2025-08-01');
  const advanced = sync(a);
  await restore(c);
  const restored = JSON.parse(await c.state());
  const stateFile = join(c.path, '.timeflow-local', 'state.json');
  await writeFile(
    stateFile,
    JSON.stringify({ ...restored, baselineHead: advanced.head }),
  );
  const wrong = await c.state();
  native(c.run('sync', '--yes'), 'backup.unverified');
  assert.equal(await c.state(), wrong);
  assert.equal(sync(a).head, advanced.head);
  await writeFile(stateFile, JSON.stringify(restored));
  assert.equal(sync(c).head, advanced.head);
  assert.equal((await c.portable()).entries.length, 3);
  assert.deepEqual(await c.portable(), await a.portable());
  native(c.run('remote', 'set', other));
  native(c.run('sync', '--yes'), 'cli.mergeWorkspaceRequired');
  assert.equal(
    native(c.run('sync', '--yes', '--merge-workspace')).reviewed.length,
    1,
  );
  assert.equal(sync(a).head, advanced.head);
  console.log(
    'Restored Git link, stale evidence, independent upload consent and target changes verified.',
  );
} finally {
  await Promise.all([a, b, c].map((w) => w.close()));
}
