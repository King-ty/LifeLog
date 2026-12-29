// Opt-in capacity checks: node --expose-gc --experimental-strip-types scripts/verify-sync-capacity.mjs
// Up to 60,001 synthetic paths or 64 MiB + 1 byte. No network, credentials or persistent user storage.
import 'fake-indexeddb/auto';
import { createWorkspace, addEntry, toFiles } from '../lib/core.ts';
import {
  syncCapacityFromFiles,
  readSnapshot,
  blobOid,
  releaseSnapshotBodies,
  CACHE_BYTES,
  MAX_FILES,
  MAX_BYTES,
} from '../lib/github-snapshot.ts';
import { fileChangePlan } from '../lib/github-upload.ts';
import { getPlatform } from '../lib/platform/index.ts';
import { budgetedBodies } from '../lib/platform/sync-cache.ts';
import assert from 'node:assert/strict';
globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
globalThis.fetch = async () => assert.fail('no network');
const cache = getPlatform().syncCache;
const now = Date.UTC(2024, 1, 25);
let step = 0;
async function run(mode, delta) {
  const w = createWorkspace();
  const meta = Object.keys(toFiles(w)).length;
  const total = mode === 'files' ? MAX_FILES + delta : 244 + meta;
  // Fill the snapshot in controlled increments without any private fixture.
  const e = addEntry(
    w,
    {
      description: '',
      timeZone: 'UTC',
      startedAt: new Date(now - 60000).toISOString(),
      endedAt: new Date(now).toISOString(),
    },
    'synthetic',
  );
  w.entries = Array.from({ length: total - meta }, (_, i) => {
    const end = now - i * 600000;
    return {
      ...e,
      id: 'synth-entry-' + i,
      startedAt: new Date(end - 60000).toISOString(),
      endedAt: new Date(end).toISOString(),
    };
  });
  if (mode === 'bytes') {
    const remaining =
      MAX_BYTES + delta - syncCapacityFromFiles(toFiles(w)).bytes;
    const per = Math.floor(remaining / w.entries.length);
    w.entries.forEach(
      (r, i) =>
        (r.description = 'x'.repeat(
          per + Number(i < remaining % w.entries.length),
        )),
    );
  }
  const input = toFiles(w),
    cap = syncCapacityFromFiles(input);
  assert.equal(cap.files, total);
  if (mode === 'bytes') assert.equal(cap.bytes, MAX_BYTES + delta);
  assert(cap.nearLimit);
  assert.equal(cap.exceeded, delta > 0);
  if (delta > 0)
    assert.throws(
      () => fileChangePlan(null, w),
      (e) => e.code === 'sync.capacity',
    );
  const key = 'case' + ++step;
  const config = {
    provider: 'github',
    owner: 'synthetic',
    repo: 'test',
    branch: key,
  };
  const stats = {
    mode,
    delta,
    n: total,
    bytes: cap.bytes,
    reads: 0,
    requests: 0,
    group: 0,
    listing: 0,
  };
  const tree = [],
    table = new Map(),
    entries = Object.entries(input);
  for (let i = 0; i < entries.length; i += 64)
    for (const node of await Promise.all(
      entries.slice(i, i + 64).map(async ([path, body]) => {
        const sha = await blobOid(body);
        table.set(sha, body);
        return { path, type: 'blob', size: Buffer.byteLength(body), sha };
      }),
    ))
      tree.push(node);
  tree.push({ path: 'entries', type: 'tree', sha: key + 'entries' });
  const request = async (path, init) => {
    if (path.includes('/git/commits/')) return { tree: { sha: key + 'root' } };
    if (path.includes('/git/trees/')) {
      stats.listing++;
      return { truncated: false, tree };
    }
    if (path === '/graphql') {
      const query = JSON.parse(init.body).query;
      const result = {};
      for (const [, field, oid] of query.matchAll(
        /(b\d+): object\(oid: "([a-f0-9]+)"\)/g,
      )) {
        result[field] = { oid, text: table.get(oid), isTruncated: false };
        stats.reads++;
      }
      stats.requests++;
      stats.group = Math.max(stats.group, Object.keys(result).length);
      return { data: { repository: result } };
    }
    assert.fail('unexpected request');
  };
  const read = (prior) =>
    readSnapshot(config, request, key + 'head', async () => {}, prior);
  if (delta > 0) {
    await assert.rejects(read(), (err) => err?.code === 'sync.capacity');
    assert.equal(stats.reads, 0);
    if (mode === 'bytes') {
      // Some tree listings omit sizes. Count the bytes again after transport decoding.
      tree.forEach((n) => delete n.size);
      await assert.rejects(read(), (err) => err?.code === 'sync.capacity');
      stats.missingSizeRejected = true;
    }
    stats.rejected = true;
  } else {
    const out = await read();
    assert.equal(out.entries.length, w.entries.length);
    assert.equal(stats.reads, table.size);
    const actual = toFiles(out);
    assert(Object.keys(actual).every((p) => actual[p] === input[p]));
    assert.equal(Object.keys(actual).length, total);
    stats.cache = await cache.bodyBytes();
    assert(stats.cache > 0 && stats.cache <= CACHE_BYTES);
    assert(stats.group <= 40);
    // Eviction preserves the directory inventory. With a verified local baseline even an empty body cache can reuse every file.
    const prior = stats.reads;
    await releaseSnapshotBodies();
    assert.equal(await cache.bodyBytes(), 0);
    const again = await read({ head: key + 'head', workspace: out });
    const fresh = toFiles(again);
    assert.equal(Object.keys(fresh).length, total);
    assert(Object.keys(fresh).every((p) => fresh[p] === input[p]));
    stats.refetch = stats.reads - prior;
    assert.equal(stats.refetch, 0);
    assert.equal(stats.listing, 1);
    stats.afterClearEqual = true;
    await releaseSnapshotBodies();
  }
  console.log(JSON.stringify(stats));
}
for (const mode of ['files', 'bytes'])
  for (const delta of [-1, 0, 1]) {
    await run(mode, delta);
    global.gc?.();
  }
for (const diff of [-1, 0, 1]) {
  // Mixed encodings provide even and odd budget costs, including the 40-byte object ID.
  const n = CACHE_BYTES - 40 + diff;
  const chars =
    n % 2 === 0
      ? 'x'.repeat(n / 2)
      : '旧'.repeat(Math.floor(n / 3)) + 'X'.repeat(n % 3);
  const actual = Math.max(chars.length * 2, Buffer.byteLength(chars)) + 40;
  assert.equal(actual, CACHE_BYTES + diff);
  const blobs = [[await blobOid(chars), chars]];
  const allowed = budgetedBodies(blobs);
  assert.equal(allowed.length, diff <= 0 ? 1 : 0);
  await cache.write({ key: 'synthetic', blobs });
  const size = await cache.bodyBytes();
  console.log(
    JSON.stringify({
      mode: 'cache',
      actual,
      diff,
      accepted: allowed.length,
      size,
    }),
  );
  assert.equal(size, diff <= 0 ? actual : 0);
  await releaseSnapshotBodies();
}
console.log(
  JSON.stringify({
    passed: true,
    peakMiB: process.resourceUsage().maxRSS / 1024,
  }),
);
