// Read native exports with the application. Only synthetic inputs are used.
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { readArchive } from '../lib/archive-backup.ts';
import { csv, encodeDataFile } from '../lib/core.ts';
import { fileBaseVersion } from '../lib/file-base-version.ts';
import { compactBase } from '../lib/merge-base.ts';
import { portableIdentityKey } from '../lib/remote-target.ts';
const { root, path, state, call, run, portable, close } =
  await nativeWorkspace();
const target = (name) => join(root, name);
const local = join(path, '.timeflow-local');
const unpack = async (file) => readArchive(new Blob([await readFile(file)]));
function native(...args) {
  const r = run(...args);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /\[lifelog-cli\] native/);
  assert.doesNotMatch(
    r.stderr,
    /credential_read|workspace_(read|record|commit)\b/,
  );
  return r.stdout;
}
async function refuse(file, code) {
  const before = await state();
  const listing = await readdir(root);
  const r = run('export', '--output', file);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /\[lifelog-cli\] native/);
  assert.ok(r.stderr.includes(code), r.stderr);
  assert.deepEqual(await readdir(root), listing);
  assert.equal(await state(), before);
}
try {
  call('init');
  const add = (from, to, text) =>
    call('add', '--from', from, '--to', to, '--text', text, '--tag', 'a,b');
  const first = add(
    '2024-01-31T23:30',
    '2024-02-01T01:00',
    '="unsafe",\n🧭 例',
  );
  add('2024-02-01T01:00', '2024-02-01T02:01', '@sample');
  const gone = add('2024-02-01T07:00', '2024-02-01T07:30', 'deleted');
  call('delete', gone.id);
  const w = await portable();
  const rows = w.entries.filter((v) => !v.deletedAt);
  const expected =
    csv(w, [], 'UTC') +
    '\n' +
    rows
      .map((v) => csv(w, [v], 'UTC').split('\n').slice(1).join('\n') + '\n')
      .join('');
  assert.equal(native('export', '--format', 'csv'), expected);
  const csvFile = target('时间.csv');
  native('export', '--output', csvFile);
  assert.equal(await readFile(csvFile, 'utf8'), expected);
  const localInfo = JSON.parse(native('backup', 'create'));
  assert.equal(localInfo.entries, 3);
  assert.deepEqual(JSON.parse(native('backup', 'list')), [localInfo]);
  const before = await state();
  const backup = target('备份.zip');
  native('export', '--output', backup);
  const saved = await unpack(backup);
  assert.deepEqual(saved.workspace, w);
  assert.equal(saved.recovery.baseline, null);
  assert.equal(await state(), before);
  const bytes = await readFile(backup);
  await refuse(backup, 'backup.destination');
  assert.deepEqual(await readFile(backup), bytes);
  await refuse(join(local, 'reserved.zip'), 'backup.destination');
  // A moved preimage lives on a day absent from the current workspace.
  const base = structuredClone(w);
  base.entries = base.entries.filter((v) => v.id === first.id);
  base.entries[0].startedAt = '2023-12-31T23:30:00.000Z';
  base.entries[0].endedAt = '2024-01-01T01:00:00.000Z';
  base.entries[0].description = 'archived 🧭';
  const remote = {
    kind: 'path',
    path: join(root, 'private-origin'),
    branch: 'main',
  };
  const meta = {
    ...JSON.parse(before),
    baseline: compactBase(w, base, fileBaseVersion, 'by-id'),
    baselineHead: 'a'.repeat(40),
    remote: { kind: 'path', url: remote.path, branch: remote.branch },
    linkedWorkspaceId: w.manifest.workspaceId,
  };
  const writeState = () =>
    writeFile(join(local, 'state.json'), JSON.stringify(meta));
  await writeState();
  const linked = target('linked.zip');
  native('export', '--output', linked);
  const copy = await unpack(linked);
  assert.deepEqual(copy.workspace, w);
  assert.deepEqual(copy.recovery.baseline, base);
  assert.equal(
    copy.recovery.linkedRemoteKey,
    await portableIdentityKey(remote),
  );
  assert.doesNotMatch(JSON.stringify(copy.recovery), /private-origin/);
  // Local snapshots retain a sparse file base. Expand it from the frozen
  // snapshot, never the live directory which may now have changed.
  const snap = JSON.parse(native('backup', 'create'));
  const savedSnap = target('exported-snapshot.zip');
  const snapResult = JSON.parse(
    native('backup', 'export', snap.id, '--output', savedSnap),
  );
  assert.equal(snapResult.entries, 3);
  assert.deepEqual((await unpack(savedSnap)).recovery.baseline, base);
  for (const name of ['v0.3.0-cli', 'v0.4.1-cli', 'v0.4.1-gui']) {
    const source = join('tests', 'fixtures', 'legacy', name + '.json');
    const text = await readFile(source, 'utf8');
    const input = JSON.parse(text);
    const output = target(name + '.zip');
    const result = JSON.parse(
      native('convert-backup', source, '--output', output),
    );
    assert.equal(result.entries, input.workspace.entries.length);
    const doc = await unpack(output);
    assert.deepEqual(doc.workspace.entries, input.workspace.entries);
    assert.ok(
      doc.workspace.manifest.requiredFeatures.includes('entry-days-v1'),
    );
    assert.equal(await readFile(source, 'utf8'), text);
    assert.equal((await readFile(output)).subarray(0, 2).toString(), 'PK');
  }
  const nested = target('wrapped.json');
  const secret = 'synthetic-private-origin';
  const wrapped = {
    format: 'timeflow-backup',
    version: 1,
    workspace: w,
    recovery: {
      linkedRemote: secret,
      remote: { kind: 'path', url: secret, branch: 'main' },
      linkedRemoteKey: 'git-path:' + secret + '#main',
      flight: {
        batchId: 'retry-id',
        expectedHead: 'test-head',
        sent: w,
        captured: w,
        upload: { local: secret },
      },
      joinBackups: [
        {
          workspace: w,
          baseline: base,
          id: 'origin-backup',
          createdAt: first.createdAt,
          extra: secret,
        },
      ],
      conflicts: [
        {
          id: 'conflict-id',
          collection: 'entries',
          entityId: first.id,
          base: null,
          local: first,
          remote: null,
          extra: secret,
        },
      ],
    },
  };
  await writeFile(nested, JSON.stringify(wrapped));
  const converted = target('wrapped.zip');
  native('convert-backup', nested, '--output', converted);
  const recovered = await unpack(converted);
  assert.ok(!JSON.stringify(recovered).includes(secret));
  assert.deepEqual(recovered.recovery.flight.sent.entries, w.entries);
  assert.deepEqual(
    recovered.recovery.joinBackups[0].baseline.entries,
    base.entries,
  );
  const untouched = await state();
  const malformed = target('invalid.zip');
  for (const bad of [
    JSON.stringify({ ...w, entries: [first, first] }),
    JSON.stringify(w) + 'x',
    JSON.stringify({ ...w, entries: undefined }),
  ]) {
    await writeFile(nested, bad);
    const result = run('convert-backup', nested, '--output', malformed);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /\[lifelog-cli\] native/);
    assert.equal(await state(), untouched);
    await assert.rejects(readFile(malformed), { code: 'ENOENT' });
  }
  meta.baseline.checksum += 'bad';
  await writeState();
  await refuse(target('broken.zip'), 'sync.baseInvalid');
  meta.historyRemaining = 2;
  await writeState();
  await refuse(target('partial.zip'), 'storage.incomplete');
  await writeFile(join(local, 'state.json'), before);
  const safe = target('before.zip');
  const edit = ['edit', first.id, '--text', 'after backup', '--backup', safe];
  const changed = run(...edit);
  assert.equal(changed.status, 0, changed.stderr);
  assert.match(changed.stderr, /\[lifelog-cli\] native/);
  assert.equal((changed.stderr.match(/workspace_record\b/g) || []).length, 1);
  assert.deepEqual((await unpack(safe)).workspace, w);
  const after = await state();
  const denied = run('delete', first.id, '--backup', safe);
  assert.notEqual(denied.status, 0);
  assert.doesNotMatch(denied.stderr, /workspace_record\b/);
  assert.equal(await state(), after);
  assert.equal(
    (await portable()).entries.find((e) => e.id === first.id).description,
    'after backup',
  );
  // Multiple page transitions inside a single busy day. No row limit.
  const busy = Array.from({ length: 1031 }, (_, i) => ({
    ...first,
    id: 'example-' + String(i).padStart(6, '0'),
    description: '页面 ' + i,
  }));
  await writeFile(
    join(path, 'entries', '2024', '01', '31.json'),
    encodeDataFile(busy),
  );
  const many = target('many.zip');
  native('export', '--output', many);
  const restored = await unpack(many);
  assert.deepEqual(restored.workspace.entries.slice(0, busy.length), busy);
  assert.equal(restored.workspace.entries.length, busy.length + 2);
  console.log(
    'Native ZIP, sparse preimages, guarded publication, local snapshots and exact CSV passed',
  );
} finally {
  await close();
}
