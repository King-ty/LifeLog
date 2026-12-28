// Run with node --experimental-strip-types scripts/benchmark-cli-recording.mjs
// Fresh synthetic directories only. Results contain no file names or records.
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { mixedWorkspace } from './fixtures/mixed-workspace.mjs';
import { encodeDesktopState } from '../lib/desktop-state.ts';
import { initialState } from '../lib/local-state.ts';

const cli = resolve('cli/timeflow.mjs');
const sizes = (process.argv[2] || '1000,10000,50000').split(',').map(Number);
const samples = Number(process.argv[3] || 5);
assert.ok(sizes.every((n) => Number.isInteger(n) && n >= 1000 && n <= 50000));
assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 25);
const round = (x) => Number(x.toFixed(1));
const percentile = (values, p) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
for (const count of sizes) {
  const root = await mkdtemp(join(tmpdir(), 'lifelog-cli-recording-'));
  try {
    const workspace = mixedWorkspace(1000);
    workspace.entries.pop();
    for (let i = 1000; i < count; i++) {
      const end = Date.UTC(2022, 0, 1) - i * 3600000;
      workspace.entries.push({
        ...workspace.entries[i % 1000],
        id: 'history-' + i,
        startedAt: new Date(end - 900000).toISOString(),
        endedAt: new Date(end).toISOString(),
      });
    }
    const { files, meta } = encodeDesktopState(
      { ...initialState(), workspace },
      null,
    );
    const rows = Object.entries(files);
    const directories = new Set(
      rows.map(([name]) => dirname(join(root, name))),
    );
    for (const dir of directories) await mkdir(dir, { recursive: true });
    let i = 0;
    await Promise.all(
      Array.from({ length: 12 }, async () => {
        while (i < rows.length) {
          const [name, body] = rows[i++];
          await writeFile(join(root, name), body);
        }
      }),
    );
    await mkdir(join(root, '.timeflow-local'));
    await writeFile(
      join(root, '.timeflow-local/state.json'),
      JSON.stringify(meta),
    );
    function run(args) {
      const start = performance.now();
      const result = spawnSync(
        process.execPath,
        [
          '--experimental-strip-types',
          cli,
          '--path',
          root,
          '--json',
          '--timezone',
          'UTC',
          ...args,
        ],
        { encoding: 'utf8', timeout: 240000 },
      );
      const ms = round(performance.now() - start);
      assert.equal(result.status, 0, result.stderr);
      return { ms, value: JSON.parse(result.stdout) };
    }
    const cold = run(['start']);
    const warm = run(['stop', '--keep']);
    assert.equal(warm.value.id, cold.value.id);
    const start = [],
      stop = [];
    for (let i = 0; i < samples; i++) {
      const a = run(['start']);
      const b = run(['stop', '--keep']);
      start.push(a.ms);
      stop.push(b.ms);
      assert.equal(a.value.id, b.value.id);
      assert.ok(Date.parse(b.value.endedAt) > Date.parse(b.value.startedAt));
      const at = b.value.startedAt;
      const path = join(
        root,
        'entries',
        at.slice(0, 4),
        at.slice(5, 7),
        a.value.id + '.json',
      );
      assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), b.value);
    }
    const verify = await Promise.all(
      Array.from({ length: 8 }, async (_, offset) => {
        for (let i = offset; i < rows.length; i += 8) {
          const [name, body] = rows[i];
          if ((await readFile(join(root, name), 'utf8')) !== body) return false;
        }
        return true;
      }),
    );
    assert.ok(verify.every(Boolean));
    const backups = (await readdir(join(root, '.timeflow-local/backups')))
      .length;
    assert.ok(backups >= 1);
    const catalog = JSON.parse(
      JSON.parse(
        await readFile(
          join(root, '.timeflow-local/entry-catalog.json'),
          'utf8',
        ),
      ).body,
    );
    assert.equal(catalog.count, count + samples + 1);
    console.log(
      JSON.stringify({
        count,
        samples,
        unit: 'ms',
        coldWithBackup: cold.ms,
        start,
        stop,
        p50: [percentile(start, 0.5), percentile(stop, 0.5)],
        p95: [percentile(start, 0.95), percentile(stop, 0.95)],
        backups,
        after: catalog.count,
        unchangedHistory: true,
      }),
    );
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}
