// Reproduce the pre-Rust behavior from the public release object. Nothing in
// this process resolves a reference implementation through the current tree.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initializeApplication } from '../lib/application.ts';
import { wasmActions } from '../lib/action-wasm.ts';
import { setActionEngine } from '../lib/action-engine.ts';
import { webCore } from './web-core.mjs';
import { compareWorkspace } from './fixtures/release-scenarios.mjs';

const release = '0a5d9fd76656f690c0ba554bf230f8bb61cc4a15';
const root = fileURLToPath(new URL('../', import.meta.url));
const reference = await mkdtemp(join(tmpdir(), 'lifelog-v050-'));
function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}
function modules(directory) {
  return (name) =>
    import(pathToFileURL(join(directory, 'lib', name + '.ts')).href);
}

try {
  assert.equal(
    git('rev-parse', 'v0.5.0^{commit}'),
    release,
    'Fetch the official v0.5.0 tag first',
  );
  const archive = join(reference, 'reference.tar');
  git(
    'archive',
    '--format=tar',
    '-o',
    archive,
    release,
    'lib',
    'locales',
    'package.json',
  );
  execFileSync('tar', ['-xf', archive, '-C', reference]);
  await symlink(
    join(root, 'node_modules'),
    join(reference, 'node_modules'),
    'junction',
  );
  const old = await compareWorkspace(modules(reference));
  const before = old.observations;
  const { instance } = await WebAssembly.instantiate(await readFile(webCore));
  const invoke = wasmActions(instance);
  const operations = new Set();
  const exchange = (request) => {
    operations.add(JSON.parse(request).op);
    return invoke(request);
  };
  await initializeApplication(exchange, 'wasm');
  setActionEngine(exchange);
  const candidate = await compareWorkspace(modules(root));
  const after = candidate.observations;
  // ZIP container timestamps and compression are not part of the contract.
  // Decode both directions and compare the exact UTF-8 files from the writer.
  assert.deepEqual(await candidate.readFiles(old.archive), old.snapshot);
  assert.deepEqual(await old.readFiles(candidate.archive), candidate.snapshot);
  assert.deepEqual(Object.keys(after), Object.keys(before));
  for (const key of Object.keys(before)) {
    try {
      assert.deepEqual(after[key], before[key]);
    } catch (cause) {
      throw new Error('v0.5.0 differential failed at ' + key, { cause });
    }
  }
  // Fail if the client starts satisfying the same assertions without Rust.
  for (const name of [
    'identify',
    'entryWrite',
    'timer',
    'bulkEdit',
    'undoEntries',
    'taskCompletion',
    'planSlot',
    'seriesChange',
    'habitProgress',
    'habitGoal',
    'habitLog',
    'goalAlerts',
    'catalogEdit',
    'budgetEdit',
    'projectReview',
    'coverage',
    'archiveBatch',
    'window',
    'publication',
    'replicaPolicy',
  ])
    assert.ok(operations.has(name), 'Missing Rust operation: ' + name);
  console.log(
    JSON.stringify({
      reference: release,
      checks: Object.keys(before).length,
      operations: [...operations].sort((a, b) => a.localeCompare(b)),
    }),
  );
} finally {
  setActionEngine();
  await rm(reference, { recursive: true, force: true });
}
