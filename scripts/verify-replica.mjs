// Synthetic comparison of the reference implementation and the shipped Wasm.
// The two runs own separate workspaces and produce only in-memory archives.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mixedWorkspace } from './fixtures/mixed-workspace.mjs';
import { clone, mergeWorkspaces, toFiles } from '../lib/core.ts';
import { initialState } from '../lib/local-state.ts';
import { setActionEngine } from '../lib/action-engine.ts';
import { wasmActions } from '../lib/action-wasm.ts';
import { setCalendarEngine } from '../lib/calendar-engine.ts';
import { wasmCalendar } from '../lib/calendar-wasm.ts';
import { setReplicaEngine } from '../lib/replica-engine.ts';
import { wasmReplica } from '../lib/replica-wasm.ts';
import * as old from '../legacy/lib/transfer.ts';
import * as priorMerge from '../legacy/lib/merge.ts';
import * as priorReview from '../legacy/lib/restore-review.ts';
import { initializeApplication, connect } from '../lib/application.ts';
import { allowIncremental } from '../lib/transfer.ts';
import { referencePages } from '../legacy/lib/archive-pages.ts';
import { archivePages } from '../lib/archive-backup.ts';
import { adjustedWindow } from '../lib/sync-batches.ts';
import { fileChange, fileChanges, needsStaging } from '../lib/github-upload.ts';
import { guardRestore, restoreDifferences } from '../lib/restore-review.ts';
import { writeArchive, readArchive } from '../lib/archive-backup.ts';
import { entryPlan } from '../lib/entry-upload.ts';
import { rowSide, installReplicaPolicy } from '../lib/replica-policy.ts';
import { mergedRow } from '../lib/replica-merge.ts';

const base = mixedWorkspace(1024);
const stamp = '2026-10-02T00:00:00.000Z';
const state = initialState();
const flags = [
  'matchingHead',
  'matchingRemote',
  'conflicts',
  'busy',
  'recovering',
  'incomplete',
  'automatic',
  'enabled',
  'sending',
  'dirty',
];
const left = clone(base),
  right = clone(base);
for (const [i, entry] of left.entries.entries()) {
  const other = right.entries[i];
  if (entry.deletedAt || !entry.endedAt) continue;
  switch (i % 9) {
    case 0:
      entry.description = 'left';
      other.categoryId = null;
      break;
    case 1:
      entry.deletedAt = stamp;
      other.description = 'unrelated edit';
      break;
    case 2:
      entry.description = 'one';
      other.description = 'two';
      break;
    case 3:
      entry.tagIds = [base.tags[0].id];
      other.tagIds = [...new Set([...other.tagIds, base.tags[1].id])];
      break;
    case 4:
      other.description = 'right';
      break;
    case 5:
      entry.extensions = {
        nested: { updatedAt: stamp, numeric: 0.125 },
        value: '中文\n🌱',
      };
      other.description = 'elsewhere';
      break;
    case 6:
      entry.updatedAt = stamp;
      break;
    case 7:
      entry.description = other.description = 'identical';
      break;
    default:
      entry.deletedAt = stamp;
  }
}
left.tasks[1].plannedDate = '2026-08-30';
right.tasks[1].deadlineDate = '2026-09-02';
left.entries.push({
  ...clone(left.entries[1]),
  id: 'fixture-left',
  deletedAt: null,
});
right.entries.push({ ...clone(right.entries[2]), id: 'fixture-right' });
const initial = JSON.stringify([base, left, right]);
async function evaluate(
  permit,
  stage,
  { mergeWorkspaces, guardRestore, restoreDifferences, adjust },
) {
  const output = mergeWorkspaces(clone(base), clone(left), clone(right));
  const reverse = mergeWorkspaces(clone(base), clone(right), clone(left));
  assert.ok(output.conflicts.some((c) => c.collection === 'tasks'));
  assert.ok(output.conflicts.some((c) => c.collection === 'entries'));
  const broken = clone(right);
  broken.entries.pop();
  broken.entries.shift();
  assert.throws(() => mergeWorkspaces(base, left, broken), /移除/);
  const local = { ...clone(state), workspace: clone(left) };
  const incoming = { ...local, workspace: clone(output.workspace) };
  const transfer = await Promise.all(
    Array.from({ length: 1 << flags.length }, (_, mask) =>
      permit(
        Object.fromEntries(flags.map((key, i) => [key, !!(mask & (1 << i))])),
      ),
    ),
  );
  const windows = [];
  for (const size of [8, 9, 64, 99, 100, 101, 1023, 1024])
    for (const n of [0, 1, size - 1, size, size + 2])
      for (const ms of [-1, 0, 3.99, 4, 8, 12, 12.01, NaN, Infinity])
        windows.push(await adjust(size, n, ms));
  const restore = [];
  for (let flags = 0; flags < 8; flags++) {
    try {
      guardRestore(local, {
        ...local,
        historyRemaining: flags & 1,
        syncOwner: flags & 2 ? 'owner' : null,
        revision: local.revision + (flags & 4),
      });
      restore.push('accepted');
    } catch (error) {
      restore.push(error.code);
    }
  }
  const staging = await Promise.all(
    [0, 1, 99, 100, 101, 1024].map((count) =>
      stage(
        Array.from({ length: count }, (_, i) =>
          fileChange('fixture/' + i, 'short'),
        ),
      ),
    ),
  );
  staging.push(await stage([fileChange('fixture/large', '中'.repeat(180000))]));
  assert.deepEqual(staging, [false, false, false, false, true, true, true]);
  const chunks = [];
  const manifest = await writeArchive(
    incoming,
    new WritableStream({
      write(value) {
        chunks.push(value.slice());
      },
    }),
    undefined,
    undefined,
    stamp,
  );
  const archive = new Blob(chunks);
  const restored = await readArchive(archive);
  assert.deepEqual(toFiles(restored.workspace), toFiles(output.workspace));
  assert.equal(JSON.stringify([base, left, right]), initial);
  return {
    transfer,
    windows,
    restore,
    staging,
    manifest,
    output,
    reverse,
    files: toFiles(output.workspace),
    changes: fileChanges(base, output.workspace),
    preview: restoreDifferences(left, restored.workspace),
  };
}
assert.throws(() => mergedRow('notes', 'unavailable', null, {}, {}), {
  code: 'core.command',
});
const { instance } = await WebAssembly.instantiate(
  await readFile(
    new URL(
      '../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm',
      import.meta.url,
    ),
  ),
);
const engine = wasmReplica(instance);
setCalendarEngine(wasmCalendar(instance));
setReplicaEngine(engine);
const exchange = wasmActions(instance);
const observed = new Set();
const observedExchange = (message) => {
  observed.add(JSON.parse(message).op);
  return exchange(message);
};
setActionEngine(observedExchange);
await initializeApplication(observedExchange, 'wasm');
const policy = JSON.parse(exchange('{"op":"replicaPolicy"}'));
assert.ok(JSON.stringify(policy).length < 2048);
assert.throws(
  () => installReplicaPolicy({ ...policy, rows: policy.rows.slice(1) }),
  { code: 'core.command' },
);
assert.throws(
  () => installReplicaPolicy({ ...policy, review: Array(8).fill(false) }),
  { code: 'core.command' },
);
for (const base of [false, true])
  for (let l = 0; l < 3; l++)
    for (let r = 0; r < 3; r++)
      for (let mask = 0; mask < 8; mask++)
        for (let log = -1; log <= 1; log++) {
          const args = [
            base,
            l,
            r,
            !!(mask & 4),
            !!(mask & 2),
            !!(mask & 1),
            log,
          ];
          assert.equal(rowSide(...args), engine.choose(...args));
        }
