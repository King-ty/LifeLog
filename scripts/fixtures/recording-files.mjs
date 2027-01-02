import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { mixedWorkspace } from './mixed-workspace.mjs';
import { encodeDesktopState } from '../../lib/desktop-state.ts';
import { initialState } from '../../lib/local-state.ts';
import {
  cliProgram,
  cliArgs,
  cliMode,
} from '../../tests/fixtures/cli-command.mjs';

const round = (x) => Number(x.toFixed(1));
const percentile = (values, p) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
// Both file clients start with the same indexed workspace and one completed
// CLI timer. A caller can only measure a newly created synthetic directory.
export async function measureRecordingFiles(count, samples, measure) {
  assert.ok(Number.isInteger(count) && count >= 1000 && count <= 50000);
  assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 25);
  const scratch = await mkdtemp(join(tmpdir(), 'lifelog-recording-bench-'));
  const root = join(scratch, 'workspace');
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
        cliProgram,
        [...cliArgs, '--path', root, '--json', '--timezone', 'UTC', ...args],
        {
          env: { ...process.env, LIFELOG_HOST_EPHEMERAL_VAULT: '1' },
          encoding: 'utf8',
          timeout: 240000,
        },
      );
      const ms = round(performance.now() - start);
      assert.equal(result.status, 0, result.stderr);
      return { ms, value: JSON.parse(result.stdout) };
    }
    const cold = run(['start']);
    const warm = run(['stop', '--keep']);
    assert.equal(warm.value.id, cold.value.id);
    const { start, stop, refreshMs } = await measure({
      root,
      scratch,
      run,
      samples,
    });
    for (const times of [start, stop]) {
      assert.equal(times.length, samples);
      assert.ok(times.every((ms) => Number.isFinite(ms) && ms >= 0));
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
    const backups = (
      await readdir(join(root, '.timeflow-local/backups')).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      })
    ).length;
    assert.equal(backups, 0, 'Ordinary timers must not export a backup');
    const catalog = JSON.parse(
      JSON.parse(
        await readFile(
          join(root, '.timeflow-local/entry-catalog.json'),
          'utf8',
        ),
      ).body,
    );
    assert.equal(catalog.count, count + samples + 1);
    return {
      count,
      samples,
      unit: 'ms',
      cli: cliMode,
      coldWithIndex: cold.ms,
      ...(refreshMs !== undefined ? { refreshMs } : {}),
      start,
      stop,
      p50: [percentile(start, 0.5), percentile(stop, 0.5)],
      p95: [percentile(start, 0.95), percentile(stop, 0.95)],
      backups,
      after: catalog.count,
      unchangedHistory: true,
    };
  } finally {
    await rm(scratch, { force: true, recursive: true });
  }
}
