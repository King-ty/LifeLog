import 'fake-indexeddb/auto';
import { IDBObjectStore } from 'fake-indexeddb';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initialWindow,
  adjustedWindow,
  runLocal,
  batches,
  BATCH_BYTES,
} from '../../lib/sync-batches.ts';
import { WINDOW_KEY, saveWindow } from '../../lib/platform/sync-window.ts';
import { prepareDownload } from '../../lib/history-download.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import { blobOid } from '../../lib/github-snapshot.ts';
import { createWorkspace, toFiles } from '../../lib/core.ts';
globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;

void test('grow only on fast full local batches, shrink on long turns, ignore time between turns', async () => {
  assert.equal(initialWindow(0), 64);
  assert.equal(initialWindow(NaN), 64);
  assert.equal(await adjustedWindow(16, 16, 1), 18);
  assert.equal(await adjustedWindow(16, 15, 1), 16);
  assert.equal(await adjustedWindow(16, 16, 6), 16);
  assert.equal(await adjustedWindow(16, 16, 13), 8);
  assert.equal(await adjustedWindow(8, 8, 20), 8);
  assert.equal(await adjustedWindow(1024, 1024, 1), 1024);
  async function example(wait) {
    let clock = 0,
      pauses = 0;
    const writes = [];
    function* work() {
      for (let i = 0; i < 400; i++) {
        clock += 0.1;
        yield 100;
      }
      return 'done';
    }
    assert.equal(
      await runLocal(work(), {
        read: () => 8,
        write: (n) => writes.push(n),
        now: () => clock,
        pause: async () => {
          pauses++;
          clock += wait;
        },
      }),
      'done',
    );
    assert(pauses > 0);
    assert.equal(writes.length, 1);
    assert(writes[0] > 8);
    return writes[0];
  }
  assert.equal(await example(0), await example(60000));
  assert.deepEqual(
    [...batches([2, 2, 3, 6, 1, 1, 1], (n) => n, 2, 4)],
    [[2, 2], [3], [6], [1, 1], [1]],
  );
});

void test('one device hint can be removed without dropping verified resume data', async (t) => {
  const map = new Map();
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      setItem: (k, v) => map.set(k, v),
      getItem: (k) => map.get(k),
    },
  });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else delete globalThis.localStorage;
  });
  saveWindow(16);
  saveWindow(8);
  assert.deepEqual([...map], [[WINDOW_KEY, '8']]);
  assert.equal(initialWindow(), 8);
  assert(!JSON.stringify(toFiles(createWorkspace())).includes(WINDOW_KEY));
  const cache = getPlatform().syncCache;
  const rows = Array.from({ length: 22 }, (_, i) => [
    String(i).padStart(40, '0'),
    i === 8 ? 'y'.repeat(BATCH_BYTES) : 'x',
  ]);
  const key = 'synthetic-stage';
  assert.equal(await cache.stage(key, rows), true);
  const pages = [];
  for await (const page of cache.downloadPages(key)) pages.push(page);
  assert.deepEqual(
    pages.map((p) => p.length),
    [8, 1, 8, 5],
  );
  map.clear();
  assert.equal(initialWindow(), 64);
  assert.deepEqual(await cache.download(key), rows);
  await cache.finishDownload(key);
});

void test('a failed durable checkpoint never advances a download report, even on forced flush', async (t) => {
  const key = 'synthetic-quota',
    cache = getPlatform().syncCache;
  const bodies = ['{}', '{"id":"entry"}', '{"id":"later"}'];
  const files = await Promise.all(
    bodies.map(async (body, i) => ({
      sha: await blobOid(body),
      path: 'entries/2016/01/' + i + '.json',
    })),
  );
  const log = [];
  const job = await prepareDownload(
    key,
    'head',
    files,
    new Map(),
    blobOid,
    async (p) => {
      log.push(p.downloaded);
    },
  );
  await job.flush([[files[0].sha, bodies[0]]], true);
  assert.deepEqual(log, [1]);
  const put = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'put',
  ).value;
  t.mock.method(IDBObjectStore.prototype, 'put', function (value, k) {
    if (k?.[0] === 'download') {
      this.transaction.abort();
      throw new Error('storage full');
    }
    return put.call(this, value, k);
  });
  await job.flush([[files[1].sha, bodies[1]]], true);
  await job.flush([], true);
  assert.deepEqual(log, [1]);
  assert.deepEqual(await cache.download(key), [[files[0].sha, bodies[0]]]);
  await cache.finishDownload(key);
});