const reference = await evaluate(old.allowIncremental, old.needsStaging, {
  ...priorMerge,
  ...priorReview,
  adjust: old.adjustedWindow,
});
const pages = Array.from({ length: 2130 }, (_, i) =>
  i % 37 === 0 ? '中'.repeat(31000) : 'row',
);
pages[1401] = 'z'.repeat(600000);
const actual = [];
for await (const page of archivePages(
  'fixture',
  pages.map((_, i) => i),
  pages,
))
  actual.push(page);
assert.deepEqual(actual, [...referencePages('fixture', pages)]);
const native = await evaluate(allowIncremental, needsStaging, {
  adjust: adjustedWindow,
  mergeWorkspaces,
  guardRestore,
  restoreDifferences,
});
for (const [key, value] of Object.entries(reference))
  assert.deepEqual(native[key], value, key);
for (const name of [
  'transfer',
  'publication',
  'replicaPolicy',
  'window',
  'archiveBatch',
])
  assert.ok(observed.has(name));
// Payloads exceeding the old frame limit stay local. No entry contents or
// tag arrays need a call to Rust after the finite policy has been installed.
const long = { opaque: '中'.repeat(600000) };
const ids = Array.from({ length: 70000 }, (_, i) => String(i).padStart(8, '0'));
const baseRow = { extensions: {}, name: 'a', tagIds: [] };
const previous = setActionEngine(() => {
  throw new Error('per-row exchange');
});
try {
  const result = mergedRow(
    'tasks',
    'isolated',
    baseRow,
    { ...baseRow, extensions: long, tagIds: ids },
    { ...baseRow, name: 'b', tagIds: [ids[0]] },
  );
  assert.equal(result.name, 'b');
  assert.deepEqual(result.extensions, long);
  assert.notEqual(result.extensions, long);
  assert.deepEqual(result.tagIds, ids);
} finally {
  setActionEngine(previous);
}
const log = {
  habitId: 'sample-01',
  status: 'progress',
  amount: 1,
  note: '',
  date: '2026-01-01',
  createdAt: stamp,
  createdOnDeviceId: 'second',
};
const newer = { ...log, createdOnDeviceId: 'third' };
const logId = 'sample-01-day-2026-01-01';
assert.deepEqual(mergedRow('habitLogs', logId, undefined, newer, log), log);
assert.equal(
  mergedRow('habitLogs', logId, undefined, newer, { ...log, amount: 2 }),
  null,
);
assert.equal(
  mergedRow('habitLogs', 'independent', undefined, newer, log),
  null,
);
for (const [exists, after, equal, decision] of [
  [true, false, false, -1],
  [false, false, false, 0],
  [true, true, true, 0],
  [false, true, false, 1],
  [true, true, false, 1],
])
  assert.equal(engine.blob(exists, after, equal), decision);
const malformed = await connect(
  (raw) => (JSON.parse(raw).op === 'identify' ? exchange(raw) : '"false"'),
  'wasm',
);
await assert.rejects(malformed('publication', { paths: 0, bytes: 1 }), {
  code: 'core.command',
});
const plan = entryPlan();
plan.add('entries/2025/01/02.json', [base.entries[1]], [base.entries[1]]);
assert.equal(plan.finish({}, base, {}, [], ''), null);
console.log(
  'Replica agrees on 1,024 transfer states, 360 adaptive windows, dual-order merge, exact UTC files, ZIP pages and restore preview.',
);
