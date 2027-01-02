// A backup is portable, even when the previous process exited between
// publishing the Git commit and receiving the acknowledgement.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { readArchive } from '../lib/archive-backup.ts';
import { compactFlight } from '../lib/merge-base.ts';

const a = await nativeWorkspace(),
  b = await nativeWorkspace();
const repo = join(a.root, 'synthetic.git');
const local = join(a.path, '.timeflow-local', 'state.json');
const git = (...args) =>
  execFileSync('git', ['--git-dir', repo, ...args], {
    encoding: 'utf8',
  }).trim();
const state = async (w) => JSON.parse(await w.state());
function check(result, error) {
  assert.match(result.stderr, /\[lifelog-cli\] native/, result.stderr);
  assert.doesNotMatch(result.stderr, /credential_|workspace_(?:read|commit)\b/);
  if (error) {
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes(error), result.stderr);
  } else {
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
}
async function restore(file) {
  const args = ['import', file, '--replace'];
  const review = check(b.run(...args, '--preview'));
  check(b.run(...args, '--expect-review', review.version));
  const m = await state(b);
  assert.equal(m.recoveryPending, true);
  assert.ok(!m.approvedTarget);
  assert.match(m.linkedRemoteKey, /^git-local:/);
  assert.ok(!JSON.stringify(m).includes(repo));
  check(b.run('remote', 'set', repo));
}
try {
  for (const w of [a, b]) w.call('init');
  check(a.run('remote', 'set', repo));
  const row = a.call(
    'add',
    '--from',
    '2024-05-01T00:00',
    '--to',
    '2024-05-01T01:00',
    '--text',
    'original',
  );
  const initial = check(a.run('sync', '--yes'));
  const base = await a.portable();
  const updated = a.call('edit', row.id, '--text', 'sent 🧭');
  const sending = await state(a);
  const sent = await a.portable();
  const accepted = check(a.run('sync', '--yes'));
  const confirmed = await state(a);
  const batchId = git('log', '-1', '--format=%B', accepted.head).match(
    /^TimeFlow-Batch: (.+)$/m,
  )[1];
  const common = {
    expectedHead: initial.head,
    batchId,
    remoteKey: confirmed.linkedRemoteKey,
  };
  const compact = {
    ...common,
    captured: confirmed.baseline,
    sent: {
      ...confirmed.baseline,
      originals: { ['entries/' + row.id]: updated },
    },
  };
  const previousVersion = compactFlight(
    { ...common, sent, captured: sent },
    base,
  );
  for (const [kind, flight] of Object.entries({
    file: compact,
    logical: previousVersion,
  })) {
    await writeFile(local, JSON.stringify({ ...sending, flight }));
    const file = join(a.root, kind + '.zip');
    check(a.run('export', '--format', 'zip', '--output', file));
    const backup = await readArchive(new Blob([await readFile(file)]));
    assert.deepEqual(backup.workspace, sent);
    assert.deepEqual(backup.recovery.baseline, base);
    assert.deepEqual(backup.recovery.flight.captured, sent);
    assert.deepEqual(backup.recovery.flight.sent, sent);
    assert.ok(!JSON.stringify(backup).includes(repo));
    await restore(file);
    assert.equal(check(b.run('sync')).head, accepted.head);
    assert.equal((await state(b)).flight, null);
    assert.deepEqual(await b.portable(), sent);
    assert.equal(git('rev-list', '--count', 'main'), '2');
  }
  for (const flight of [compact, previousVersion]) {
    const modified = structuredClone(flight);
    modified.sent.checksum = 'unverified';
    await writeFile(local, JSON.stringify({ ...sending, flight: modified }));
    check(
      a.run('export', '--output', join(a.root, 'invalid.zip')),
      'sync.baseInvalid',
    );
  }
  // A valid backup checksum still cannot authorize an unrelated batch.
  const unrelated = compactFlight(
    { ...common, sent: base, captured: sent },
    base,
  );
  await writeFile(local, JSON.stringify({ ...sending, flight: unrelated }));
  const mismatch = join(a.root, 'mismatch.zip');
  check(a.run('export', '--output', mismatch));
  await restore(mismatch);
  const untouched = await b.state();
  check(b.run('sync', '--yes'), 'backup.unverified');
  assert.equal(await b.state(), untouched);
  assert.equal(git('rev-list', '--count', 'main'), '2');

  // A later edit made before export still needs a separate upload decision.
  await writeFile(local, JSON.stringify(sending));
  a.call('edit', row.id, '--text', 'changed offline');
  const later = await state(a);
  await writeFile(local, JSON.stringify({ ...later, flight: compact }));
  const zip = join(a.root, 'edited.zip');
  check(a.run('export', '--output', zip));
  await restore(zip);
  check(b.run('sync'), 'review.cancelled');
  assert.equal((await b.portable()).entries[0].description, 'changed offline');
  assert.equal(git('rev-list', '--count', 'main'), '2');
  const final = check(b.run('sync', '--yes'));
  assert.notEqual(final.head, accepted.head);
  assert.equal(git('rev-list', '--count', 'main'), '3');
  // If Git never accepted the batch, consent remains separate after
  // recovery. Only the explicitly confirmed retry may publish it.
  const beforePending = await b.portable();
  b.call('edit', row.id, '--text', 'never published');
  const notSent = await b.portable();
  const last = await state(b);
  const incomplete = compactFlight(
    {
      ...common,
      expectedHead: final.head,
      batchId: 'synthetic-incomplete',
      sent: notSent,
      captured: notSent,
    },
    beforePending,
  );
  await writeFile(
    join(b.path, '.timeflow-local', 'state.json'),
    JSON.stringify({ ...last, flight: incomplete }),
  );
  const file = join(b.root, 'not-published.zip');
  check(b.run('export', '--output', file));
  await writeFile(
    join(b.path, '.timeflow-local', 'state.json'),
    JSON.stringify(last),
  );
  await restore(file);
  check(b.run('sync'), 'review.cancelled');
  assert.equal(git('rev-list', '--count', 'main'), '3');
  const settled = check(b.run('sync', '--yes'));
  assert.equal(check(b.run('sync')).head, settled.head);
  assert.equal(git('rev-list', '--count', 'main'), '4');
  console.log(
    'Restored current and historical receipts. Confirmed one accepted batch and preserved a later edit.',
  );
} finally {
  await a.close();
  await b.close();
}
