// Opt-in local Git + production CLI protocol. No personal records or network.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { writeArchive } from '../lib/archive-backup.ts';
import { addEntry } from '../lib/core.ts';
import { initialState } from '../lib/local-state.ts';

const n = Number(process.argv[2] || 10000);
assert.ok(Number.isInteger(n) && n > 1024 && n <= 330000);
// Optional second argument exercises the production add -> sync -> pull
// boundary. Leave it unset to retain the original first-upload benchmark.
const counts = process.argv[3] ? process.argv[3].split(',').map(Number) : [];
assert.ok(counts.every((v) => Number.isSafeInteger(v) && v > 0));
const bin = process.env.LIFELOG_TEST_CLI;
const root = await mkdtemp(join(tmpdir(), 'lifelog-first-'));
const repo = join(root, 'repo.git'),
  ws = join(root, 'client'),
  zip = join(root, 'seed.zip');
const env = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(root, 'empty.gitconfig'),
  GIT_TERMINAL_PROMPT: '0',
  LIFELOG_HOST_EPHEMERAL_VAULT: '1',
  LIFELOG_HOST_TRACE: '1',
};
delete env.LIFELOG_SYNC_TOKEN;
const git = (...args) =>
  execFileSync('git', ['--git-dir', repo, ...args], {
    encoding: 'utf8',
    env,
    maxBuffer: 8 * 1024 * 1024,
  }).trim();
