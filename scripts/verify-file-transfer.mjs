// The Rust example only accepts an isolated temporary workspace. It never
// resolves the user's application data directory or the user's Git remote.
import './test-core.mjs';
import 'fake-indexeddb/auto';
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import { createWriteStream, openAsBlob } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { once } from 'node:events';
import {
  installWebLocks,
  server,
  config,
} from '../tests/fixtures/github-server.mjs';
import { syncGithub } from '../tests/fixtures/approved-sync.mjs';
import { getPlatform } from '../lib/platform/index.ts';
import { createNativeStore } from '../lib/platform/native-store.ts';
import { addEntry } from '../lib/core.ts';
import { initialState } from '../lib/local-state.ts';
import { previewArchive } from '../lib/bulk-restore.ts';
import { applyRestore } from '../lib/restore-workspace.ts';
import { writeArchive } from '../lib/archive-backup.ts';

installWebLocks();
const binary = process.argv[2];
const count = Number(process.argv[3] || 10000);
assert.ok(binary && Number.isSafeInteger(count) && count >= 2000);
const work = await mkdtemp(join(tmpdir(), 'transfer-'));
const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const done = once(child, 'exit');
let peak = 0,
  sampling = false;
const monitor = setInterval(() => {
  if (sampling || process.platform === 'win32' || child.exitCode !== null)
    return;
  sampling = true;
  execFile('ps', ['-p', String(child.pid), '-o', 'rss='], (err, out) => {
    if (!err && Number.isFinite(Number(out)))
      peak = Math.max(peak, Number(out));
    sampling = false;
  });
}, 250);
const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
const waiting = [];
lines.on('line', (line) => waiting.shift()(JSON.parse(line)));
const commands = {};
let largest = 0;
function invoke(command, args = {}) {
  const op = args.step?.op || command;
  commands[op] = (commands[op] || 0) + 1;
  if (op === 'put')
    largest = Math.max(largest, Buffer.byteLength(args.step.body));
  return new Promise((resolve, reject) => {
    waiting.push((response) =>
      response.Err
        ? reject(new Error(op + ' ' + response.Err))
        : resolve(response.Ok),
    );
    child.stdin.write(JSON.stringify({ command, args }) + '\n');
  });
}
const platform = getPlatform();
const store = createNativeStore(invoke, true, true);
platform.workspace = store;
const original = initialState();
const now = Date.now();
const e = addEntry(
  original.workspace,
  {
    description: 'fixture',
    startedAt: '2020-01-01T00:00Z',
    endedAt: '2020-01-01T00:30Z',
    timeZone: 'UTC',
  },
  'fixture',
);
original.workspace.entries = Array.from({ length: count }, (_, i) => {
  const t = now - (count - i) * 2880000;
  return {
    ...e,
    id: 'syn-' + String(i).padStart(9, '0'),
    description: 'entry ' + i,
    startedAt: new Date(t).toISOString(),
    endedAt: i === count - 1 ? null : new Date(t + 600000).toISOString(),
    deletedAt: i === 5 ? new Date(now).toISOString() : null,
  };
});
async function verify(changed) {
  const session = await store.bulk();
  try {
    const source = await session.current();
    assert.equal(source.entries.count, count);
    assert.equal(source.base?.count, changed ? undefined : count);
    let n = 0;
    for await (const rows of source.entries.pages()) {
      for (const [, item] of rows) {
        const i = Number(item.id.slice(4));
        assert.equal(item.id, 'syn-' + String(i).padStart(9, '0'));
        assert.equal(
          item.startedAt,
          new Date(now - (count - i) * 2880000).toISOString(),
        );
        assert.equal(
          item.description,
          changed && i === 19 ? 'changed' : 'entry ' + i,
        );
        assert.equal(Boolean(item.deletedAt), i === 5);
        assert.equal(item.endedAt === null, i === count - 1);
        n++;
      }
    }
    assert.equal(n, count);
  } finally {
    await session.dispose();
  }
}
try {
  const api = server(original.workspace);
  original.workspace.entries[19].description = 'changed';
  const zip = join(work, 'source.zip');
  await writeArchive(original, Writable.toWeb(createWriteStream(zip)));
  original.workspace.entries = [];
  await store.transact((s) => {
    s.remote = config;
  });
  const start = performance.now();
  const result = await syncGithub('synthetic');
  const syncMs = Math.round(performance.now() - start);
  assert.equal(result.workspace.entryWindow.total, count);
  assert.equal(result.baselineHead, api.head());
  assert.equal(result.dirty, false);
  assert.equal((await store.readView(true)).dirty, false);
  await verify(false);
  const before = commands.workspace_read;
  const reading = performance.now();
  const review = await previewArchive(await openAsBlob(zip));
  assert.equal(review.paged.count, count);
  assert.deepEqual(review.counts, { added: 0, changed: 1, removed: 0 });
  const previewMs = Math.round(performance.now() - reading);
  let bytes = 0;
  const writing = performance.now();
  const saved = await applyRestore(review, (s, streams) =>
    writeArchive(
      s,
      new WritableStream({
        write(chunk) {
          bytes += chunk.length;
        },
      }),
      undefined,
      streams,
    ),
  );
  const restoreMs = Math.round(performance.now() - writing);
  assert.equal(saved.remote, null);
  assert.equal(saved.workspace.entryWindow.total, count);
  assert.ok(bytes > 0);
  assert.equal(commands.workspace_read, before);
  await verify(true);
  assert.equal(commands.commit, 2);
  assert.equal(api.commits, 0);
  console.log(
    JSON.stringify({
      count,
      largest,
      storageMiB: peak ? Math.ceil(peak / 1024) : null,
      syncMs,
      previewMs,
      restoreMs,
      bytes,
      commands,
    }),
  );
} finally {
  clearInterval(monitor);
  child.stdin.end();
  await done;
  await rm(work, { recursive: true, force: true });
}
