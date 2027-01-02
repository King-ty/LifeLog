// A review may outlive a local edit. Never discard it or partly accept a
// group. Use a temporary synthetic state to interrupt a review deterministically.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
const { path, call, state, portable, run, close } = await nativeWorkspace();
async function inject(conflicts) {
  const data = JSON.parse(await state());
  data.conflicts = conflicts;
  data.revision++;
  await writeFile(
    join(path, '.timeflow-local', 'state.json'),
    JSON.stringify(data),
  );
}
function command(ok, ...flags) {
  const r = run('conflicts', ...flags);
  assert.equal(r.status, ok ? 0 : 2, r.stderr);
  assert.match(r.stderr, /\[lifelog-cli\] native/);
  assert.doesNotMatch(r.stderr, /credential_read|workspace_(?:read|commit)\b/);
  const submits = (r.stderr.match(/workspace_record\b/g) ?? []).length;
  assert.equal(submits, ok && flags[0] === 'resolve' ? 1 : 0);
  return ok && JSON.parse(r.stdout);
}
const list = () => command(true, 'list');
const resolve = (id, side) => command(true, 'resolve', id, '--use', side);
const describe = (collection, entityId, local, remote, groupId) => ({
  id: collection + ':' + entityId,
  collection,
  entityId,
  groupId,
  local,
  remote,
  base: null,
});
try {
  call('init');
  const a = call(
    'add',
    '--from',
    '2024-12-31T23:50',
    '--to',
    '2024-12-31T23:55',
    '--text',
    'current',
  );
  const b = call(
    'add',
    '--from',
    '2025-01-01T00:10',
    '--to',
    '2025-01-01T00:20',
    '--text',
    'second',
  );
  const c = call(
    'add',
    '--from',
    '2025-02-03T00:10',
    '--to',
    '2025-02-03T00:20',
    '--text',
    'neighbour',
  );
  const initial = await portable();
  const group = 'entry-edit:' + a.id;
  const first = describe(
    'entries',
    a.id,
    { ...a, description: 'previous' },
    {
      ...a,
      description: 'incoming',
      startedAt: '2025-02-03T01:15:00.000Z',
      endedAt: '2025-02-03T01:20:00.000Z',
    },
    group,
  );
  const second = describe(
    'entries',
    b.id,
    b,
    { ...b, deletedAt: b.updatedAt },
    group,
  );
  const other = describe('entries', c.id, c, { ...c, description: 'other' });
  const category = initial.categories[0];
  const config = describe('categories', category.id, category, {
    ...category,
    name: 'Review',
  });
  await inject([first, second, other, config]);
  assert.equal(list().length, 4);
  const raw = await state();
  command(false, 'resolve', first.id, '--use', 'both');
  command(false, 'resolve', 'unknown', '--use', 'local');
  command(
    false,
    'resolve',
    first.id,
    '--use',
    'remote',
    '--backup',
    join(path, 'manifest.json'),
  );
  assert.equal(await state(), raw);
  assert.deepEqual(resolve(second.id, 'remote'), {
    status: 'review_required',
    resolved: null,
  });
  assert.deepEqual(await portable(), initial);
  const refreshed = list();
  assert.deepEqual(refreshed[0].previousLocal, [first.local]);
  assert.deepEqual(refreshed[0].local, a);
  assert.deepEqual(resolve(first.id, 'remote'), {
    status: 'resolved',
    resolved: first.id,
  });
  const moved = await portable();
  const pick = (id) => moved.entries.find((e) => e.id === id);
  assert.deepEqual(pick(a.id), first.remote);
  assert.deepEqual(pick(b.id), second.remote);
  assert.deepEqual(pick(c.id), c);
  assert.equal(list().length, 2);
  assert.deepEqual(resolve(other.id, 'local'), { resolved: other.id });
  assert.deepEqual(resolve(config.id, 'remote'), { resolved: config.id });
  assert.deepEqual(list(), []);
  assert.equal(
    (await portable()).categories.find((row) => row.id === category.id).name,
    'Review',
  );
  const outdated = { ...other, local: { ...c, description: 'old' } };
  await inject([outdated]);
  const stale = resolve(other.id, 'remote');
  assert.equal(stale.status, 'review_required');
  assert.ok(stale.message);
  assert.deepEqual(list()[0].previousLocal, [outdated.local]);
  resolve(other.id, 'remote');
  assert.equal(
    (await portable()).entries.find((v) => v.id === c.id).description,
    'other',
  );
  assert.deepEqual(list(), []);
  console.log(
    'Native review rechecked changes, retained prior candidates, moved whole groups and left neighbours intact',
  );
} finally {
  await close();
}
