// Reconstruct the local pre-acknowledgement state of a real local push.
// No live branch, external account or credential is used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';

const client = await nativeWorkspace();
const peer = await nativeWorkspace();
const repo = join(client.root, 'receipts.git');
const meta = async () => JSON.parse(await client.state());
const inject = async (value) =>
  writeFile(
    join(client.path, '.timeflow-local', 'state.json'),
    JSON.stringify(value),
  );
const git = (...args) =>
  execFileSync('git', ['--git-dir', repo, ...args], {
    encoding: 'utf8',
  }).trim();
const count = () => Number(git('rev-list', '--count', 'refs/heads/main'));
const batch = (oid) => {
  const match = /^TimeFlow-Batch: ([a-z0-9-]+)$/m.exec(
    git('log', '-1', '--format=%B', oid),
  );
  assert.ok(match);
  return match[1];
};
function check(r, ok = true) {
  assert.match(r.stderr, /\[lifelog-cli\] native/, r.stderr);
  assert.doesNotMatch(r.stderr, /credential_|workspace_(?:read|commit)\b/);
  if (!ok) {
    assert.notEqual(r.status, 0);
    return;
  }
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
function sync(c = client) {
  return check(c.run('sync', '--yes')).head;
}
try {
  for (const c of [client, peer]) {
    c.call('init');
    check(c.run('remote', 'set', repo));
  }
  const row = client.call(
    'add',
    '--from',
    '2024-02-29T11:00',
    '--to',
    '2024-02-29T11:30',
    '--text',
    'original',
  );
  const before = await meta();
  const one = sync();
  assert.equal(count(), 1);
  const first = await meta();
  const initialUpload = {
    batchId: batch(one),
    expectedHead: '',
    remoteKey: first.linkedRemoteKey,
    workspaceId: first.baseline.id,
    checksum: first.baseline.checksum,
    publishing: true,
  };
  const pending = {
    ...before,
    approvedTarget: first.approvedTarget,
    syncOwner: 'old-owner',
    initialUpload,
  };
  // A matching batch label with a mismatched tree must never be acknowledged.
  await inject({
    ...pending,
    initialUpload: { ...initialUpload, checksum: 'wrong' },
  });
  check(client.run('sync', '--yes'), false);
  assert.equal((await meta()).initialUpload.checksum, 'wrong');
  assert.equal(count(), 1);
  await inject(pending);
  assert.equal(sync(), one);
  assert.equal(sync(peer), one);
  assert.equal(count(), 1);
  assert.equal((await meta()).initialUpload, undefined);

  const updated = client.call('edit', row.id, '--text', 'sent');
  const sending = await meta();
  const two = sync();
  const after = await meta();
  const receipt = {
    remoteKey: after.linkedRemoteKey,
    batchId: batch(two),
    expectedHead: one,
    captured: after.baseline,
    sent: { ...after.baseline, originals: { ['entries/' + row.id]: updated } },
  };
  // Another writer may have advanced the branch before restart.
  assert.equal(sync(peer), two);
  peer.call(
    'add',
    '--from',
    '2024-03-01T01:00',
    '--to',
    '2024-03-01T01:30',
    '--text',
    'peer',
  );
  const three = sync(peer);
  assert.equal(count(), 3);
  await inject({ ...sending, flight: receipt, syncOwner: 'lost-owner' });
  assert.equal(sync(), three);
  assert.equal(count(), 3);
  assert.equal((await meta()).flight, null);
  assert.deepEqual(await client.portable(), await peer.portable());

  client.call('edit', row.id, '--text', 'sent again');
  const last = await meta();
  const four = sync();
  const accepted = await meta();
  const sent = (await client.portable()).entries.find((e) => e.id === row.id);
  const flight = {
    ...receipt,
    batchId: batch(four),
    expectedHead: three,
    captured: accepted.baseline,
    sent: { ...accepted.baseline, originals: { ['entries/' + row.id]: sent } },
  };
  await inject({ ...last, flight, syncOwner: null });
  client.call('edit', row.id, '--text', 'after lost acknowledgement');
  const five = sync();
  assert.notEqual(five, four);
  assert.equal(sync(), five);
  assert.equal(sync(peer), five);
  assert.equal(count(), 5);
  assert.deepEqual(await client.portable(), await peer.portable());
  assert.equal(
    (await client.portable()).entries.find((e) => e.id === row.id).description,
    'after lost acknowledgement',
  );
  // Interruption before publishing. A confirmed unchanged tip permits retry.
  client.call('edit', row.id, '--text', 'before push');
  const unpushed = await meta();
  await inject({
    ...unpushed,
    syncOwner: 'interrupted',
    flight: { ...flight, expectedHead: five, batchId: 'test-not-sent' },
  });
  assert.notEqual(sync(), five);
  assert.equal(count(), 6);
  assert.equal((await meta()).flight, null);
  console.log(
    'Verified missing acknowledgements, advanced tips, interrupted owners, changed preimages and safe retries.',
  );
} finally {
  await peer.close();
  await client.close();
}
