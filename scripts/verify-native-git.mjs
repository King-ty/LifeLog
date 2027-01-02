// node --experimental-strip-types scripts/verify-native-git.mjs
// Real Git smart HTTP on loopback, synthetic JSON and an in-memory browser DB.
import './test-core.mjs';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import {
  addEntry,
  createWorkspace,
  clone,
  ensureTags,
  toFiles,
  uid,
} from '../lib/core.ts';
import {
  initialState,
  mutateWorkspace,
  readState,
  transact,
  workspaceDirty,
} from '../lib/browser-store.ts';
import { getPlatform } from '../lib/platform/index.ts';
import { createNativeGit } from '../lib/platform/native-git.ts';
import { clearSyncCaches, syncCacheBytes } from '../lib/github-snapshot.ts';
import { gitLoopback } from '../tests/fixtures/git-loopback.mjs';
import { installWebLocks, config } from '../tests/fixtures/github-server.mjs';
import { syncGithub } from '../tests/fixtures/approved-sync.mjs';

installWebLocks();
const platform = getPlatform();
assert.equal(platform.git, undefined);
const server = await gitLoopback();
const { stats, head, git, publish } = server;
const worker = spawn(
  'cargo',
  [
    'test',
    '--manifest-path',
    'native/git-cache/Cargo.toml',
    '--locked',
    '--lib',
    'tests::bridge',
    '--',
    '--ignored',
    '--exact',
    '--nocapture',
  ],
  {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, LIFELOG_TEST_HTTP_PORT: String(server.port) },
  },
);
const closed = once(worker, 'close');
const waiting = [];
const lines = createInterface({ input: worker.stdout });
lines.on('line', (line) => {
  const pos = line.indexOf('REPLY ');
  if (pos === -1) return;
  const response = JSON.parse(line.slice(pos + 6));
  const { resolve, reject } = waiting.shift();
  if (response.failure) reject(new Error(response.failure));
  else resolve(response.data);
});
lines.on('close', () => {
  for (const item of waiting.splice(0))
    item.reject(new Error('Git worker stopped'));
});
const ops = [];
let beforePush,
  unreachable = false;
const gitClient = createNativeGit(async (name, { operation }) => {
  assert.equal(name, 'git_cache');
  const { command } = operation;
  if (command.op === 'fetch' && unreachable)
    throw new Error('transport offline');
  if (command.op === 'push' && beforePush) {
    beforePush();
    beforePush = undefined;
  }
  const result = await new Promise((resolve, reject) => {
    waiting.push({ resolve, reject });
    worker.stdin.write(JSON.stringify(operation) + '\n');
  });
  ops.push({
    op: command.op,
    ...(command.op === 'fetch' ? result : {}),
    count: command.oids?.length,
    offset: command.offset,
    status: result?.status,
  });
  return result;
});
function add(w, description, day = 0) {
  const stamp = Date.UTC(2023, 0, 1 + day, 9);
  addEntry(
    w,
    {
      startedAt: new Date(stamp).toISOString(),
      endedAt: new Date(stamp + 3600000).toISOString(),
      timeZone: 'UTC',
      description,
      categoryId: w.categories[0].id,
      tags: [],
    },
    uid(),
  );
}
const record = (text) => mutateWorkspace((w) => add(w, text));
const sync = () => syncGithub('synthetic');
async function reset(state) {
  await transact((s) => {
    for (const k of Object.keys(s)) delete s[k];
    Object.assign(s, clone(state));
  });
}
async function assertSynced(...expected) {
  const local = await readState();
  assert.equal(local.flight, null);
  assert.equal(workspaceDirty(local), false);
  assert.equal(local.baselineHead, head());
  assert.deepEqual(
    local.workspace.entries
      .map((e) => e.description)
      .sort((a, b) => a.localeCompare(b)),
    expected.sort((a, b) => a.localeCompare(b)),
  );
  const files = toFiles(local.workspace);
  assert.equal(git('show', 'main:README.md'), 'unrelated');
  assert.equal(
    git('ls-tree', '-r', '--name-only', 'main').split('\n').length,
    Object.keys(files).length + 1,
  );
  for (const [name, content] of Object.entries(files))
    assert.equal(git('show', 'main:' + name), content.trim());
}

