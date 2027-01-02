// A pending task decision holds its dependent time records while independent
// records can still travel in the same UTC day and remain visible on both ends.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';

const a = await nativeWorkspace();
const b = await nativeWorkspace();
const repo = join(a.root, 'shared.git');
function check(r, code = 0) {
  assert.match(r.stderr, /\[lifelog-cli\] native/, r.stderr);
  assert.doesNotMatch(r.stderr, /credential_|workspace_(?:read|commit)\b/);
  assert.equal(r.status, code, r.stderr);
  if (!code) return JSON.parse(r.stdout);
}
const sync = (c) => check(c.run('sync', '--yes'));
const add = (c, label, ...extra) =>
  c.call(
    'add',
    '--from',
    '2025-05-01T09:00',
    '--to',
    '2025-05-01T10:00',
    '--text',
    label,
    ...extra,
  );
try {
  for (const c of [a, b]) {
    c.call('init');
    check(c.run('remote', 'set', repo));
  }
  const task = a.call('task', 'add', 'Shared');
  sync(a);
  sync(b);
  a.call('task', 'edit', task.id, '--title', 'remote');
  b.call('task', 'edit', task.id, '--title', 'local');
  const remote = sync(a);
  check(b.run('sync', '--yes'), 6);
  const saved = check(b.run('conflicts', 'list'));
  assert.equal(saved.length, 1);
  const held = add(b, 'dependent', '--task', task.id);
  assert.equal(held.taskId, task.id);
  const independent = add(b, 'independent');
  const result = sync(b);
  assert.equal(result.conflicts, 1);
  assert.notEqual(result.head, remote.head);
  assert.equal(sync(a).head, result.head);
  assert.deepEqual(
    (await a.portable()).entries.map((e) => e.id),
    [independent.id],
  );
  assert.equal((await a.portable()).tasks[0].title, 'remote');
  assert.equal((await b.portable()).entries.length, 2);
  assert.equal((await b.portable()).tasks[0].title, 'local');
  assert.deepEqual(check(b.run('conflicts', 'list')), saved);
  assert.equal(sync(b).head, result.head);
  const another = add(a, 'separate');
  const later = sync(a);
  assert.equal(sync(b).head, later.head);
  assert.ok((await b.portable()).entries.some((e) => e.id === another.id));
  assert.deepEqual(check(b.run('conflicts', 'list')), saved);
  check(b.run('conflicts', 'resolve', saved[0].id, '--use', 'local'));
  assert.equal(sync(b).conflicts, 0);
  sync(a);
  assert.deepEqual(await a.portable(), await b.portable());
  assert.equal((await a.portable()).entries.length, 3);
  assert.equal((await a.portable()).tasks[0].title, 'local');
  a.call('task', 'edit', task.id, '--title', 'a next');
  b.call('task', 'edit', task.id, '--title', 'b next');
  sync(a);
  check(b.run('sync', '--yes'), 6);
  const disputed = check(b.run('conflicts', 'list'));
  add(b, 'keep while stale');
  a.call('task', 'edit', task.id, '--title', 'a changed again');
  const newest = sync(a);
  const original = await b.state();
  const failure = b.run('sync', '--yes');
  check(failure, 6);
  assert.match(failure.stderr, /sync.conflictScope/);
  assert.equal(await b.state(), original);
  assert.deepEqual(check(b.run('conflicts', 'list')), disputed);
  assert.equal(sync(a).head, newest.head);
  console.log(
    'Kept the unresolved task and dependent entry local, exchanged unrelated edits and converged after review.',
  );
} finally {
  await b.close();
  await a.close();
}