const id = (i) => 'row-' + String(i).padStart(9, '0');
const start = Date.UTC(2026, 9, 1) - Math.ceil(n / 30) * 86400000;
async function seed() {
  const state = initialState();
  const row = addEntry(
    state.workspace,
    {
      startedAt: '2025-04-01T00:00:00Z',
      endedAt: '2025-04-01T00:40:00Z',
      timeZone: 'UTC',
      description: 'seed',
    },
    'fixture',
  );
  state.workspace.entries = [];
  async function* entries() {
    for (let first = 0; first < n; first += 240) {
      const rows = [];
      for (let i = first; i < Math.min(first + 240, n); i++) {
        const t = start + i * 2880000;
        rows.push([
          i,
          {
            ...row,
            id: id(i),
            startedAt: new Date(t).toISOString(),
            endedAt: new Date(t + 2400000).toISOString(),
            description: '合成记录 #' + i,
            deletedAt: i % 1001 === 0 ? '2026-11-02T00:00:00.000Z' : null,
          },
        ]);
      }
      yield rows;
    }
  }
  await writeArchive(
    state,
    Writable.toWeb(createWriteStream(zip)),
    undefined,
    new Map([['workspace/entries', entries()]]),
  );
}
async function run(step, args, trace = false, dir = ws, quiet = false) {
  const start = performance.now();
  const client = spawn(
    bin || process.execPath,
    [
      ...(bin
        ? []
        : ['--experimental-strip-types', resolve('cli/lifelog.mjs')]),
      '--path',
      dir,
      ...args,
      '--json',
    ],
    { env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let out = '',
    err = '',
    peakKiB = null;
  client.stdout.setEncoding('utf8').on('data', (s) => {
    out += s;
  });
  client.stderr.setEncoding('utf8').on('data', (s) => {
    err += s;
  });
  const sample =
    quiet || process.platform === 'win32'
      ? null
      : setInterval(() => {
          const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], {
            encoding: 'utf8',
          })
            .trim()
            .split('\n')
            .map((line) => line.trim().split(/\s+/).map(Number));
          const family = new Set([client.pid]);
          for (let i = 0; i < 3; i++)
            for (const [pid, parent] of rows)
              if (family.has(parent)) family.add(pid);
          peakKiB = Math.max(
            peakKiB || 0,
            rows.reduce(
              (sum, [pid, , rss]) => sum + (family.has(pid) ? rss : 0),
              0,
            ),
          );
        }, 100);
  let code;
  try {
    [code] = await once(client, 'close');
  } finally {
    if (sample) clearInterval(sample);
  }
  assert.equal(code, 0, step + ' failed');
  const commands = [
    ...err.matchAll(/\[lifelog-host\] -> ([a-zA-Z_:0-9-]+)/g),
  ].map((m) => m[1]);
  const count = (c) => commands.filter((name) => name === c).length;
  const fullReads = count('workspace_read'),
    fullWrites = count('workspace_commit'),
    stages = count('git_cache:stage'),
    pushes = count('git_cache:push');
  if (trace) {
    assert.ok(commands.length, 'enable host trace');
    assert.equal(fullReads + fullWrites, 0);
    assert.equal(
      count('workspace_index') + count('workspace_index_page'),
      0,
      step + ' rebuilt the catalog after a metadata-only change',
    );
  }
  if (!quiet)
    console.log(
      JSON.stringify({
        n,
        step,
        ms: Math.round(performance.now() - start),
        peakKiB,
        fullReads,
        fullWrites,
        stages,
        pushes,
      }),
    );
  return { result: out.trim() ? JSON.parse(out) : null, stages, pushes };
}
async function verifyDays(head) {
  let rows = 0,
    days = 0;
  for (const line of git('ls-tree', '-r', head, 'entries').split('\n')) {
    const [meta, path] = line.split('\t');
    assert.match(path, /^entries\/\d{4}\/\d{2}\/\d{2}\.json$/);
    const body = await readFile(join(ws, path));
    const oid = createHash('sha1')
      .update('blob ' + body.length + '\0')
      .update(body)
      .digest('hex');
    assert.equal(oid, meta.split(' ')[2]);
    for (const entry of JSON.parse(body.toString('utf8'))) {
      assert.equal(entry.id, id(rows));
      assert.equal(entry.description, '合成记录 #' + rows);
      assert.equal(!!entry.deletedAt, rows % 1001 === 0);
      assert.equal(
        entry.startedAt,
        new Date(start + rows * 2880000).toISOString(),
      );
      rows++;
    }
    days++;
  }
  assert.equal(rows, n);
  assert.equal(days, Math.ceil(n / 30));
  return days;
}
async function pendingChecks(head, sync) {
  const peer = join(root, 'peer');
  await run('peer-init', ['init'], false, peer);
  await run('peer-connect', ['remote', 'set', repo], false, peer);
  const joined = await run('peer-first', sync, false, peer);
  assert.equal(joined.result.head, head);
  for (const count of counts) {
    const expected = new Map();
    for (let i = 0; i < count; i++) {
      const day = new Date(Date.UTC(2026, 7, 28 - (i % 20)))
        .toISOString()
        .slice(0, 10);
      const { result } = await run(
        'pending-add',
        [
          'add',
          '--from',
          day + 'T00:41:00Z',
          '--to',
          day + 'T00:47:00Z',
          '--text',
          'offline ' + i,
          '--timezone',
          'UTC',
        ],
        true,
        ws,
        true,
      );
      expected.set(result.id, result);
    }
    assert.equal(expected.size, count);
    const sent = await run('push-' + count, sync, true);
    const received = await run('pull-' + count, sync, true, peer);
    const next = sent.result.head;
    assert.equal(sent.pushes, 1);
    assert.equal(received.pushes, 0);
    assert.equal(received.result.head, next);
    assert.equal(git('rev-list', '--count', head + '..' + next), '1');
    const paths = git('diff', '--name-only', head, next).split('\n');
    assert.equal(paths.length, Math.min(20, count));
    for (const path of paths) {
      assert.match(path, /^entries\/2026\/08\/\d{2}\.json$/);
      const bytes = await readFile(join(ws, path));
      assert.ok(bytes.equals(await readFile(join(peer, path))));
      const oid = createHash('sha1')
        .update('blob ' + bytes.length + '\0')
        .update(bytes)
        .digest('hex');
      assert.equal(oid, git('rev-parse', next + ':' + path));
      for (const row of JSON.parse(bytes)) {
        if (!expected.has(row.id)) continue;
        assert.deepEqual(row, expected.get(row.id));
        expected.delete(row.id);
      }
    }
    assert.equal(expected.size, 0);
    for (const client of [ws, peer]) {
      const clean = await run('settled-' + count, sync, true, client);
      assert.equal(clean.pushes, 0);
      assert.equal(clean.result.head, next);
    }
    head = next;
  }
}
try {
  git('init', '--bare', '--quiet');
  await seed();
  await run('init', ['init']);
  const load = ['import', zip, '--replace'];
  const { result: review } = await run('preview', [...load, '--preview']);
  await run('restore', [...load, '--expect-review', review.version]);
  await run('connect', ['remote', 'set', repo], true);
  const sync = ['sync', '--yes'];
  const first = await run('initial', sync, true);
  assert.equal(first.pushes, 1);
  assert.ok(first.stages > 0);
  assert.equal(git('rev-list', '--all', '--count'), '1');
  const days = await verifyDays(first.result.head);
  const { result: item } = await run(
    'add',
    [
      'add',
      '--from',
      '2026-11-03T12:15:00Z',
      '--to',
      '2026-11-03T12:30:00Z',
      '--text',
      'new',
      '--timezone',
      'UTC',
    ],
    true,
  );
  const one = await run('one', sync, true);
  const clean = await run('clean', sync, true);
  assert.equal(one.pushes, 1);
  assert.equal(clean.pushes, 0);
  assert.equal(one.result.head, clean.result.head);
  assert.equal(git('rev-list', '--all', '--count'), '2');
  const file = git('diff', '--name-only', first.result.head, one.result.head);
  assert.equal(file, 'entries/2026/11/03.json');
  assert.equal(
    JSON.parse(git('show', one.result.head + ':' + file))[0].id,
    item.id,
  );
  console.log(
    JSON.stringify({ entriesVerified: n, daysVerified: days, commits: 2 }),
  );
  if (counts.length) await pendingChecks(one.result.head, sync);
} finally {
  await rm(root, { recursive: true, force: true });
}