try {
  const seed = createWorkspace();
  add(seed, 'seed');
  const first = publish(null, { 'README.md': 'unrelated' }, 'first');
  publish(first, toFiles(seed), 'seed');
  globalThis.fetch = server.api;
  const initial = { ...initialState(), workspace: seed, remote: config };
  await reset(initial);
  platform.git = gitClient;
  stats.challenge = 'x-access-token';
  await sync();
  const cold = ops.find((x) => x.op === 'fetch');
  assert.ok(cold?.shallow && !cold.parentPresent);
  assert.equal(stats.reads, 0);
  assert.ok(ops.some((x) => x.op === 'blobs'));
  await record('native');
  await sync();
  await assertSynced('seed', 'native');
  assert.equal(stats.receive, 1);
  assert.equal(stats.mutations, 0);
  assert.equal(stats.reads, 0);
  console.log(
    'PASS shallow clone, no previous commit, Git-only data read / write',
  );
  const device = await readState();
  delete platform.git;
  await reset(initial);
  await sync();
  await record('web');
  await sync();
  await assertSynced('seed', 'native', 'web');
  assert.equal(stats.mutations, 1);
  platform.git = gitClient;
  await reset(device);
  const previous = stats.reads;
  ops.length = 0;
  await sync();
  await assertSynced('seed', 'native', 'web');
  assert.equal(stats.reads, previous);
  assert.equal(
    ops.reduce((n, x) => n + (x.count ?? 0), 0),
    1,
  );
  console.log('PASS installed → Web API → installed, one changed blob');
  // The competing writer starts from the published version, which also
  // contains the Web edit on this same day.
  const shared = (await readState()).workspace;
  await record('local');
  beforePush = () => {
    const remote = clone(shared);
    add(remote, 'remote');
    const before = toFiles(shared);
    const additions = Object.entries(toFiles(remote)).filter(
      ([name, text]) => text !== before[name],
    );
    assert.equal(additions.length, 1);
    publish(head(), Object.fromEntries(additions), 'concurrent');
  };
  await sync();
  const expected = ['seed', 'native', 'web', 'remote', 'local'];
  await assertSynced(...expected);
  assert.equal(stats.mutations, 1);
  console.log('PASS competing writer retained by three-way merge');
  stats.drop = true;
  await record('accepted');
  await assert.rejects(
    sync(),
    (error) => error.code === 'sync.publishUncertain',
  );
  const pending = await readState();
  const marker = 'TimeFlow-Batch: ' + pending.flight.batchId;
  assert.ok(git('log', '-1', '--format=%B').includes(marker));
  assert.equal(stats.mutations, 1);
  await record('offline');
  const size = await syncCacheBytes();
  assert.ok(size > 0);
  assert.equal(await clearSyncCaches(), size);
  assert.equal(await syncCacheBytes(), 0);
  const retained = await readState();
  assert.deepEqual(retained.flight, pending.flight);
  assert.deepEqual(retained.baseline, pending.baseline);
  assert.ok(
    retained.workspace.entries.some((e) => e.description === 'offline'),
  );
  ops.length = 0;
  await sync();
  const renewed = ops.find((x) => x.op === 'fetch');
  assert.ok(renewed.shallow && !renewed.parentPresent);
  expected.push('accepted', 'offline');
  await assertSynced(...expected);
  assert.equal(git('log', '--format=%B').split(marker).length, 2);
  assert.equal(stats.mutations, 1);
  console.log(
    'PASS lost acknowledgement, pending changes preserved after clear, re-clone, no duplicate',
  );
  // The fresh shallow tip now belongs to a second device. Recovery needs the
  // stored parent ID even when the parent object is absent from the cache.
  stats.drop = true;
  await record('before-peer');
  await assert.rejects(sync(), (e) => e.code === 'sync.publishUncertain');
  const missing = (await readState()).flight;
  const accepted = head();
  const peer = clone(missing.sent);
  const originalFiles = toFiles(missing.sent);
  add(peer, 'after-peer');
  const peerFiles = Object.fromEntries(
    Object.entries(toFiles(peer)).filter(
      ([p, text]) => text !== originalFiles[p],
    ),
  );
  assert.equal(Object.keys(peerFiles).length, 1);
  const latest = publish(accepted, peerFiles, 'another device');
  const pushes = stats.receive;
  await clearSyncCaches();
  ops.length = 0;
  // A failed lookup must preserve the flight and leave the remote untouched.
  let lookups = 0;
  globalThis.fetch = (url, init) => {
    if (new URL(url).pathname.endsWith('/git/commits/' + accepted)) {
      lookups++;
      return Response.json({}, { status: 503 });
    }
    return server.api(url, init);
  };
  try {
    await assert.rejects(
      sync(),
      (e) => e.code === 'sync.http' && e.kind === 'retry',
    );
  } finally {
    globalThis.fetch = server.api;
  }
  assert.ok(lookups > 0);
  assert.deepEqual((await readState()).flight, missing);
  assert.equal(stats.receive, pushes);
  assert.equal(head(), latest);
  const refetched = ops.find((x) => x.op === 'fetch');
  assert.ok(refetched.shallow && !refetched.parentPresent);
  assert.equal(refetched.parentCount, 1);
  await sync();
  assert.equal(head(), latest);
  assert.equal(stats.receive, pushes);
  assert.equal(stats.mutations, 1);
  expected.push('before-peer', 'after-peer');
  await assertSynced(...expected);
  console.log(
    'PASS missing receipt below a new shallow tip, no duplicate push',
  );
  unreachable = true;
  await record('fallback');
  await sync();
  await assertSynced(...expected, 'fallback');
  assert.equal(stats.mutations, 2);
  console.log('PASS preflight fallback to API');
  unreachable = false;
  const oldCount = stats.receive;
  stats.drop = true;
  await mutateWorkspace((w) => {
    for (let i = 0; i < 107; i++) add(w, 'github-' + i, 1 + i);
    // Day directories have at most 31 children. Exercise Git's per-tree
    // 512-item cursor in a collection that still stores one file per ID.
    ensureTags(
      w,
      Array.from({ length: 513 }, (_, i) => 'page-' + i),
    );
  });
  await assert.rejects(sync(), (e) => e.code === 'sync.publishUncertain');
  const large = (await readState()).flight;
  assert.ok(large && !large.upload);
  await sync();
  assert.equal((await readState()).flight, null);
  assert.equal(stats.receive, oldCount + 1);
  assert.equal(stats.mutations, 2);
  console.log(
    'PASS lost receipt from multi-page GitHub push avoids API staging',
  );
  await clearSyncCaches();
  stats.challenge = 'example';
  const gitee = { ...initial, remote: { ...config, provider: 'gitee' } };
  await reset(gitee);
  await sync();
  const probes = stats.probes;
  const count = stats.receive;
  ops.length = 0;
  await mutateWorkspace((w) => {
    for (let i = 0; i < 521; i++) add(w, 'part-' + i, 108 + i);
    // Change the folder OID so the next fetch must page it even when the
    // old tree inventory survived local blob eviction.
    ensureTags(w, ['next-page']);
  });
  await sync();
  assert.equal(stats.receive, count + 1);
  assert.ok(stats.probes > probes);
  assert.equal(ops.filter((c) => c.op === 'stage').length, 6);
  const full = await readState();
  assert.equal(full.flight, null);
  assert.equal(full.workspace.tags.length, 514);
  assert.equal(full.baselineHead, head());
  assert.equal(full.workspace.entries.length, expected.length + 1 + 107 + 521);
  await clearSyncCaches();
  await reset(gitee);
  await sync();
  assert.deepEqual(
    toFiles((await readState()).workspace),
    toFiles(full.workspace),
  );
  assert.ok(ops.some((c) => c.op === 'tree' && c.offset === 512));
  assert.equal(stats.receive, count + 1);
  console.log(
    'PASS Gitee credential challenge, six stages, one push, paged re-clone',
  );
  const largeHistory = clone(full.workspace);
  const seedRow = largeHistory.entries[0];
  for (let i = 0; i < 2100; i++) {
    const time = Date.UTC(2012, 0, 1) + i * 2880000;
    largeHistory.entries.push({
      ...seedRow,
      id: uid(),
      startedAt: new Date(time).toISOString(),
      endedAt: new Date(time + 60000).toISOString(),
      description: 'paged-' + i,
    });
  }
  const files = toFiles(largeHistory);
  publish(
    head(),
    Object.fromEntries(
      Object.entries(files).filter(([path]) =>
        path.startsWith('entries/2012/'),
      ),
    ),
    'paged history',
  );
  await clearSyncCaches();
  await reset({ ...initialState(), remote: gitee.remote });
  ops.length = 0;
  const restored = await sync();
  assert.equal(
    restored.workspace.entryWindow.total,
    largeHistory.entries.length,
  );
  assert.ok(ops.some((c) => c.op === 'fetch'));
  assert.equal(stats.receive, count + 1);
  assert.deepEqual(toFiles((await readState()).workspace), files);
  console.log(
    'PASS native Git initial download installs paged history without publishing',
  );
} finally {
  worker.stdin.end();
  await server.close();
  assert.equal((await closed)[0], 0);
}
