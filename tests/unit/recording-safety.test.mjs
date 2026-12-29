import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../../lib/browser-store.ts';
import {
  addEntry,
  updateEntry,
  validateWorkspace,
  clone,
  dateKey,
} from '../../lib/core.ts';
import * as clock from '../../lib/entry-time.ts';
import { addNote } from '../../lib/notes.ts';
import { readBackupImport, MAX_IMPORT_BYTES } from '../../lib/backup-import.ts';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
const at = Date.parse('2026-05-01T00:00Z');
const iso = (s) => new Date(at + 1000 * s).toISOString();

void test('stored times stay readable after a clock rollback, edits still validate and a broken interval is rejected', (t) => {
  t.mock.method(Date, 'now', () => at);
  for (const delta of [59, 60, 61, 300]) {
    const s = store.initialState(),
      w = s.workspace;
    const e = addEntry(
      w,
      { startedAt: iso(-90), endedAt: iso(0), timeZone: 'UTC' },
      s.deviceId,
    );
    e.endedAt = iso(delta);
    assert.doesNotThrow(() => validateWorkspace(w));
    assert.equal(
      store.parseBackup(store.backup(s)).workspace.entries[0].endedAt,
      iso(delta),
    );
    if (delta > 60) {
      assert.throws(
        () => updateEntry(w, e.id, { endedAt: iso(delta + 1) }),
        /未来/,
      );
      assert.throws(
        () =>
          addEntry(
            w,
            { startedAt: iso(delta), endedAt: null, timeZone: 'UTC' },
            s.deviceId,
          ),
        /未来/,
      );
    }
    assert.equal(clock.clockAhead(e, at), delta > 60);
    updateEntry(w, e.id, { startedAt: iso(-120), endedAt: iso(-20) });
    assert.equal(clock.clockAhead(w.entries[0], at), false);
    const broken = clone(w);
    broken.entries[0].endedAt = iso(-140);
    assert.throws(() => validateWorkspace(broken), /结束时间/);
  }
});

void test('following today survives midnight, waking and a zone change, a pinned day stays put', () => {
  const initial = dateKey(at - 240000, 'UTC'),
    next = dateKey(at + 120000, 'UTC');
  assert.equal(clock.selectedDay(null, initial), '2026-04-30');
  assert.equal(clock.selectedDay(null, next), '2026-05-01');
  assert.equal(clock.selectedDay(initial, next), initial);
  assert.equal(
    clock.selectedDay(null, dateKey(at + 120000, 'America/New_York')),
    initial,
  );
  assert.equal(
    clock.selectedDay(initial, dateKey(at + 86400000, 'Asia/Shanghai')),
    initial,
  );
});

void test('after sync an offline edit exports a single consistent snapshot, including in-flight and recovery data', async () => {
  const original = await store.readState();
  assert.deepEqual((await store.exportBackup()).workspace, original.workspace);
  await store.transact((s) => {
    addNote(s.workspace, '2026-04-30', 'synced', s.deviceId);
    s.remote = {
      provider: 'github',
      owner: 'example',
      repo: 'log',
      branch: 'main',
    };
    s.baseline = clone(s.workspace);
    s.baselineHead = 'test-head';
    s.joinBackups = [
      {
        id: 'before-join',
        createdAt: iso(0),
        workspace: original.workspace,
        baseline: null,
        targetWorkspaceId: s.workspace.manifest.workspaceId,
      },
    ];
  });
  for (const uploading of [false, true]) {
    if (uploading)
      await store.transact((s) => {
        s.flight = {
          batchId: 'upload-test',
          expectedHead: s.baselineHead,
          captured: clone(s.workspace),
          sent: clone(s.workspace),
        };
      });
    const latest = await store.mutateWorkspace((w) => {
      w.notes[0].text += ' offline';
    });
    const exported = await store.exportBackup();
    assert.equal(
      exported.workspace.notes[0].text,
      latest.workspace.notes[0].text,
    );
    assert.equal(exported.recovery.baseline.notes[0].text, 'synced');
    assert.equal(exported.recovery.joinBackups[0].id, 'before-join');
    assert.equal(!!exported.recovery.flight, uploading);
    const restored = store.initialState();
    store.restoreBackupState(restored, JSON.parse(JSON.stringify(exported)));
    assert.deepEqual(restored.workspace, latest.workspace);
    assert.equal(restored.remote, null);
    assert.equal(
      (await store.exportBackup(original)).workspace.notes.length,
      0,
    );
  }
});

void test('import checks the exact size boundary without replacing existing data on failure', async () => {
  const before = await store.readState();
  const text = async () => JSON.stringify(store.backup(before));
  for (const size of [MAX_IMPORT_BYTES - 1, MAX_IMPORT_BYTES])
    assert.deepEqual(
      (await readBackupImport({ size, text })).workspace,
      before.workspace,
    );
  await assert.rejects(readBackupImport({ size: MAX_IMPORT_BYTES + 1, text }), {
    code: 'file.importTooLarge',
  });
  assert.deepEqual(await store.readState(), before);
});
