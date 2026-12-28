import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  clone,
  mergeWorkspaces,
  rangeBounds,
  toFiles,
  updateEntry,
  workspaceFingerprint,
} from '../../lib/core.ts';
import { backup, initialState } from '../../lib/browser-store.ts';
import { request } from '../../lib/platform/web-entries.ts';
import { mixedWorkspace } from '../../scripts/fixtures/mixed-workspace.mjs';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
const DB = 'timeflow-workspaces-v1';
const now = Date.parse('2026-09-05T08:00:00Z');
const at = (delta) => new Date(now + delta).toISOString();
const fresh = async (t, name) => {
  globalThis.indexedDB = new IDBFactory();
  t.mock.method(Date, 'now', () => now);
  return import('../../lib/platform/web-store.ts?delta=' + name);
};
const readPending = async () => {
  const db = await request(indexedDB.open(DB));
  try {
    return await request(
      db.transaction('pending').objectStore('pending').getAllKeys(),
    );
  } finally {
    db.close();
  }
};
void test('mixed v1 hot and cold data remains readable after interrupted conversion; the next write migrates unchanged entries too', async (t) => {
  const store = await fresh(t, 'upgrade');
  const opening = indexedDB.open(DB, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('state');
  const db = await request(opening);
  const s = initialState();
  s.workspace = mixedWorkspace(100);
  const { baseline: _baseline, flight: _flight, ...active } = s;
  const tx = db.transaction('state', 'readwrite');
  tx.objectStore('state').put({ ...active, hasBaseline: true }, 'active');
  await request(tx.objectStore('state').put(s.workspace, 'baseline'));
  db.close();
  const put = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'put',
  ).value;
  const injection = t.mock.method(
    IDBObjectStore.prototype,
    'put',
    function (...args) {
      if (this.name === 'entries' && args[0].position === 5)
        throw Error('interrupted');
      return put.apply(this, args);
    },
  );
  await assert.rejects(
    store.transact((s) => s.revision++),
    /interrupted/,
  );
  injection.mock.restore();
  const read = await store.readState();
  assert.equal(read.revision, 0);
  assert.deepEqual(read.workspace, s.workspace);
  assert.deepEqual(await store.listLocalBackups(), []);
  await store.transact((s) => s.revision++);
  const after = await store.readState();
  assert.deepEqual(after.workspace, s.workspace);
  assert.deepEqual(after.baseline, s.workspace);
  assert.equal(after.revision, 1);
});

void test('range index intersects open, multi-month, DST and year boundaries before and after rebuild', async (t) => {
  const store = await fresh(t, 'range');
  const cases = [
    ['2025-03-09', 'America/New_York', 23],
    ['2025-11-02', 'America/New_York', 25],
    ['2026-01-01', 'Asia/Shanghai', 24],
  ];
  const s = await store.transact((s) => {
    const add = (start, end) =>
      addEntry(
        s.workspace,
        {
          startedAt: new Date(start).toISOString(),
          endedAt: end === null ? null : new Date(end).toISOString(),
          timeZone: 'UTC',
        },
        s.deviceId,
      );
    for (const [date, zone, hours] of cases) {
      const { start, end } = rangeBounds(date, date, zone);
      assert.equal(end - start, hours * 3600000);
      add(start - 120 * 86400000, start + 120000);
      add(start - 60000, start);
      add(end, end + 60000);
      add(start, end);
      const deleted = add(start + 1000, start + 60000);
      updateEntry(s.workspace, deleted.id, { deletedAt: at(0) });
    }
    add('2000-01-01', '2026-05-01');
    add('2025-01-01', null);
  });
  const verify = async () => {
    for (const [date, zone] of cases) {
      const range = rangeBounds(date, date, zone);
      const result = await store.entriesInRange(range);
      const seconds = (e) => [
        e.id,
        (Math.min(range.end, e.endedAt ? Date.parse(e.endedAt) : now) -
          Math.max(range.start, Date.parse(e.startedAt))) /
          1000,
      ];
      assert.deepEqual(
        result.map(seconds),
        s.workspace.entries
          .filter((e) => !e.deletedAt)
          .map(seconds)
          .filter(([, length]) => length > 0),
      );
    }
  };
  await verify();
  const pending = await readPending();
  const db = await request(indexedDB.open(DB));
  const tx = db.transaction(['state', 'entries'], 'readwrite');
  const header = await request(tx.objectStore('state').get('active'));
  header.storage.index = 0;
  tx.objectStore('state').put(header, 'active');
  for (const row of await request(tx.objectStore('entries').getAll()))
    tx.objectStore('entries').put({ ...row, months: [], end: 0 });
  db.close();
  await verify();
  await store.rebuildEntryIndex();
  await verify();
  assert.equal(
    workspaceFingerprint((await store.readState()).workspace),
    workspaceFingerprint(s.workspace),
  );
  assert.deepEqual(await readPending(), pending);
});

void test('partial views never become a backup, upload tree or merge base', async (t) => {
  const store = await fresh(t, 'guard');
  const full = await store.transact((s) => {
    s.workspace = mixedWorkspace(100);
  });
  const prior = await store.readRecordingView();
  assert.equal(
    prior.workspace.entryWindow.total,
    full.workspace.entries.length,
  );
  assert.throws(() => backup(prior), { code: 'storage.incomplete' });
  assert.throws(() => toFiles(prior.workspace), { code: 'storage.incomplete' });
  assert.throws(
    () =>
      mergeWorkspaces(prior.workspace, full.workspace, clone(full.workspace)),
    { code: 'storage.incomplete' },
  );
});
