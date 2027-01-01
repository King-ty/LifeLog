// A downloaded copy may be read immediately. First upload still needs
// confirmation, even when the only edits are catalog rows.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { fileBaseVersion } from '../lib/file-base-version.ts';

const source = await nativeWorkspace();
const peer = await nativeWorkspace();
const repo = join(source.root, 'workspace.git');
function check(r, ok = true) {
  assert.match(r.stderr, /\[lifelog-cli\] native/, r.stderr);
  assert.doesNotMatch(
    r.stderr,
    /credential_|workspace_(?:read|commit|index_page|record)\b/,
  );
  if (!ok) {
    assert.notEqual(r.status, 0);
    return;
  }
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
async function send(prior, reviewed, months) {
  const p = peer.run('sync', '--yes');
  const current = check(p);
  assert.notEqual(current.head, prior);
  assert.equal(current.reviewed?.length ?? 0, reviewed);
  const count = (p.stderr.match(/-> workspace_entry_sync\b/g) ?? []).length;
  assert.equal(count, 3 + months);
  const saved = JSON.parse(await peer.state());
  assert.equal(saved.baselineHead, current.head);
  assert.equal(saved.baseline.checksum, fileBaseVersion(await peer.portable()));
  assert.equal(saved.flight, null);
  assert.equal(saved.dirty, false);
  assert.deepEqual(saved.baseline.originals, {});
  assert.equal(saved.pendingEntries, undefined);
  assert.equal(check(peer.run('sync')).head, current.head);
  return current.head;
}
try {
  for (const client of [source, peer]) {
    client.call('init');
    check(client.run('remote', 'set', repo));
  }
  const start = check(source.run('sync', '--yes')).head;
  assert.equal(check(peer.run('sync')).head, start);
  const note = peer.call(
    'note',
    'add',
    '--date',
    '2024-02-29',
    '--text',
    '边界测试',
  );
  const before = await peer.state();
  check(peer.run('sync'), false);
  assert.equal(await peer.state(), before);
  const one = await send(start, 1, 0);
  const only = source.run('sync');
  assert.match(only.stderr, /\[lifelog-cli\] native/);
  assert.equal(only.status, 0, only.stderr);
  assert.doesNotMatch(only.stderr, /workspace_(?:read|commit|index_page)\b/);
  assert.equal((only.stderr.match(/-> workspace_record\b/g) ?? []).length, 1);
  assert.equal(JSON.parse(only.stdout).head, one);
  assert.deepEqual(await source.portable(), await peer.portable());
  peer.call('note', 'edit', note.id, '--text', 'line 1\nline 2');
  const category = peer.call('category', 'add', 'Archive');
  const entry = peer.call(
    'add',
    '--from',
    '2024-02-29T23:15',
    '--to',
    '2024-03-01T00:35',
    '--category',
    category.id,
    '--text',
    'mixed',
  );
  const two = await send(one, 0, 1);
  peer.call('note', 'delete', note.id);
  peer.call('edit', entry.id, '--text', 'edit');
  const end = await send(two, 0, 1);
  const next = source.run('sync', '--yes');
  assert.equal(next.status, 0, next.stderr);
  assert.match(next.stderr, /\[lifelog-cli\] native/);
  assert.doesNotMatch(next.stderr, /workspace_(?:read|commit|index_page)\b/);
  assert.equal((next.stderr.match(/-> workspace_record\b/g) ?? []).length, 1);
  assert.equal(JSON.parse(next.stdout).head, end);
  assert.deepEqual(await source.portable(), await peer.portable());
  console.log(
    'Verified first upload review, catalog-only edits, mixed changes and tombstones.',
  );
} finally {
  await peer.close();
  await source.close();
}
