import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  clone,
  uid,
  addEntry,
  updateEntry,
  mergeWorkspaces,
  workspaceFingerprint,
} from '../../lib/core.ts';
import {
  compactBase,
  expandBase,
  rememberOriginals,
  originalChanges,
  compactRecovery,
  expandRecovery,
} from '../../lib/merge-base.ts';

function add(w, description) {
  return addEntry(
    w,
    {
      startedAt: '2026-01-10T06:00:00Z',
      endedAt: '2026-01-10T06:30:00Z',
      timeZone: 'UTC',
      description,
    },
    uid(),
  );
}
function withEdit(w, id, changes) {
  const next = clone(w);
  updateEntry(next, id, changes);
  return next;
}
const unchanged = 'unchanged record must never be duplicated';
void test('a confirmed base reuses identical bodies and keeps precisely the first local preimage until acknowledgement', () => {
  const base = createWorkspace();
  const { id } = add(base, 'original');
  for (let i = 0; i < 50; i++) add(base, unchanged);
  const packed = compactBase(base, base);
  assert.deepEqual(packed.originals, {});
  assert.equal(packed.order, undefined);
  let current = clone(base);
  for (const description of ['draft A', 'draft B', 'draft C']) {
    const next = withEdit(current, id, { description });
    rememberOriginals(packed, originalChanges(next, current));
    current = next;
  }
  const prior = clone(current);
  const inserted = add(current, 'new');
  rememberOriginals(packed, originalChanges(current, prior));
  assert.equal(packed.originals['entries/' + inserted.id], null);
  assert.equal(packed.originals['entries/' + id].description, 'original');
  assert.ok(!JSON.stringify(packed).includes(unchanged));
  const restored = expandBase(current, JSON.parse(JSON.stringify(packed)));
  assert.deepEqual(restored, base);
  for (const patch of [
    { description: 'concurrent' },
    { deletedAt: '2026-02-01T00:00:00Z' },
    { categoryId: base.categories[1].id },
  ]) {
    const other = withEdit(base, id, patch);
    const actual = mergeWorkspaces(restored, current, other);
    const expected = mergeWorkspaces(base, current, other);
    assert.deepEqual(actual.workspace, expected.workspace);
    assert.equal(actual.conflicts.length, expected.conflicts.length);
    if (patch.deletedAt || patch.description)
      assert.ok(actual.conflicts.length);
  }
  assert.deepEqual(compactBase(current, current).originals, {});
});
void test('offline upload and a third edit survive reload without duplicating confirmed records or replacing a captured version', () => {
  const base = createWorkspace();
  const { id } = add(base, 'base');
  add(base, unchanged);
  const captured = withEdit(base, id, { description: 'captured' });
  const sent = clone(captured);
  add(sent, 'from another client');
  const current = withEdit(captured, id, { description: 'newer' });
  const flight = {
    batchId: uid(),
    expectedHead: 'old',
    captured,
    sent,
    upload: { completed: ['chunk'] },
  };
  const meta = { revision: 8, baseline: base, flight };
  compactRecovery(current, meta);
  assert.equal(meta.flight.sent.kind, 'timeflow-base-v1');
  assert.ok(!JSON.stringify(meta).includes(unchanged));
  assert.deepEqual(meta.pendingEntries, { [id]: 8 });
  const reopened = JSON.parse(JSON.stringify(meta));
  expandRecovery(current, reopened);
  assert.deepEqual(reopened.flight, flight);
  assert.deepEqual(reopened.baseline, base);
  const merged = mergeWorkspaces(
    reopened.flight.captured,
    current,
    reopened.flight.sent,
  );
  assert.equal(merged.conflicts.length, 0);
  assert.equal(
    merged.workspace.entries.find((e) => e.id === id).description,
    'newer',
  );
  assert.equal(merged.workspace.entries.length, 3);
  reopened.flight = null;
  reopened.baseline = merged.workspace;
  compactRecovery(merged.workspace, reopened);
  assert.deepEqual(reopened.baseline.originals, {});
  assert.equal(reopened.pendingEntries, undefined);
  const initial = { baseline: null, flight };
  compactRecovery(current, initial);
  expandRecovery(current, initial);
  assert.deepEqual(initial.flight, flight);
});
void test('damaged, missing, cross-workspace and partial baselines are never treated as a clean sync', () => {
  const base = createWorkspace();
  const { id } = add(base, 'before');
  const local = withEdit(base, id, { description: 'local' });
  const key = 'entries/' + id;
  const packed = compactBase(local, base);
  for (const invalid of [
    { ...packed, originals: {} },
    { ...packed, id: uid() },
    { ...packed, originals: { [key]: 1 } },
    {
      ...packed,
      originals: { [key]: { ...base.entries[0], description: 'damaged' } },
    },
  ])
    assert.throws(() => expandBase(local, invalid), {
      code: 'sync.baseInvalid',
    });
  assert.throws(() => compactBase({ ...local, entryWindow: {} }, base), {
    code: 'storage.incomplete',
  });
  assert.throws(() => expandBase({ ...local, entryWindow: {} }, packed), {
    code: 'storage.incomplete',
  });
  assert.deepEqual(expandBase(local, clone(base)), base);
});
void test('legacy collection order, removed rows, new ids, and preferences survive compaction', () => {
  const base = createWorkspace();
  for (let i = 0; i < 3; i++) add(base, 'source ' + i);
  const local = clone(base);
  local.entries.reverse();
  local.entries.splice(1, 1);
  add(local, 'new');
  local.categories.reverse();
  local.preferences = { ...local.preferences, extension: 'synthetic' };
  const packed = compactBase(local, base);
  const expanded = expandBase(local, packed);
  assert.deepEqual(expanded, base);
  assert.equal(workspaceFingerprint(expanded), workspaceFingerprint(base));
});

void test('Git enumeration order is immaterial, while omitted IDs and backup order survive', () => {
  const base = createWorkspace();
  for (let i = 0; i < 4; i++) add(base, 'history ' + i);
  const current = clone(base);
  current.entries.reverse();
  current.categories.reverse();
  const same = compactBase(current, base, undefined, 'by-id');
  assert.equal(same.order, undefined);
  assert.deepEqual(same.originals, {});
  assert.deepEqual(expandBase(current, same), current);
  assert.deepEqual(expandBase(current, compactBase(current, base)), base);
  const [missing] = current.entries.splice(1, 1);
  add(current, 'local only');
  const changed = compactBase(current, base, undefined, 'by-id');
  assert.deepEqual(changed.originals['entries/' + missing.id], missing);
  assert.deepEqual(
    changed.order.entries,
    base.entries.map((e) => e.id),
  );
  assert.deepEqual(expandBase(current, changed).entries, base.entries);
});
