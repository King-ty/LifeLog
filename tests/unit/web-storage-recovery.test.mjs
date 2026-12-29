import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory, forceCloseDatabase } from 'fake-indexeddb';
import { addNote } from '../../lib/notes.ts';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;

async function isolatedStore(name) {
  const factory = new IDBFactory();
  globalThis.indexedDB = factory;
  const store = await import(
    `../../lib/platform/web-store.ts?recovery=${name}`
  );
  return { factory, ...store };
}

void test('Web storage retries after asynchronous and synchronous database-open failures', async () => {
  for (const synchronous of [false, true]) {
    const store = await isolatedStore(`open-${synchronous}`);
    const open = store.factory.open.bind(store.factory);
    let attempts = 0;
    store.factory.open = (...args) => {
      attempts++;
      if (attempts !== 1) return open(...args);
      if (synchronous)
        throw new DOMException('Storage unavailable', 'SecurityError');
      const request = {};
      queueMicrotask(() => request.onerror());
      return request;
    };
    await assert.rejects(
      store.readState(),
      (error) => error.code === 'storage.open',
    );
    const saved = await store.readState();
    assert.ok(saved.workspace.manifest.workspaceId);
    assert.equal(attempts, 2);
    assert.equal(
      (await store.readState()).workspace.manifest.workspaceId,
      saved.workspace.manifest.workspaceId,
    );
    assert.equal(attempts, 2);
  }
});

void test('Web storage reopens an unexpectedly closed database without losing records', async () => {
  const store = await isolatedStore('closed');
  const open = store.factory.open.bind(store.factory);
  let connection;
  let opens = 0;
  store.factory.open = (...args) => {
    opens++;
    const request = open(...args);
    request.addEventListener('success', () => {
      connection = request.result;
    });
    return request;
  };
  await store.readState();
  const saved = await store.transact((state) => {
    addNote(
      state.workspace,
      '2026-09-19',
      'preserve after connection close',
      state.deviceId,
    );
  });
  forceCloseDatabase(connection);
  await new Promise((resolve) => setImmediate(resolve));
  const reopened = await store.readState();
  assert.deepEqual(reopened, saved);
  assert.equal(opens, 2);
  await store.transact((state) => {
    addNote(
      state.workspace,
      '2026-09-19',
      'saved after reopen',
      state.deviceId,
    );
  });
  assert.equal((await store.readState()).workspace.notes.length, 2);
});

void test('Web storage releases a connection for a requested database version change', async () => {
  const store = await isolatedStore('version-change');
  await store.readState();
  const deleted = store.factory.deleteDatabase('timeflow-workspaces-v1');
  await new Promise((resolve, reject) => {
    deleted.onsuccess = resolve;
    deleted.onerror = () => reject(deleted.error);
    deleted.onblocked = () =>
      reject(new Error('The app kept its old database connection open'));
  });
  // Simulates explicit site-data removal. The next access must open a new DB,
  // rather than trying to transact through the now-closed old connection.
  const recreated = await store.readState();
  assert.ok(recreated.workspace.manifest.workspaceId);
});
