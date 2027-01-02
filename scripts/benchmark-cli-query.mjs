// node --experimental-strip-types scripts/benchmark-cli-query.mjs [count] [samples] [source entry]
// Uses only a freshly created synthetic workspace and removes it afterward.
import './test-core.mjs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mixedWorkspace } from './fixtures/mixed-workspace.mjs';
import { encodeDesktopState } from '../lib/desktop-state.ts';
import { initialState } from '../lib/local-state.ts';
import { report } from '../lib/core.ts';
import {
  cliProgram,
  cliArgs,
  cliMode,
} from '../tests/fixtures/cli-command.mjs';

const count = Number(process.argv[2] || 2000);
const samples = Number(process.argv[3] || 3);
// The existing positional argument always denotes a JavaScript source entry.
const source = process.argv[4] && resolve(process.argv[4]);
const program = source ? process.execPath : cliProgram;
const prefix = source ? ['--experimental-strip-types', source] : cliArgs;
if (
  !Number.isInteger(count) ||
  count < 100 ||
  count > 50000 ||
  !Number.isInteger(samples) ||
  samples < 1 ||
  samples > 10
)
  throw new Error('count must be 100–50000; samples must be 1–10');

const root = await mkdtemp(join(tmpdir(), 'timeflow-cli-query-bench-'));
try {
  const state = initialState();
  state.workspace = mixedWorkspace(count);
  const snapshot = encodeDesktopState(state);
  const files = Object.entries(snapshot.files);
  let next = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (next < files.length) {
        const [name, text] = files[next++];
        const path = join(root, name);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, text);
      }
    }),
  );
  await mkdir(join(root, '.timeflow-local'));
  await writeFile(
    join(root, '.timeflow-local/state.json'),
    JSON.stringify(snapshot.meta),
  );
  const date = '2026-08-15';
  const expected = report(state.workspace, date, date, 'Asia/Shanghai')
    .entries.map((e) => e.id)
    .sort();
  const times = [];
  for (let i = 0; i < samples; i++) {
    const started = performance.now();
    const result = spawnSync(
      program,
      [
        ...prefix,
        '--path',
        root,
        'list',
        '--date',
        date,
        '--timezone',
        'Asia/Shanghai',
        '--json',
      ],
      {
        env: { ...process.env, LIFELOG_HOST_EPHEMERAL_VAULT: '1' },
        encoding: 'utf8',
        timeout: 120000,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    assert.equal(result.status, 0, String(result.error || result.stderr));
    times.push(+(performance.now() - started).toFixed(2));
    assert.deepEqual(
      JSON.parse(result.stdout)
        .map((e) => e.id)
        .sort(),
      expected,
    );
  }
  const sorted = [...times].sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      dataset: 'mixed-v1',
      entries: state.workspace.entries.length,
      files: files.length,
      matches: expected.length,
      cli: source ? 'custom-source' : cliMode,
      samplesMs: times,
      p50Ms: sorted[Math.ceil(samples / 2) - 1],
      maxMs: sorted.at(-1),
    }),
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
