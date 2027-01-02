// Compare the executable with the application on identical archive bytes.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { archiveBlob, readArchive } from '../lib/archive-backup.ts';
import { mergeWorkspaces } from '../legacy/lib/merge.ts';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';

const { root, call, run, portable, state, close } = await nativeWorkspace();
const zip = join(root, 'incoming.zip');
const safe = join(root, 'before.zip');
function stable(w) {
  return Object.fromEntries(
    Object.entries(w).map(([key, items]) => [
      key,
      Array.isArray(items)
        ? items.toSorted((a, b) => (a.id < b.id ? -1 : 1))
        : items,
    ]),
  );
}
async function encode(workspace) {
  const blob = await archiveBlob({ workspace, conflicts: [], joinBackups: [] });
  const bytes = Buffer.from(await blob.arrayBuffer());
  await writeFile(zip, bytes);
  return bytes;
}
async function ingest(success, ...args) {
  const before = await state();
  const data = await portable();
  const out = run('import', zip, ...args);
  assert.equal(out.status, success ? 0 : 2, out.stderr);
  assert.match(out.stderr, /\[lifelog-cli\] native/);
  assert.doesNotMatch(
    out.stderr,
    /credential_read|workspace_(?:record|read|commit)\b/,
  );
  if (!success) {
    assert.equal(await state(), before);
    assert.deepEqual(await portable(), data);
    return;
  }
  assert.match(out.stderr, /workspace_transfer/);
  const current = JSON.parse(await state());
  assert.equal(current.revision, JSON.parse(before).revision + 1);
  assert.equal(current.dirty, true);
  return JSON.parse(out.stdout);
}

try {
  call('init');
  const e = call(
    'add',
    '--from',
    '2024-05-31T23:50',
    '--to',
    '2024-06-01T00:10',
    '--text',
    'local',
  );
  call(
    'add',
    '--from',
    '2024-05-05T11:00',
    '--to',
    '2024-05-05T11:15',
    '--text',
    'unchanged',
  );
  const local = await portable();
  const incoming = structuredClone(local);
  const members = [e.id, 'part-two', 'part-three'];
  const marker = { 'timeflow.entryEdit': { id: 'edit-001', members } };
  const extra = Array.from({ length: 1040 }, (_, i) => ({
    ...e,
    id: 'archive-' + i,
    description: '追加 ' + i,
  }));
  incoming.entries = [
    { ...e, description: 'remote', extensions: marker, deletedAt: e.updatedAt },
    { ...extra[0], description: 'arrived' },
    {
      ...e,
      id: members[1],
      endedAt: '2024-06-01T00:00:00.000Z',
      extensions: marker,
    },
    ...extra.slice(1),
    {
      ...e,
      id: members[2],
      startedAt: '2024-06-01T00:00:00.000Z',
      extensions: marker,
    },
  ];
  if (!incoming.manifest.requiredFeatures.includes('entry-organization-v1'))
    incoming.manifest.requiredFeatures.push('entry-organization-v1');
  const bytes = await encode(incoming);
  const parsed = await readArchive(new Blob([bytes]));
  const expected = mergeWorkspaces(null, local, parsed.workspace);
  assert.equal(expected.conflicts.length, 3);
  await writeFile(zip, bytes.subarray(0, bytes.length - 48));
  await ingest(false);
  const foreign = structuredClone(incoming);
  foreign.manifest.workspaceId = 'different-project';
  await encode(foreign);
  await ingest(false);
  await writeFile(zip, bytes);
  await ingest(false, '--backup', zip);
  assert.deepEqual(await ingest(true, '--backup', safe), {
    status: 'imported',
    entries: incoming.entries.length,
  });
  assert.deepEqual(
    stable((await readArchive(new Blob([await readFile(safe)]))).workspace),
    stable(local),
  );
  assert.deepEqual(stable(await portable()), stable(expected.workspace));
  assert.deepEqual(
    stable({ rows: JSON.parse(await state()).conflicts }),
    stable({ rows: expected.conflicts }),
  );
  const flat = { ...incoming, entries: [{ ...e, description: 'different' }] };
  const second = mergeWorkspaces(null, await portable(), flat);
  assert.equal(second.conflicts.length, 3);
  await encode(flat);
  await ingest(true);
  const conflicts = JSON.parse(await state()).conflicts;
  assert.equal(
    conflicts.length,
    expected.conflicts.length + second.conflicts.length,
  );
  assert.equal(new Set(conflicts.map((c) => c.id)).size, conflicts.length);
  assert.equal(
    (await portable()).entries.find((row) => row.id === e.id).description,
    'local',
  );
  const clean = { ...local, entries: extra };
  await encode(clean);
  await ingest(true);
  await ingest(true);
  assert.equal(
    (await portable()).entries.length,
    expected.workspace.entries.length,
  );
  assert.equal(
    JSON.parse(await state()).conflicts.length,
    conflicts.length + 1,
  );
  console.log(
    'Native archive merge retained unrelated data, atomic groups, conflict IDs and a guarded recovery copy',
  );
} finally {
  await close();
}
