import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readState,
  transact,
  mutateWorkspace,
  listLocalBackups,
  readLocalBackup,
  createLocalBackup,
  restoreBackupState,
} from '../../lib/browser-store.ts';
import { addTask, completeTask } from '../../lib/tasks.ts';
import { addNote } from '../../lib/notes.ts';
import { addPlan, setPlanOutcome } from '../../lib/plans.ts';
import { validateWorkspace } from '../../lib/core.ts';
globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
void test('browser snapshots are atomic, throttled, include every collection and restore with a fresh recovery copy', async () => {
  await readState();
  assert.equal((await listLocalBackups()).length, 0);
  await mutateWorkspace((w, s) => {
    addTask(
      w,
      {
        title: 'test',
        plannedDate: '2026-09-16',
        repeat: { frequency: 'daily', until: null },
        timeZone: 'UTC',
      },
      s.deviceId,
    );
    addNote(w, '2026-09-16', 'plain note', s.deviceId);
    const p = addPlan(
      w,
      {
        title: 'plan',
        schedule: {
          kind: 'all-day',
          startDate: '2026-09-16',
          endDate: '2026-09-17',
        },
      },
      s.deviceId,
    );
    setPlanOutcome(w, p.id, 'completed');
  });
  assert.equal((await listLocalBackups()).length, 1);
  await createLocalBackup();
  const saved = (await listLocalBackups())[0],
    raw = JSON.parse(await readLocalBackup(saved.id));
  assert.equal(raw.workspace.tasks.length, 1);
  assert.equal(raw.workspace.notes[0].text, 'plain note');
  assert.equal(raw.workspace.plans[0].outcome.status, 'completed');
  validateWorkspace(raw.workspace);
  await mutateWorkspace((w) =>
    completeTask(w, w.tasks[0].id, '2026-09-16T02:00Z'),
  );
  assert.equal((await listLocalBackups()).length, 2);
  await transact((s) => {
    s.remote = {
      provider: 'github',
      owner: 'test',
      repo: 'data',
      branch: 'main',
    };
  });
  await transact((s) => restoreBackupState(s, raw), { forceBackup: true });
  assert.equal((await readState()).workspace.tasks.length, 1);
  assert.equal((await readState()).remote, null);
  const items = await listLocalBackups();
  assert.equal(items.length, 3);
  assert.ok(
    (await Promise.all(items.map((i) => readLocalBackup(i.id)))).some(
      (r) => JSON.parse(r).workspace.tasks.length === 2,
    ),
  );
  const before = JSON.stringify(await readState());
  await assert.rejects(
    transact(
      (s) => {
        s.workspace.tasks = [];
        throw new Error('abort');
      },
      { forceBackup: true },
    ),
    /abort/,
  );
  assert.equal(JSON.stringify(await readState()), before);
  assert.equal((await listLocalBackups()).length, 3);
  await assert.rejects(readLocalBackup('../active'), /ID/);
});
void test('browser retention is bounded and simultaneous manual backups serialize', async () => {
  await Promise.all(Array.from({ length: 32 }, () => createLocalBackup()));
  const items = await listLocalBackups();
  assert.equal(items.length, 30);
  assert.equal(new Set(items.map((i) => i.id)).size, 30);
  for (const item of items)
    validateWorkspace(JSON.parse(await readLocalBackup(item.id)).workspace);
});
