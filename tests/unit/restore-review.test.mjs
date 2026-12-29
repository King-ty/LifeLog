import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  clone,
  createWorkspace,
  updateEntry,
  workspaceFingerprint,
} from '../../lib/core.ts';
import { addNote } from '../../lib/notes.ts';
import {
  backup,
  listLocalBackups,
  mutateWorkspace,
  parseBackup,
  readLocalBackup,
  readState,
} from '../../lib/browser-store.ts';
import { previewRestore, applyRestore } from '../../lib/restore-workspace.ts';
import {
  guardRestore,
  restoreDifferences,
  restoreKind,
} from '../../lib/restore-review.ts';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
function add(w, n) {
  return addEntry(
    w,
    {
      description: 'after ' + n,
      startedAt: '2020-01-01T0' + n + ':00:00Z',
      endedAt: '2020-01-01T0' + n + ':10:00Z',
      timeZone: 'UTC',
    },
    'fixture',
  );
}

void test('restore compares by ID, including resurrected and newly removed rows and preferences, ignoring order and update-only changes', () => {
  const before = createWorkspace();
  const a = add(before, 1),
    b = add(before, 2);
  updateEntry(before, b.id, { deletedAt: '2020-01-02T00:00:00Z' });
  const after = clone(before);
  after.entries.reverse();
  after.entries[0].updatedAt = '2021-01-01T00:00:00Z';
  assert.equal(restoreDifferences(before, after).changes.length, 0);
  updateEntry(after, a.id, { deletedAt: '2020-01-02T00:00:00Z' });
  updateEntry(after, b.id, { deletedAt: null });
  after.preferences.timezoneMode = 'fixed';
  const diff = restoreDifferences(before, after);
  assert.deepEqual(diff.counts, { added: 1, removed: 1, changed: 1 });
  assert.equal(
    restoreKind(diff.changes.find((c) => c.entityId === a.id)),
    'removed',
  );
  assert.equal(
    restoreKind(diff.changes.find((c) => c.entityId === b.id)),
    'added',
  );
  assert.equal(diff.otherWorkspace, false);
  assert.ok(restoreDifferences(before, createWorkspace()).otherWorkspace);
});

void test('preview is read-only, failed exports, interrupted safety copies and new local edits cannot replace data', async (t) => {
  await readState();
  await mutateWorkspace((w, s) =>
    addNote(w, '2026-01-01', 'saved', s.deviceId),
  );
  const parsed = parseBackup(backup(await readState()));
  await mutateWorkspace((w) => {
    w.notes[0].text = 'edited';
    for (const n of [1, 2, 3]) add(w, n);
  });
  const original = await readState();
  const initial = await listLocalBackups();
  const review = await previewRestore(parsed, true);
  assert.deepEqual(review.counts, { added: 0, changed: 1, removed: 3 });
  assert.equal(
    review.changes.find((c) => c.collection === 'notes').remote.text,
    'saved',
  );
  assert.deepEqual(await listLocalBackups(), initial);
  const external = clone(original);
  external.workspace.notes[0].text = 'other editor';
  assert.throws(() => guardRestore(original, external), {
    code: 'backup.staleReview',
  });
  assert.throws(
    () => guardRestore(original, { ...original, syncOwner: 'ongoing' }),
    { code: 'sync.busy' },
  );
  await assert.rejects(
    applyRestore(review, async () => {
      throw new Error('cancelled file chooser');
    }),
    /cancelled/,
  );
  assert.deepEqual(await readState(), original);
  const target = IDBObjectStore.prototype;
  const put = Object.getOwnPropertyDescriptor(target, 'put').value;
  const mocked = t.mock.method(target, 'put', function (...args) {
    const key = args[1];
    if (typeof key === 'string' && key.startsWith('backup:')) {
      this.transaction.abort();
      throw new Error('synthetic interrupted protective backup');
    }
    return put.apply(this, args);
  });
  await assert.rejects(applyRestore(review, async () => {}));
  mocked.mock.restore();
  assert.deepEqual(await readState(), original);
  assert.deepEqual(await listLocalBackups(), initial);
  await assert.rejects(
    applyRestore(review, async (data) => {
      assert.equal(JSON.parse(data).workspace.entries.length, 3);
      await mutateWorkspace((w) => add(w, 4));
    }),
    { code: 'backup.staleReview' },
  );
  assert.equal((await readState()).workspace.entries.length, 4);
  const next = await previewRestore(parsed, false);
  const result = await applyRestore(next, () =>
    assert.fail('local recovery must not require a file picker'),
  );
  assert.equal(
    workspaceFingerprint(result.workspace),
    workspaceFingerprint(parsed.workspace),
  );
  const recent = (await listLocalBackups())[0];
  assert.equal(
    JSON.parse(await readLocalBackup(recent.id)).workspace.entries.length,
    4,
  );
});
