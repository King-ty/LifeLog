// A non-interactive invocation must not initialize the selected path without
// consent. A written safety copy precedes the first guarded publication.
import assert from 'node:assert/strict';
import { access, readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { fileBaseVersion } from '../lib/file-base-version.ts';

function result(r, ok = true) {
  assert.match(r.stderr, /\[lifelog-cli\] native/, r.stderr);
  assert.doesNotMatch(
    r.stderr,
    /credential_|workspace_(?:read|commit|record)\b/,
  );
  if (!ok) {
    assert.notEqual(r.status, 0);
    return;
  }
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

for (const lang of ['en', 'zh-CN']) {
  const { root, call, run, portable, state, invoke, close } =
    await nativeWorkspace();
  try {
    call('init');
    call(
      'add',
      '--from',
      '2026-01-31T23:50',
      '--to',
      '2026-02-01T00:10',
      '--text',
      '首次 🙂',
    );
    const repo = join(root, 'new repo.git'),
      dest = join(root, 'before.zip');
    if (lang === 'en') await mkdir(repo);
    result(run('remote', 'set', repo));
    const original = await state();
    const assertUntouched = async () => {
      assert.equal(await state(), original);
      if (lang === 'en') assert.deepEqual(await readdir(repo), []);
      else await assert.rejects(access(repo), { code: 'ENOENT' });
    };
    result(run('sync', '--backup', dest), false);
    await assert.rejects(access(dest), { code: 'ENOENT' });
    await assertUntouched();
    const taken = join(root, 'taken');
    await writeFile(taken, 'protected');
    result(run('sync', '--backup', taken, '--yes'), false);
    assert.equal(await readFile(taken, 'utf8'), 'protected');
    await assertUntouched();
    const first = invoke(lang, 'sync', '--backup', dest, '--yes');
    const start = result(first);
    assert.match(first.stderr, /-> git_cache:stage\b/);
    assert.equal((first.stderr.match(/-> git_cache:push\b/g) ?? []).length, 1);
    assert.ok(!first.stderr.includes(root));
    assert.match(start.head, /^[a-f0-9]{40}$/);
    assert.equal(start.reviewed.length, 1);
    assert.match(
      start.reviewed[0],
      lang === 'en' ? /^Initialize sync repository at / : /^初始化同步仓库/,
    );
    assert.equal((await readFile(dest)).subarray(0, 2).toString(), 'PK');
    const local = JSON.parse(await state());
    assert.equal(local.baselineHead, start.head);
    assert.equal(local.baseline.checksum, fileBaseVersion(await portable()));
    assert.deepEqual(local.baseline.originals, {});
    assert.equal(local.approvedTarget.key, local.linkedRemoteKey);
    assert.equal(local.initialUpload, undefined);
    assert.equal(local.syncOwner, null);
    assert.equal(local.dirty, false);
    const peer = await nativeWorkspace();
    try {
      peer.call('init');
      const prior = JSON.parse(await peer.state());
      result(peer.run('remote', 'set', repo));
      const received = result(peer.run('sync'));
      assert.equal(received.head, start.head);
      assert.equal(received.reviewed, undefined);
      assert.deepEqual(await peer.portable(), await portable());
      const saved = JSON.parse(await peer.state());
      assert.equal(saved.deviceId, prior.deviceId);
      assert.equal(saved.baseline.checksum, local.baseline.checksum);
      assert.equal(saved.dirty, false);
      assert.ok(!saved.approvedTarget, 'read access did not approve upload');
      const again = peer.run('sync');
      assert.equal(result(again).head, start.head);
      assert.doesNotMatch(again.stderr, /workspace_index|workspace_entry_sync/);
      const read = peer.run(
        'list',
        '--from',
        '2026-01-31',
        '--to',
        '2026-02-02',
      );
      assert.equal(read.status, 0, read.stderr);
      assert.doesNotMatch(
        read.stderr,
        /workspace_(?:index_page|read|commit)\b/,
      );
    } finally {
      await peer.close();
    }
    const repeat = result(run('sync'));
    assert.equal(repeat.head, start.head);
    assert.equal(repeat.reviewed, undefined);
  } finally {
    await close();
  }
}
const other = await nativeWorkspace();
try {
  other.call('init');
  const dir = join(other.root, 'foreign');
  await mkdir(dir);
  await writeFile(join(dir, 'notes'), 'untouched');
  result(other.run('remote', 'set', dir));
  const before = await other.state();
  result(other.run('sync', '--yes'), false);
  assert.equal(await other.state(), before);
  assert.deepEqual(await readdir(dir), ['notes']);
} finally {
  await other.close();
}
console.log(
  'Reviewed first publication, optional ZIP, cancellation and foreign targets passed.',
);
