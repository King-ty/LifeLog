// Compare the native writer with the source file codec, index reader and
// recovery rules. The two readers share only a disposable synthetic path.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { encodeDataFile } from '../lib/core.ts';
import { parseFileCatalog, parseMonth } from '../lib/file-entries.ts';

if (!process.argv[2]) throw Error('Expected a packaged CLI executable');
const binary = resolve(process.argv[2]);
const path = await mkdtemp(join(tmpdir(), 'lifelog-write-'));
const local = join(path, '.timeflow-local');
const day = (date) => join(path, 'entries', date + '.json');
const read = (file) => readFile(file, 'utf8');
const parse = async (file) => JSON.parse(await read(file));
const meta = () => parse(join(local, 'state.json'));
function raw(...args) {
  return spawnSync(
    binary,
    ['--path', path, '--lang', 'en', '--timezone', 'UTC', '--json', ...args],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        LIFELOG_HOST_TRACE: '1',
        LIFELOG_HOST_EPHEMERAL_VAULT: '1',
      },
    },
  );
}
function call(...args) {
  const result = raw(...args);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(
    result.stderr.includes('[lifelog-cli] native'),
    args[0] + '\n' + result.stderr,
  );
  const writes = result.stderr.match(/-> workspace_record\b/g)?.length ?? 0;
  const preview =
    ['split', 'merge', 'bulk-edit'].includes(args[0]) &&
    !args.includes('--apply');
  assert.equal(writes, preview || args[0] === 'list' ? 0 : 1);
  assert.doesNotMatch(
    result.stderr,
    /workspace_(?:read|commit|write|index)\b|credential_read/,
  );
  return JSON.parse(result.stdout);
}
async function checkpoint(month, expected) {
  const file = join(local, 'entry-months', month.replace('/', '-') + '.json');
  const shard = parseMonth((await parse(file)).body, month);
  assert.ok(shard);
  assert.deepEqual(
    Object.values(shard.members).flat().sort(),
    expected.map((r) => r.id).sort(),
  );
  const catalog = parseFileCatalog(
    (await parse(join(local, 'entry-catalog.json'))).body,
  );
  assert.equal(catalog.months[month], expected.length);
}
try {
  const init = raw('init');
  assert.equal(init.status, 0, init.stderr);
  // Warming an empty installation can involve the disposable index.
  assert.equal(raw('status').status, 0);
  const add = (from, to, text) =>
    call(
      'add',
      '--from',
      from,
      '--to',
      to,
      '--text',
      text,
      '--tag',
      'one,two,one',
    );
  const a = add('2026-01-31T20:14:00Z', '2026-01-31T21:15:02Z', 'same day');
  const b = add('2026-01-31T23:00', '2026-02-01T01:20', '跨月\n中文');
  const c = add('2026-02-01T01:20', '2026-02-01T02:50', 'other');
  assert.equal(b.tagIds.length, 2);
  const jan = day('2026/01/31'),
    feb = day('2026/02/01');
  assert.equal(
    await read(jan),
    encodeDataFile([a, b].sort((l, r) => (l.id < r.id ? -1 : 1))),
  );
  // Editing one row must not reformat opaque data on an adjacent row.
  a.extensions = {
    'example.opaque': {
      9: true,
      12: 1,
      2: false,
      '🌲': { extra: null },
      葉: 'original',
    },
  };
  await writeFile(
    jan,
    encodeDataFile([a, b].sort((l, r) => (l.id < r.id ? -1 : 1))),
  );
  const moved = call(
    'edit',
    b.id.slice(0, 16),
    '--from',
    '2026-02-01T00:01Z',
    '--to',
    '2026-02-01T01:20Z',
  );
  assert.equal(moved.id, b.id);
  assert.equal(await read(jan), encodeDataFile([a]));
  assert.equal(
    await read(feb),
    encodeDataFile([c, moved].sort((l, r) => (l.id < r.id ? -1 : 1))),
  );
  await checkpoint('2026/01', [a]);
  await checkpoint('2026/02', [b, c]);
  assert.ok(call('delete', moved.id).deletedAt);
  assert.equal(call('restore', moved.id).deletedAt, null);
  const split = ['split', moved.id, '--at', '2026-02-01T00:30Z'];
  const state = await meta();
  const review = call(...split);
  assert.equal(review.requiresClientUpgrade, true);
  assert.equal(review.totalMs, 79 * 60000);
  assert.deepEqual(await meta(), state);
  const halves = call(...split, '--apply');
  assert.equal(halves.length, 2);
  assert.ok(halves.every((h) => h.id !== moved.id));
  const ids = halves
    .map((h) => h.id)
    .reverse()
    .join(',');
  assert.equal(call('merge', ids).rows[0].id, halves[0].id);
  const [merged] = call('merge', ids, '--apply');
  assert.equal(merged.startedAt, moved.startedAt);
  assert.equal(merged.endedAt, moved.endedAt);
  assert.equal(call('undo-entry-edit').undone, true);
  const patch = ['bulk-edit', ids, '--tag-mode', 'add', '--tags', 'shared'];
  assert.equal(call(...patch).preview, true);
  assert.ok(call(...patch, '--apply').every((r) => r.tagIds.length === 3));
  call('undo-entry-edit');
  const timer = call('repeat', halves[0].id);
  assert.equal(timer.description, b.description);
  const next = call(
    'start',
    '--switch',
    timer.id,
    '--keep',
    '--text',
    'timer 2',
  );
  assert.equal(next.extensions['lifelog.switchedFrom'].entry, timer.id);
  assert.equal(call('undo-entry-edit').undone, true);
  const stopped = call('stop', '--keep', '--id', timer.id, '--text', 'done');
  assert.equal(stopped.extensions['lifelog.timerStop'].end, stopped.endedAt);
  const deleted = call('list', '--deleted');
  for (const id of [next.id, moved.id, merged.id])
    assert.ok(deleted.some((row) => row.id === id));
  assert.equal(await read(jan), encodeDataFile([a]));
  // A malformed or unsupported projection cannot be a write permission.
  const prior = await meta();
  const before = await read(feb);
  const prefs = join(path, 'preferences.json');
  const old = await read(prefs);
  await writeFile(
    prefs,
    JSON.stringify({ ...JSON.parse(old), fixedTimeZone: 'Bad/Synthetic' }),
  );
  const failed = raw('edit', c.id, '--text', 'unsafe');
  assert.notEqual(failed.status, 0);
  assert.doesNotMatch(failed.stderr, /-> workspace_record\b/);
  assert.equal(before, await read(feb));
  assert.deepEqual(await meta(), prior);
  console.log('Native sparse writes, organization and undo passed');
} finally {
  await rm(path, { recursive: true, force: true });
}
