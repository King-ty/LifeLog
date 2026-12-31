import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../../lib/local-state.ts';
import { addEntry, clone } from '../../lib/core.ts';
import { DAY_FEATURE } from '../../lib/entry-path.ts';
import {
  reviewWebUpgrade,
  workspaceDbName,
} from '../../lib/platform/web-upgrade.ts';
import { request, upgradeEntries } from '../../lib/platform/web-entries.ts';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
async function fixture(version = 1) {
  globalThis.indexedDB = new IDBFactory();
  const s = initialState();
  const {
    baseline: _baseline,
    joinBackups: _join,
    flight: _flight,
    ...raw
  } = s;
  const w = raw.workspace;
  for (const i of [1, 2])
    addEntry(
      w,
      {
        startedAt: '2026-06-0' + i + 'T22:00:00Z',
        endedAt: i === 1 ? '2026-06-02T01:00:00Z' : null,
        timeZone: 'Asia/Shanghai',
        description: 'sample ' + i,
      },
      raw.deviceId,
    );
  w.manifest.requiredFeatures = w.manifest.requiredFeatures.filter(
    (f) => f !== DAY_FEATURE,
  );
  delete w.templates;
  const base = clone(w);
  w.entries[0].description = 'offline';
  raw.remote = {
    provider: 'github',
    owner: 'example',
    repo: 'sample',
    branch: 'main',
  };
  raw.hasBaseline = true;
  raw.baselineHead = 'old';
  const open = indexedDB.open(workspaceDbName, version);
  open.onupgradeneeded = () => {
    if (version === 1) open.result.createObjectStore('state');
    else upgradeEntries(open.result, open.transaction);
    const state = open.transaction.objectStore('state');
    state.put(raw, 'active');
    state.put(base, 'baseline');
  };
  (await request(open)).close();
  return { raw, base };
}
async function read(key, version) {
  const db = await request(indexedDB.open(workspaceDbName, version));
  try {
    return await request(db.transaction('state').objectStore('state').get(key));
  } finally {
    db.close();
  }
}
void test('fresh browser review leaves no database behind', async () => {
  globalThis.indexedDB = new IDBFactory();
  assert.equal(await reviewWebUpgrade(), null);
  assert.deepEqual(await indexedDB.databases(), []);
});
for (const version of [1, 3])
  void test(
    'old web workspace stays readable until approval and converts once on schema ' +
      version,
    async () => {
      const { raw, base } = await fixture(version);
      const pending = await reviewWebUpgrade();
      assert.equal(pending.remote, true);
      assert.deepEqual(await read('active', version), raw);
      assert.deepEqual(await read('baseline', version), base);
      await pending.apply();
      const old = await read('before-entry-days-v1', 3);
      assert.deepEqual(old.header, raw);
      assert.deepEqual(old.baseline, base);
      assert.equal(await reviewWebUpgrade(), null);
      const store = await import(
        '../../lib/platform/web-store.ts?upgrade=' + version
      );
      const state = await store.readState();
      assert.deepEqual(state.workspace.entries, raw.workspace.entries);
      assert.deepEqual(state.baseline.entries, base.entries);
      assert.equal(state.autoSync, false);
      assert.equal(state.baselineHead, null);
      assert.ok(state.dirty);
      assert.ok(
        state.workspace.manifest.requiredFeatures.includes(DAY_FEATURE),
      );
      assert.equal(
        (await store.readRecordingView()).workspace.entries.some(
          (e) => !e.endedAt,
        ),
        true,
      );
    },
  );
void test('racing edits abort the schema change and require fresh approval', async () => {
  const { raw } = await fixture();
  const pending = await reviewWebUpgrade();
  const db = await request(indexedDB.open(workspaceDbName, 1));
  raw.revision++;
  await request(
    db
      .transaction('state', 'readwrite')
      .objectStore('state')
      .put(raw, 'active'),
  );
  db.close();
  await assert.rejects(pending.apply(), { code: 'migration.changed' });
  assert.deepEqual(await read('active', 1), raw);
  assert.equal(await read('before-entry-days-v1', 1), undefined);
  await (await reviewWebUpgrade()).apply();
  assert.equal(await reviewWebUpgrade(), null);
});

void test('an open old tab blocks the version change without queued approval after it closes', async () => {
  const { raw } = await fixture();
  const old = await request(indexedDB.open(workspaceDbName, 1));
  const review = await reviewWebUpgrade();
  await assert.rejects(review.apply(), { code: 'storage.busy' });
  old.close();
  assert.deepEqual(await read('active', 1), raw);
  assert.equal(await read('before-entry-days-v1', 1), undefined);
  await (await reviewWebUpgrade()).apply();
  assert.equal(await reviewWebUpgrade(), null);
});

void test('failed final IndexedDB write rolls back data, version, recovery copy and index changes as a unit', async (t) => {
  const { raw, base } = await fixture();
  const review = await reviewWebUpgrade();
  const put = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'put',
  ).value;
  const mock = t.mock.method(
    IDBObjectStore.prototype,
    'put',
    function (...args) {
      if (this.name === 'state' && args[1] === 'active')
        throw new DOMException('synthetic quota', 'QuotaExceededError');
      return Reflect.apply(put, this, args);
    },
  );
  await assert.rejects(review.apply(), { name: 'QuotaExceededError' });
  mock.mock.restore();
  assert.deepEqual(await read('active', 1), raw);
  assert.deepEqual(await read('baseline', 1), base);
  assert.equal(await read('before-entry-days-v1', 1), undefined);
  await (await reviewWebUpgrade()).apply();
  assert.deepEqual((await read('before-entry-days-v1', 3)).header, raw);
});

void test('pending transfers and mismatched merge bases preserve v1 and all original bodies', async () => {
  for (const problem of ['transfer', 'workspace']) {
    const { raw, base } = await fixture();
    const db = await request(indexedDB.open(workspaceDbName, 1));
    if (problem === 'transfer') raw.hasFlight = true;
    else
      base.manifest.workspaceId = initialState().workspace.manifest.workspaceId;
    const store = db.transaction('state', 'readwrite').objectStore('state');
    store.put(raw, 'active');
    await request(store.put(base, 'baseline'));
    db.close();
    await assert.rejects((await reviewWebUpgrade()).apply(), {
      code: problem === 'transfer' ? 'migration.pending' : 'sync.baseInvalid',
    });
    assert.deepEqual(await read('active', 1), raw);
    assert.deepEqual(await read('baseline', 1), base);
    assert.equal(await read('before-entry-days-v1', 1), undefined);
  }
});
