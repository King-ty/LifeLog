import './test-core.mjs';
// Only the benchmark's new temporary directory is used. No remotes or accounts.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import io from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addEntry, createWorkspace, encodeDataFile, uid } from '../lib/core.ts';

const cli = resolve('cli/lifelog.mjs');
// Preload only in the child. Count filesystem operations without logging paths.
if (resolve(process.argv[1]) === cli) {
  const calls = { read: 0, days: new Set(), bytes: 0, months: 0, writes: 0 };
  const { readFile, rename } = io;
  const day = (path) =>
    path.includes(sep + 'entries' + sep) && path.endsWith('.json');
  io.readFile = async (path, ...args) => {
    const result = await readFile(path, ...args);
    if (day(path)) {
      calls.read++;
      calls.days.add(path);
      calls.bytes += Buffer.byteLength(result);
    }
    if (path.includes(sep + 'entry-months' + sep)) calls.months++;
    return result;
  };
  io.rename = async (a, b) => {
    await rename(a, b);
    if (day(b)) calls.writes++;
  };
  syncBuiltinESMExports();
  process.once('exit', () =>
    fs.writeSync(2, JSON.stringify({ ...calls, days: calls.days.size }) + '\n'),
  );
} else {
  assert.equal(resolve(process.argv[1]), fileURLToPath(import.meta.url));
  assert.equal(process.argv.length, 2);
  for (const days of [1, 10957]) run(days);
}

function run(days) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'lifelog-agent-sample-'));
  const phases = new Map();
  function call(stage, command, input) {
    const start = performance.now();
    const r = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--import',
        import.meta.url,
        cli,
        '--path',
        dir,
        '--timezone',
        'UTC',
        '--json',
        ...(command === 'init' ? ['init'] : ['agent', command]),
      ],
      { encoding: 'utf8', input: JSON.stringify(input) },
    );
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const sample = {
      ms: Math.round(performance.now() - start),
      ...JSON.parse(r.stderr.trim().split('\n').at(-1)),
    };
    if (stage !== 'cold') {
      assert(sample.days <= 2 && sample.months <= 8);
      assert(sample.writes <= (command === 'apply' ? 1 : 0));
    }
    if (!phases.has(stage)) phases.set(stage, []);
    phases.get(stage).push(sample);
    return JSON.parse(r.stdout);
  }
  try {
    call('init', 'init');
    const base = addEntry(
      createWorkspace(),
      {
        description: '合成记录',
        startedAt: '1990-01-01T00:00:00Z',
        endedAt: '1990-01-01T00:01:01Z',
        timeZone: 'UTC',
      },
      uid(),
    );
    for (let n = days; n > 0; n--) {
      const day = Date.UTC(2020, 0, 1 - n);
      const [year, month, date] = new Date(day)
        .toISOString()
        .slice(0, 10)
        .split('-');
      const folder = join(dir, 'entries', year, month);
      fs.mkdirSync(folder, { recursive: true });
      const rows = Array.from({ length: 30 }, (_, i) => {
        const start = day + i * 1800000;
        return {
          ...base,
          id: 'synthetic-' + n + '-' + i,
          startedAt: new Date(start).toISOString(),
          endedAt: new Date(start + 61000).toISOString(),
        };
      });
      fs.writeFileSync(join(folder, date + '.json'), encodeDataFile(rows));
    }
    const { workspace } = call('cold', 'context');
    assert.equal(phases.get('cold')[0].days, days);
    for (let n = 0; n < 7; n++) {
      assert.equal(call('context', 'context').running.length, 0);
      const query = call('query', 'query', {
        workspace,
        from: '2019-12-31',
        include: ['gaps'],
      });
      assert.equal(query.count, 30);
      assert.equal(query.coveredMs, 30 * 61000);
      const change = (item) => {
        const { commit } = call(item.op + 'Preview', 'preview', {
          workspace,
          items: [item],
        });
        return call(item.op + 'Apply', 'apply', { confirmed: true, commit })
          .results[0];
      };
      const started = change({ op: 'start', text: 'Focus' });
      const row = call('running', 'context').running[0];
      assert.equal(row.id, started.id);
      const stopped = change({
        op: 'stop',
        id: row.id,
        version: row.version,
        short: 'keep',
      });
      assert.equal(stopped.id, row.id);
      assert(stopped.endedAt);
    }
    for (const [phase, values] of phases) {
      const times = values.map((r) => r.ms).sort((a, b) => a - b);
      const max = (k) => Math.max(...values.map((v) => v[k]));
      console.log(
        JSON.stringify({
          days,
          records: days * 30,
          phase,
          samples: values.length,
          medianMs: times[Math.floor(times.length / 2)],
          maxReadCalls: max('read'),
          maxDistinctDays: max('days'),
          maxReadBytes: max('bytes'),
          maxMonthReads: max('months'),
          maxDayWrites: max('writes'),
        }),
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
