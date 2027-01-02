import './test-core.mjs';
// Synthetic entries only. The native example owns a new temporary directory
// and deletes it when the pipe closes. No user-selected path or remote.
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import {
  cliArgs,
  cliMode,
  cliProgram,
} from '../tests/fixtures/cli-command.mjs';
import { initialState } from '../lib/local-state.ts';
import { createNativeStore } from '../lib/platform/native-store.ts';
import { addEntry, toFiles, updateEntry, encodeDataFile } from '../lib/core.ts';
const years = Number(process.argv[2] || 1);
assert(process.argv.length <= 3);
assert(Number.isInteger(years) && years >= 1 && years <= 30);
const binary = resolve(
  'work/recording-sync-target/release/examples/recording_sync',
);
assert(
  fs.existsSync(binary),
  'Build the recording_sync example first (see docs/testing/PERFORMANCE.md).',
);
const proc = spawn(binary, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const exit = once(proc, 'exit');
const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity })[
  Symbol.asyncIterator
]();
globalThis.window = new EventTarget();
let stats,
  fullCalls = 0,
  stop = 0,
  completed = 0,
  peak = 0;

const progressMessages = [];
const reportProgress = ({ done, total }) => {
  assert(done >= 0 && done <= total && total === years * 12);
  progressMessages.push(done);
};
function invoke(command, args) {
  if (command === 'workspace_read' || command === 'workspace_commit') {
    fullCalls++;
    throw Error('unexpected full call ' + command);
  }
  return request(command, args);
}
async function request(command, args = {}) {
  proc.stdin.write(JSON.stringify({ command, args }) + '\n');
  const { value, done } = await lines.next();
  assert(!done);
  const r = JSON.parse(value);
  if ('Err' in r) throw Error(r.Err);
  const data = r.Ok;
  if (stats) {
    stats.commands[command] = (stats.commands[command] || 0) + 1;
    if (command === 'workspace_catalog') {
      assert(!data.snapshot);
      if (data.repair)
        assert(
          Object.keys(data.repair.files).every(
            (k) => !k.startsWith('entries/'),
          ),
        );
    }
    if (command === 'workspace_index_page') {
      const n = Object.keys(data.files).length;
      const bytes = Object.values(data.files).reduce(
        (s, f) => s + Buffer.byteLength(f),
        0,
      );
      assert(n <= 8 && (bytes <= 1024 * 1024 || n === 1));
      const records = Object.values(data.files).reduce(
        (n, s) => n + JSON.parse(s).length,
        0,
      );
      stats.maxRows = Math.max(stats.maxRows, records);
      stats.maxBytes = Math.max(stats.maxBytes, bytes);
      stats.maxSerialized = Math.max(
        stats.maxSerialized,
        Buffer.byteLength(value),
      );
      stats.months.add(args.month);
      stats.rows += records;
      peak = Math.max(peak, process.memoryUsage().heapUsed);
    }
    if (command === 'workspace_select')
      stats.selected += Object.keys(data.files).filter((k) =>
        k.startsWith('entries/'),
      ).length;
    if (command === 'workspace_record')
      stats.written += Object.keys(args.patch.files).filter((p) =>
        p.startsWith('entries/'),
      ).length;
    if (command === 'workspace_index' && args.month && data) {
      completed++;
      if (stop && completed === stop) throw Error('intentional interruption');
    }
  }
  return data;
}
function start(phase) {
  stats = {
    phase,
    started: performance.now(),
    commands: {},
    rows: 0,
    selected: 0,
    written: 0,
    months: new Set(),
    maxRows: 0,
    maxBytes: 0,
    maxSerialized: 0,
  };
}
function finish() {
  const { started, months, ...rest } = stats;
  const result = {
    ...rest,
    ms: Math.round(performance.now() - started),
    months: months.size,
  };
  console.log(JSON.stringify(result));
  stats = undefined;
  return result;
}
try {
  // The only full operation is setup on the empty Rust temporary store.
  const empty = await request('workspace_read');
  const root = empty.path;
  assert.equal(fs.realpathSync(join(root, '..')), fs.realpathSync(tmpdir()));
  assert.equal(Object.keys(empty.files).length, 0);
  assert.deepEqual(fs.readdirSync(root), ['.timeflow-local']);
  assert.deepEqual(fs.readdirSync(join(root, '.timeflow-local')), []);
  const local = join(root, '.timeflow-local'),
    table = join(local, 'entry-catalog.json'),
    shards = join(local, 'entry-months'),
    meta = join(local, 'state.json');
  const readable = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
  const current = () => JSON.parse(readable(table).body);
  const s = initialState(),
    w = s.workspace;
  const initial = toFiles(w);
  for (const [p, body] of Object.entries(initial)) {
    fs.mkdirSync(join(root, p, '..'), { recursive: true });
    fs.writeFileSync(join(root, p), body);
  }
  const base = addEntry(
    w,
    {
      startedAt: '1990-01-01T00:00:00Z',
      endedAt: '1990-01-01T00:00:31Z',
      timeZone: 'UTC',
      description: 'Synthetic life record • 合成记录',
    },
    s.deviceId,
  );
  const first = Date.UTC(2020 - years, 0),
    end = Date.UTC(2020, 0);
  let count = 0,
    last = '',
    active,
    probe;
  const fingerprint = createHash('sha256');
  let size = 0;
  const recordID = (date, i) =>
    'synthetic-' + date + '-' + String(i).padStart(2, '0');
  const recordPath = (date) => 'entries/' + date.replaceAll('-', '/') + '.json';
  for (let day = first; day < end; day += 86400000) {
    const date = new Date(day).toISOString().slice(0, 10),
      month = date.slice(0, 7);
    if (month !== last) {
      fs.mkdirSync(join(root, 'entries', month.replace('-', '/')), {
        recursive: true,
      });
      if (month.endsWith('-01') && Number(month.slice(0, 4)) % 5 === 0)
        console.error('Seeding', month);
      last = month;
    }
    const name = recordPath(date),
      rows = [];
    for (let i = 0; i < 30; i++) {
      const start = day + i * 1800000;
      const id = recordID(date, i);
      const row = {
        ...base,
        id,
        startedAt: new Date(start).toISOString(),
        endedAt: new Date(start + 61000).toISOString(),
      };
      if (!count) {
        active = row.id;
        row.endedAt = null;
        row.endTimeZone = null;
        row.source = 'timer';
      }
      if (count === 1) {
        row.endedAt = null;
        row.endTimeZone = null;
        row.deletedAt = new Date(start + 120000).toISOString();
      }
      if (count === 2)
        row.endedAt = new Date(
          Date.UTC(2020 - years, 1, 1, 0, 30),
        ).toISOString();
      if (count === 33) probe = name;
      rows.push(row);
      count++;
    }
    const body = encodeDataFile(rows);
    size += Buffer.byteLength(body);
    fingerprint.update(name).update(body);
    fs.writeFileSync(join(root, name), body);
  }
  const summary = { years, days: count / 30, count, size, months: years * 12 };
  console.log(JSON.stringify({ phase: 'seed', ...summary }));
  const open = () => createNativeStore(invoke, true);
  start('interrupted');
  stop = 3;
  await assert.rejects(open().readView(true), /intentional interruption/);
  const partial = finish();
  stop = 0;
  assert.equal(partial.months, 3);
  assert(!fs.existsSync(table) && !fs.existsSync(meta));
  assert.equal(fs.readdirSync(shards).length, 3);
  start('resume fresh data-only checkout');
  const view = await open().readView(true, reportProgress);
  const resumed = finish();
  assert.equal(progressMessages[0], 3);
  assert.equal(progressMessages.at(-1), years * 12);
  assert.equal(partial.rows + resumed.rows, count);
  assert.equal(resumed.months, summary.months - 3);
  assert.equal(view.workspace.entryWindow.total, count);
  assert.deepEqual(
    view.workspace.entries.map((e) => e.id),
    [active],
  );
  assert.equal(Object.keys(current().exceptions).length, 3);
  assert.equal(Object.keys(current().months).length, years * 12);
  assert.equal(fs.readdirSync(shards).length, years * 12);
  assert(fs.existsSync(meta));
  assert(!fs.readFileSync(table, 'utf8').includes('Synthetic life'));
  const initialMeta = fs.readFileSync(meta, 'utf8');
  const shardInfo = () =>
    Object.fromEntries(
      fs
        .readdirSync(shards)
        .map((name) => [
          name,
          fs.statSync(join(shards, name), { bigint: true }).ino,
        ]),
    );
  const before = shardInfo();
  const protectedFile = join(root, probe),
    body = fs.readFileSync(protectedFile);
  // Reading this unrelated row would fail before an innocent repair completed.
  fs.writeFileSync(protectedFile, Buffer.from([0xff, 0x00]));
  start('warm restart');
  assert.equal(
    (await open().readView(true)).workspace.entryWindow.total,
    count,
  );
  assert.equal(finish().rows, 0);
  fs.writeFileSync(table, '{truncated');
  start('aggregate damaged');
  await open().readView(true);
  assert.equal(finish().rows, 0);
  assert.deepEqual(before, shardInfo());
  fs.writeFileSync(join(shards, '2019-02.json'), '{bad');
  fs.unlinkSync(table);
  start('one damaged month');
  await open().readView(true);
  const fix = finish();
  assert.equal(fix.rows, 840);
  assert.equal(fix.commands.workspace_index_page, 4);
  assert.equal(fix.months, 1);
  const next = shardInfo();
  assert.deepEqual(
    Object.keys(next).filter((k) => before[k] !== next[k]),
    ['2019-02.json'],
  );
  fs.unlinkSync(table);
  const cli = (...command) =>
    JSON.parse(
      execFileSync(
        cliProgram,
        [
          ...cliArgs,
          '--json',
          '--path',
          root,
          '--timezone',
          'UTC',
          ...command,
        ],
        {
          env: { ...process.env, LIFELOG_HOST_EPHEMERAL_VAULT: '1' },
          encoding: 'utf8',
          timeout: 60000,
        },
      ),
    );
  const fromCLI = cli('list', '--date', '2019-04-01');
  assert(fromCLI.length >= 30);
  assert.deepEqual(next, shardInfo());
  start('native after CLI');
  await open().readView(true);
  assert.equal(finish().rows, 0);
  fs.writeFileSync(protectedFile, body);
  assert.equal(fs.readFileSync(meta, 'utf8'), initialMeta);
  fs.unlinkSync(table);
  fs.rmSync(shards, { recursive: true });
  start('all caches lost');
  progressMessages.length = 0;
  const restored = await open().readView(true, reportProgress);
  assert.equal(progressMessages[0], 0);
  assert.equal(progressMessages.at(-1), years * 12);
  const complete = finish();
  assert.equal(complete.rows, count);
  assert.equal(complete.commands.workspace_index_page, years * 12 * 4);
  assert.equal(complete.months, years * 12);
  assert.equal(restored.workspace.entryWindow.total, count);
  assert.equal(fs.readFileSync(meta, 'utf8'), initialMeta);
  const hash = createHash('sha256');
  for (let day = first; day < end; day += 86400000) {
    const date = new Date(day).toISOString().slice(0, 10);
    const p = recordPath(date);
    hash.update(p).update(fs.readFileSync(join(root, p)));
  }
  assert.equal(hash.digest('hex'), fingerprint.digest('hex'));
  const client = open();
  const prior = await client.readView(true);
  const snapshot = shardInfo();
  const moved = recordID('2019-03-01', 0);
  start('native move');
  const afterMove = await client.record(
    prior,
    (x) =>
      updateEntry(x.workspace, moved, { startedAt: '2019-02-28T23:58:00Z' }),
    false,
    { ids: [moved] },
  );
  assert.equal(finish().rows, 0);
  assert.deepEqual(
    Object.entries(shardInfo())
      .filter(([k, ino]) => snapshot[k] !== ino)
      .map(([k]) => k)
      .sort(),
    ['2019-02.json', '2019-03.json'],
  );
  assert.equal(current().exceptions[moved][0], '2019/02');
  assert.equal(afterMove.workspace.entryWindow.total, count);
  const nativeShards = shardInfo();
  fs.unlinkSync(table);
  const feb = cli('list', '--date', '2019-02-28');
  assert(feb.some((e) => e.id === moved));
  assert.deepEqual(nativeShards, shardInfo());
  const again = cli('edit', moved, '--from', '2019-03-01T00:00');
  assert.equal(again.id, moved);
  fs.unlinkSync(table);
  start('CLI move back, native repair');
  await open().readView(true);
  assert.equal(finish().rows, 0);
  assert(!Object.hasOwn(current().exceptions, moved));
  assert.equal(current().count, count);
  // Exercise a real 31st entry and its later stop on an occupied day.
  // Hold the historical clock fixed without changing the machine time.
  const daily = open();
  const lastDay = '2019-12-31';
  const startMs = Date.parse(lastDay + 'T20:00:00Z');
  const path = join(root, recordPath(lastDay));
  const original = readable(path);
  const opened = await daily.readView(true);
  let id;
  start('start on occupied day');
  const running = await daily.record(
    opened,
    (s) => {
      id = addEntry(
        s.workspace,
        {
          startedAt: new Date(startMs).toISOString(),
          endedAt: null,
          timeZone: 'UTC',
          source: 'timer',
        },
        s.deviceId,
      ).id;
    },
    false,
    { range: { start: startMs, end: startMs + 1 } },
  );
  const added = finish();
  assert.equal(added.rows, 0);
  assert.equal(added.selected, 2); // Includes the much older open timer.
  assert.equal(added.written, 1);
  assert.equal(readable(path).length, 31);
  start('stop on occupied day');
  await daily.record(
    running,
    (s) =>
      updateEntry(s.workspace, id, {
        endedAt: new Date(startMs + 61000).toISOString(),
        endTimeZone: 'UTC',
      }),
    false,
    { ids: [id] },
  );
  const stopped = finish();
  assert.equal(stopped.rows, 0);
  assert.equal(stopped.selected, 1);
  assert.equal(stopped.written, 1);
  assert.equal(current().count, count + 1);
  const saved = readable(path);
  assert.equal(saved.length, 31);
  assert.deepEqual(
    saved.filter((e) => e.id !== id),
    original,
  );
  assert.equal(
    Date.parse(saved.find((e) => e.id === id).endedAt),
    startMs + 61000,
  );
  console.log(
    JSON.stringify({
      ...summary,
      cli: cliMode,
      allOriginalFilesVerifiedBeforeMove: true,
      unchangedMetadataBeforeMove: true,
      peakHeapMiB: Math.round(peak / 1048576),
      fullCalls,
      progressCompleted: progressMessages.at(-1),
    }),
  );
} finally {
  proc.stdin.end();
  const [rc] = await exit;
  assert.equal(rc, 0);
}
