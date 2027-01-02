// Each native process owns a fresh temporary workspace. No user data or remote.
import './test-core.mjs';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { archiveBlob, readArchive } from '../lib/archive-backup.ts';
import { addEntry } from '../lib/core.ts';
import { initialState } from '../lib/local-state.ts';
import { getPlatform } from '../lib/platform/index.ts';
import { createNativeStore } from '../lib/platform/native-store.ts';
import { applyRestore, previewRestore } from '../lib/restore-workspace.ts';

const months = Number(process.argv[2] || 12);
const perMonth = Number(process.argv[3] || 90);
const rounds = Number(process.argv[4] || 1);
assert(Number.isInteger(months) && months >= 2 && months <= 360);
assert(Number.isInteger(perMonth) && perMonth >= 10 && perMonth <= 1000);
assert(Number.isInteger(rounds) && rounds >= 1 && rounds <= 10);
const builds = ['target'];
if (process.argv[5] === '--compare') builds.unshift('baseline');
assert(process.argv.length <= (builds.length === 2 ? 6 : 5));
const binary = (build) =>
  resolve('work/recording-sync-' + build + '/release/examples/recording_sync');
for (const build of builds)
  assert(
    existsSync(binary(build)),
    'Build recording_sync first (see docs/testing/PERFORMANCE.md).',
  );

globalThis.window = new EventTarget();
globalThis.fetch = () => {
  throw Error('Unexpected network access');
};
const sample = initialState();
const w = sample.workspace;
const entry = addEntry(
  w,
  {
    startedAt: '1990-01-01T00:00:00Z',
    endedAt: '1990-01-01T00:00:35Z',
    source: 'manual',
    timeZone: 'UTC',
    description: 'Synthetic entry',
  },
  sample.deviceId,
);
w.entries = [];
for (let m = 0; m < months; m++) {
  for (let i = 0; i < perMonth; i++) {
    const t = Date.UTC(1990, m, 1) + i * 60000;
    w.entries.push({
      ...entry,
      id:
        'synth-' +
        String(m).padStart(3, '0') +
        '-' +
        String(i).padStart(4, '0'),
      startedAt: new Date(t).toISOString(),
      endedAt: new Date(t + 35000).toISOString(),
    });
  }
}
w.entries[0].endedAt = null;
w.entries[0].source = 'timer';
w.entries[4].deletedAt = '1990-01-01T02:12:00Z';
w.entries[9].endedAt = '1990-02-01T02:12:00Z';
const zip = await archiveBlob(sample);

async function measure(build, round) {
  const proc = spawn(binary(build), [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const exit = once(proc, 'exit');
  const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity })[
    Symbol.asyncIterator
  ]();
  let committed,
    opening = false,
    selected = 0;
  let chain = Promise.resolve();
  function invoke(command, args = {}) {
    // Pair each response with the caller that sent the request.
    const call = chain.then(async () => {
      if (opening)
        assert(
          !['workspace_read', 'workspace_index_page'].includes(command),
          command,
        );
      if (command === 'workspace_commit') committed = args;
      proc.stdin.write(JSON.stringify({ command, args }) + '\n');
      const { value, done } = await lines.next();
      assert(!done);
      const r = JSON.parse(value);
      if ('Err' in r) throw Error(r.Err);
      if (opening && command === 'workspace_select')
        selected += Object.keys(r.Ok.files).filter((k) =>
          k.startsWith('entries/'),
        ).length;
      return r.Ok;
    });
    chain = call.catch(() => {});
    return call;
  }
  try {
    const store = createNativeStore(invoke, true);
    getPlatform().workspace = store;
    await store.readView(true);
    const preview = await previewRestore(await readArchive(zip), true);
    const start = performance.now();
    const result = await applyRestore(preview);
    const commitMs = Math.round(performance.now() - start);
    assert.equal(result.workspace.entries.length, w.entries.length);
    assert(committed.entryIndex);
    opening = true;
    const reopen = performance.now();
    const recent = await createNativeStore(invoke, true).readView(true);
    const reopenMs = Math.round(performance.now() - reopen);
    opening = false;
    assert.equal(recent.workspace.entryWindow.total, w.entries.length);
    assert.deepEqual(
      recent.workspace.entries.map((e) => e.id),
      [w.entries[0].id],
    );
    assert.equal(selected, 1);

    // Force a separate, untimed inspection of the persisted index and bytes.
    const index = await invoke('workspace_catalog', { rebuild: true });
    const shards = Object.values(index.repair.months);
    assert.equal(shards.length, months);
    assert(
      shards.every((m) => m.body && JSON.parse(m.body).count === perMonth),
    );
    const read = await invoke('workspace_read');
    assert.deepEqual(read.files, committed.files);
    assert.deepEqual(read.meta, committed.meta);
    assert.equal(await invoke('workspace_commit', committed), null);
    assert.deepEqual(await invoke('workspace_read'), read);
    console.log(
      JSON.stringify({
        build,
        round,
        months,
        perMonth,
        zipBytes: zip.size,
        commitMs,
        reopenMs,
        selected,
      }),
    );
  } finally {
    proc.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0);
  }
}
for (let round = 1; round <= rounds; round++) {
  for (const build of builds) await measure(build, round);
  builds.reverse();
}
