import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createNativeGit } from '../../lib/platform/native-git.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import { clearSyncCaches, syncCacheBytes } from '../../lib/github-snapshot.ts';
import { config, installWebLocks } from '../fixtures/github-server.mjs';

const head = 'a'.repeat(40),
  tree = 'b'.repeat(40),
  next = 'c'.repeat(40);
const body = { path: 'manifest.json', content: '{}' };
const gitee = { ...config, provider: 'gitee', branch: 'sync/data' };
const ok = async () => {};
function transport(handler) {
  const calls = [];
  const git = createNativeGit(async (name, { operation }) => {
    assert.equal(name, 'git_cache');
    const { command, target } = operation;
    calls.push(operation);
    assert.equal('token' in command, ['fetch', 'push'].includes(command.op));
    if (target)
      assert.deepEqual(Object.keys(target).sort(), [
        'branch',
        'owner',
        'provider',
        'repo',
      ]);
    if (handler) return handler(command, target, calls);
  });
  return { git, calls };
}
void test('only a matching verified tip can stage a Git upload, with one final push per batch', async () => {
  const { git, calls } = transport(({ op }) => {
    if (op === 'fetch') return { head, tree };
    if (op === 'stage') return { tree };
    if (op === 'push') return { status: 'ok', oid: next };
    assert.fail(op);
  });
  const changes = Array.from({ length: 204 }, (_, i) => ({
    ...body,
    path: 'notes/example-' + i + '.json',
  }));
  changes.push({ path: 'entries/2026/01/entry-0001.json', sha: null });
  const send = (cfg, tip = head) =>
    git.commit(cfg, 'dummy', tip, 'batch', changes, ok);
  assert.equal(await send(gitee), null);
  assert.equal(
    await git.fetch({ ...gitee, extra: 'unrelated' }, 'dummy'),
    head,
  );
  assert.equal(git.objects(config), undefined);
  assert.equal(await send(config), null);
  assert.equal(await send({ ...gitee, branch: 'other' }), null);
  assert.equal(await send(gitee, next), null);
  assert.deepEqual(await send(gitee), { oid: next });
  assert.deepEqual(
    calls.map((c) => c.command.op),
    ['fetch', 'stage', 'stage', 'stage', 'push'],
  );
  assert.deepEqual(
    calls.slice(1, -1).map((c) => c.command.first),
    [true, false, false],
  );
  assert.ok(calls.every((c) => c.target.provider === 'gitee'));
  assert.deepEqual(calls.at(-2).command.changes.at(-1), {
    path: changes.at(-1).path,
    content: null,
  });
});
void test('preflight failure allows fallback, unknown receipt prohibits a second publication', async () => {
  let mode = 'stage';
  const { git, calls } = transport(({ op }) => {
    if (op === mode) throw new Error('simulated lost IPC');
    if (op === 'fetch') return { head, tree };
    if (op === 'stage') return { tree };
    return { status: mode };
  });
  await git.fetch(config, 'dummy');
  const send = (check = ok) =>
    git.commit(config, 'dummy', head, 'example', [body], check);
  assert.equal(await send(), null);
  assert.equal(calls.length, 2);
  mode = 'unavailable';
  assert.equal(await send(), null);
  mode = 'stale';
  assert.ok((await send()).rejected);
  mode = 'rejected';
  await assert.rejects(
    send(),
    (e) => e.kind === 'blocked' && e.code === 'sync.gitRejected',
  );
  for (mode of ['push', 'uncertain', 'ok', 'unexpected'])
    await assert.rejects(
      send(),
      (e) => e.code === 'sync.publishUncertain' && e.kind === 'retry',
    );
  let checked = 0;
  await assert.rejects(
    send(async () => {
      if (++checked === 2) throw new Error('changed');
    }),
    /changed/,
  );
  assert.equal(calls.at(-1).command.op, 'stage');
  mode = 'fetch';
  assert.equal(await git.fetch(config, 'dummy'), undefined);
  assert.equal(git.objects(config), undefined);
});
void test('immutable object pages stop on invalid or non-advancing native replies', async () => {
  let bad = false;
  const { git } = transport(({ op, offset }) => {
    if (op === 'fetch') return { head, tree };
    if (op === 'tree')
      return bad
        ? { tree: [], more: true }
        : {
            tree: [{ sha: next, type: 'blob', path: String(offset) }],
            more: offset === 0,
          };
    if (op === 'blobs') return [null];
    if (op === 'commit') return { tree: { sha: 'invalid' }, message: 'bad' };
  });
  await git.fetch(config, 'dummy');
  const source = git.objects(config);
  assert.deepEqual(
    (await source.tree(tree)).tree.map((row) => row.path),
    ['0', '1'],
  );
  assert.equal(await source.commit(head), undefined);
  bad = true;
  for (const read of [source.tree(tree), source.blobs([next])])
    await assert.rejects(read, (e) => e.code === 'sync.invalidSnapshot');
});
void test('installed cache cleanup competes for the synchronization lock, Web has no native backend', async () => {
  installWebLocks();
  const p = getPlatform();
  assert.equal(p.git, undefined);
  let size = 321;
  const { git, calls } = transport(({ op }) => {
    if (op === 'size') return size;
    if (op === 'clear') return (size = 0);
    if (op === 'fetch') return { head, tree };
    assert.fail(op);
  });
  p.git = git;
  try {
    await git.fetch(config, 'dummy');
    assert.equal(await syncCacheBytes(), 321);
    await p.syncLock.run(async () =>
      assert.equal(await clearSyncCaches(), null),
    );
    assert.equal(size, 321);
    assert.ok(git.objects(config));
    assert.equal(await clearSyncCaches(), 321);
    assert.equal(git.objects(config), undefined);
    assert.equal(await syncCacheBytes(), 0);
    assert.equal(calls.filter((c) => c.command.op === 'clear').length, 1);
  } finally {
    delete p.git;
  }
});
