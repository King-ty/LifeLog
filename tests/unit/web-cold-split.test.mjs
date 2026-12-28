import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory, IDBObjectStore, IDBKeyRange } from 'fake-indexeddb';
import { addEntry, clone, createWorkspace } from '../../lib/core.ts';
import { workspaceDirty } from '../../lib/browser-store.ts';

globalThis.IDBKeyRange = IDBKeyRange;
globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;

const DB_NAME = 'timeflow-workspaces-v1';

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function freshStore(name) {
  const factory = new IDBFactory();
  globalThis.indexedDB = factory;
  const store = await import(`../../lib/platform/web-store.ts?cold=${name}`);
  return { factory, store };
}

function seed(w, count, deviceId) {
  const base = Date.parse('2026-09-01T00:00:00.000Z');
  for (let i = 0; i < count; i++)
    addEntry(
      w,
      {
        startedAt: new Date(base + i * 3600_000).toISOString(),
        endedAt: new Date(base + i * 3600_000 + 1800_000).toISOString(),
        timeZone: 'Asia/Shanghai',
        description: `记录 ${i}`,
      },
      deviceId,
    );
}

void test('legacy inline record splits into hot and cold keys on the next write', async () => {
  const { factory, store } = await freshStore('split');
  const w = createWorkspace();
  seed(w, 5, 'legacy-device-0001');
  const legacy = {
    version: 1,
    revision: 2,
    deviceId: 'legacy-device-0001',
    workspace: w,
    remote: null,
    baseline: clone(w),
    baselineHead: 'head-1',
    conflicts: [],
    lastSyncedAt: null,
    flight: null,
    joinBackups: [
      {
        id: 'j1',
        createdAt: new Date().toISOString(),
        workspace: clone(w),
        baseline: null,
        targetWorkspaceId: w.manifest.workspaceId,
      },
    ],
  };
  const conn = await new Promise((resolve, reject) => {
    const r = factory.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('state');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const tx = conn.transaction('state', 'readwrite');
  tx.objectStore('state').put(legacy, 'active');
  await new Promise((r) => (tx.oncomplete = r));
  conn.close();

  await store.transact((s) => {
    s.workspace.entries[0].description = '拆分后修改';
  });

  const check = await new Promise((resolve, reject) => {
    const r = factory.open(DB_NAME, 2);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const ro = check.transaction('state', 'readonly').objectStore('state');
  const active = await req(ro.get('active'));
  assert.equal(
    'baseline' in active,
    false,
    'baseline must leave the hot record',
  );
  assert.equal('joinBackups' in active, false);
  assert.equal(active.hasBaseline, true);
  assert.equal(active.hasJoinBackups, true);
  const baseline = await req(ro.get('baseline'));
  assert.equal(baseline.kind, 'timeflow-base-v1');
  assert.deepEqual(baseline.originals, {});
  const originals = await req(
    ro.getAll(IDBKeyRange.bound(['merge-base'], ['merge-base', []])),
  );
  assert.equal(originals.length, 1);
  assert.equal(originals[0].original.description, '记录 0');
  const joins = JSON.parse(await req(ro.get('joinBackups')));
  assert.equal(joins.length, 1);
  check.close();

  const full = await store.readState();
  assert.equal(full.workspace.entries[0].description, '拆分后修改');
  assert.equal(full.baseline.entries[0].description, '记录 0');
  assert.equal(full.joinBackups.length, 1);
});

void test('ordinary writes skip the baseline body and keep workspaceDirty accurate', async () => {
  const { store } = await freshStore('skip');
  await store.transact((s) => {
    seed(s.workspace, 20, s.deviceId);
    s.baseline = clone(s.workspace);
    s.baselineHead = 'head-1';
  });
  // Drain the initial backup window so the next write is a plain hot write.
  const clean = await store.transact(() => {});
  assert.equal(workspaceDirty(clean), false);

  const keysRead = [];
  const desc = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, 'get');
  IDBObjectStore.prototype.get = function (key) {
    keysRead.push(key);
    return desc.value.call(this, key);
  };
  let updated;
  try {
    updated = await store.transact((s) => {
      s.workspace.entries[3].description = '日常修改';
      s.dirty = true;
    });
  } finally {
    Object.defineProperty(IDBObjectStore.prototype, 'get', desc);
  }
  assert.ok(
    !keysRead.includes('baseline'),
    `ordinary write must not read baseline, read: ${keysRead.join(',')}`,
  );
  assert.equal(workspaceDirty(updated), true);
  assert.throws(() => updated.baseline, /withBaseline/);

  const withBaseline = await store.readState();
  assert.equal(withBaseline.baseline.entries[3].description, '记录 3');
  assert.equal(withBaseline.workspace.entries[3].description, '日常修改');
});
