// Duplicate defaults and independently created labels must map by meaning.
// Compare the packaged result to the application join on the same two copies.
import assert from 'node:assert/strict';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { joinWorkspace } from '../lib/join-workspace.ts';
import { fileBaseVersion } from '../lib/file-base-version.ts';
import { readArchive } from '../lib/archive-backup.ts';

const source = await nativeWorkspace();
const peer = await nativeWorkspace();
const repo = join(source.root, 'new.git');
const backup = join(peer.root, 'local.zip');
function checked(r, ok = true) {
  assert.match(r.stderr, /\[lifelog-cli\] native/, r.stderr);
  assert.doesNotMatch(
    r.stderr,
    /workspace_(?:read|record|commit)\b|credential_/,
  );
  if (!ok) {
    assert.notEqual(r.status, 0);
    return;
  }
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
try {
  for (const { client, name } of [
    { client: source, name: 'A' },
    { client: peer, name: 'B' },
  ]) {
    client.call('init');
    client.call('category', 'add', 'Study', '--color', '#ff8800');
    client.call(
      'task',
      'add',
      'Task ' + name,
      '--category',
      'Study',
      '--tag',
      'session',
    );
    client.call(
      'add',
      '--text',
      name,
      '--from',
      '2024-02-29T23:40',
      '--to',
      '2024-03-01T00:05',
      '--category',
      'Study',
      '--tag',
      'session',
    );
    checked(client.run('remote', 'set', repo));
  }
  const first = checked(source.run('sync', '--yes'));
  const before = await peer.state();
  const left = await peer.portable();
  const right = await source.portable();
  const joined = joinWorkspace(left, right);
  assert.equal(joined.conflicts.length, 0);
  const rejected = peer.run('sync', '--yes', '--backup', backup);
  checked(rejected, false);
  assert.match(rejected.stderr, /--merge-workspace/);
  await assert.rejects(access(backup), { code: 'ENOENT' });
  const taken = join(peer.root, 'taken.zip');
  await writeFile(taken, 'keep');
  checked(
    peer.run('sync', '--merge-workspace', '--yes', '--backup', taken),
    false,
  );
  assert.equal(await readFile(taken, 'utf8'), 'keep');
  assert.equal(await peer.state(), before);
  assert.equal(checked(source.run('sync')).head, first.head);
  const after = checked(
    peer.run('sync', '--merge-workspace', '--yes', '--backup', backup),
  );
  assert.match(after.reviewed[0], /^Merge local records/);
  assert.equal(after.reviewed.length, 1);
  assert.notEqual(first.head, after.head);
  const result = await peer.portable();
  assert.equal(fileBaseVersion(result), fileBaseVersion(joined.workspace));
  assert.equal(result.categories.length, right.categories.length);
  assert.equal(result.tags.length, 1);
  assert.equal(result.tasks.length, 2);
  assert.equal(result.entries.length, 2);
  assert.equal(result.manifest.workspaceId, right.manifest.workspaceId);
  const snapshot = await readArchive(new Blob([await readFile(backup)]));
  assert.equal(fileBaseVersion(snapshot.workspace), fileBaseVersion(left));
  assert.equal(checked(peer.run('sync')).head, after.head);
  const other = source.run('sync', '--yes');
  assert.equal(other.status, 0, other.stderr);
  assert.match(other.stderr, /\[lifelog-cli\] native/);
  assert.equal(JSON.parse(other.stdout).head, after.head);
  assert.deepEqual(await source.portable(), result);
  console.log(
    'Joined two reviewed workspaces, checked stable IDs, category and tag mapping, tasks, safety ZIP and retries.',
  );
} finally {
  await peer.close();
  await source.close();
}
