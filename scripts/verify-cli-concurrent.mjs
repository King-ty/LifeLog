// Two real clients and one disposable Git target. The second client must
// keep both sides of a conflict even after the first client exits.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { fileBaseVersion } from '../lib/file-base-version.ts';
const left = await nativeWorkspace();
const right = await nativeWorkspace();
const repo = join(left.root, 'pair.git');
function check(r, code = 0) {
  assert.equal(r.status, code, r.stderr);
  assert.match(r.stderr, /\[lifelog-cli\] native/, r.stderr);
  assert.doesNotMatch(r.stderr, /credential_|workspace_(?:read|commit)\b/);
  if (!code) return JSON.parse(r.stdout);
}
function sync(client) {
  return check(client.run('sync', '--yes')).head;
}
async function agreed() {
  const a = await left.portable(),
    b = await right.portable();
  assert.deepEqual(a, b);
  for (const c of [left, right]) {
    const data = JSON.parse(await c.state());
    assert.equal(data.baseline.checksum, fileBaseVersion(a));
    assert.equal(data.dirty, false);
    assert.equal(data.flight, null);
    assert.equal(data.conflicts.length, 0);
  }
}
function add(c, title) {
  return c.call(
    'add',
    '--from',
    '2024-02-29T22:30',
    '--to',
    '2024-02-29T23:35',
    '--text',
    title,
  );
}
try {
  for (const c of [left, right]) {
    c.call('init');
    check(c.run('remote', 'set', repo));
  }
  const common = add(left, 'shared');
  const task = left.call('task', 'add', 'Task');
  assert.equal(sync(left), sync(right));
  const a = add(left, 'from A'),
    b = add(right, 'from B');
  const first = sync(left);
  assert.notEqual(sync(right), first);
  sync(left);
  await agreed();
  assert.equal((await left.portable()).entries.length, 3);

  left.call('edit', a.id, '--text', 'a changed');
  right.call('edit', b.id, '--text', 'b changed');
  left.call('task', 'edit', task.id, '--title', 'A');
  sync(left);
  sync(right);
  sync(left);
  await agreed();

  for (const [kind, id] of [
    ['entries', common.id],
    ['tasks', task.id],
  ]) {
    for (const [c, side] of [
      [left, 'left side'],
      [right, 'right side'],
    ]) {
      if (kind === 'tasks') c.call('task', 'edit', id, '--title', side);
      else c.call('edit', id, '--text', side);
    }
    const head = sync(left);
    const blocked = right.run('sync', '--yes');
    check(blocked, 6);
    assert.match(blocked.stderr, /"code":"sync.conflicts"/);
    assert.match(blocked.stderr, /Conflicting changes: 1/);
    const items = check(right.run('conflicts', 'list'));
    assert.equal(items.length, 1);
    assert.equal(items[0].collection, kind);
    const field = kind === 'tasks' ? 'title' : 'description';
    assert.equal(items[0].remote[field], 'left side');
    assert.equal(items[0].local[field], 'right side');
    assert.equal(sync(left), head);
    const side = kind === 'tasks' ? 'remote' : 'local';
    check(right.run('conflicts', 'resolve', items[0].id, '--use', side));
    const next = sync(right);
    if (side === 'remote') assert.equal(next, head);
    else assert.notEqual(next, head);
    sync(left);
    await agreed();
  }
  console.log(
    'Native three-way sync verified same-day additions, independent edits and both conflict choices.',
  );
} finally {
  await right.close();
  await left.close();
}
