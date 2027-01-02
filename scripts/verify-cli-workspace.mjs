// Exercise the packaged workspace lifecycle without opening the user's
// workspace, credential store or a remote endpoint.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  writeFile,
  readdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { mixedWorkspace } from './fixtures/mixed-workspace.mjs';
import { fromFiles, toFiles, createWorkspace } from '../lib/core.ts';
import { buildSearchIndex, searchWorkspace } from '../lib/workspace-search.ts';
import { parseMonth } from '../lib/file-entries.ts';

if (!process.argv[2]) throw Error('Expected a packaged CLI executable');
const binary = resolve(process.argv[2]);
const root = await mkdtemp(join(tmpdir(), 'lifelog-catalog-'));
const local = join(root, '.timeflow-local');
const globalIndex = join(local, 'entry-catalog.json');
const read = async (path) => JSON.parse(await readFile(path, 'utf8'));
const native = '[lifelog-cli] native';
function raw(...args) {
  return spawnSync(binary, ['--path', root, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      LIFELOG_HOST_TRACE: '1',
      LIFELOG_HOST_EPHEMERAL_VAULT: '1',
    },
  });
}
function run(...args) {
  const r = raw('--json', ...args);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stderr.includes(native), args.join(' ') + '\n' + r.stderr);
  assert.doesNotMatch(r.stderr, /credential_read/);
  if (args[0] !== 'init')
    assert.doesNotMatch(r.stderr, /workspace_(?:read|commit)\b/);
  return { body: JSON.parse(r.stdout), trace: r.stderr };
}
async function persist(files) {
  for (const [key, raw] of Object.entries(files)) {
    const target = join(root, key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, raw);
  }
}
try {
  const first = run('init');
  assert.equal(first.body.status, 'initialized');
  const manifest = await read(join(root, 'manifest.json'));
  const defaults = await Promise.all(
    (await readdir(join(root, 'categories'))).map((f) =>
      read(join(root, 'categories', f)),
    ),
  );
  const fields = ({ name, color, icon, style, archivedAt, parentId }) => ({
    name,
    color,
    icon,
    style,
    archivedAt,
    parentId,
  });
  const byName = (a, b) => a.name.localeCompare(b.name);
  assert.deepEqual(
    defaults.map(fields).sort(byName),
    createWorkspace().categories.map(fields).sort(byName),
  );
  assert.equal(new Set(defaults.map((row) => row.id)).size, 4);
  assert.equal(run('doctor').body.workspaceId, manifest.workspaceId);
  assert.notEqual(raw('init').status, 0);
  assert.deepEqual(await read(join(root, 'manifest.json')), manifest);
  assert.equal(run('cache', 'info').body.gitCacheBytes, 0);
  assert.equal(run('cache', 'clear').body.bytes, 0);
  await rm(root, { recursive: true });
  const original = mixedWorkspace(120);
  original.entries[1].description = 'Ａｌｐｈａ café 第一个';
  original.entries[2].description = 'alpha cafe\u0301 第二个';
  original.categories[1].parentId = original.categories[0].id;
  const files = toFiles(original);
  await persist(files);
  const w = fromFiles(files);
  const firstVisit = run('doctor', '--lang', 'en');
  assert.equal(firstVisit.body.entries, w.entries.length);
  assert.equal(firstVisit.body.language, 'en');
  assert.match(firstVisit.trace, /workspace_index_page/);
  const verified = run('doctor');
  assert.doesNotMatch(verified.trace, /workspace_index_page/);
  assert.equal(verified.trace.match(/workspace_select/g)?.length, 1);
  assert.ok(verified.trace.includes('workspace_month'));
  const remaining = join(local, 'entry-months');
  const [lost, intact] = await readdir(remaining);
  const saved = await readFile(join(remaining, intact), 'utf8');
  await rm(globalIndex);
  await rm(join(remaining, lost));
  const repaired = run('status');
  assert.equal(repaired.trace.match(/workspace_index_page/g)?.length, 1);
  assert.equal(await readFile(join(remaining, intact), 'utf8'), saved);
  const month = lost.slice(0, 7).replace('-', '/');
  const checkpoint = await read(join(remaining, lost));
  assert.ok(parseMonth(checkpoint.body, month));
  const docs = buildSearchIndex(w);
  for (const [q, kind, includeDeleted, limit, offset] of [
    ['alpha café', 'entry', false, 10, 0],
    ['待办', null, true, 9, 3],
    ['日程', 'plan', true, 10, 1],
    ['合成', 'note', false, 4, 2],
    ['synthetic', null, true, 10, 0],
    ['记录', 'entry', true, 7, 8],
    ['待办', 'task', true, 3, 5],
    ['missing', null, false, 2, 0],
  ]) {
    const { body, trace } = run(
      'search',
      q,
      '--limit',
      String(limit),
      '--offset',
      String(offset),
      ...(kind ? ['--type', kind] : []),
      ...(includeDeleted ? ['--deleted'] : []),
    );
    assert.deepEqual(
      body,
      searchWorkspace(docs, q, { kind, includeDeleted, limit, offset }),
      q,
    );
    if (kind && kind !== 'entry') assert.doesNotMatch(trace, /workspace_month/);
  }
  for (const [lang, pattern] of [
    ['en', /1 result found/],
    ['zh-CN', /找到 1 项结果/],
  ]) {
    const r = raw('search', '第一个', '--lang', lang);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, pattern);
    assert.match(r.stdout, /第一个/);
  }
  // Losing one month while the summary survives must not drop its other days.
  await rm(join(remaining, lost));
  const date = month.replace('/', '-') + '-04';
  const added = run(
    'add',
    '--from',
    date + 'T12:00:00Z',
    '--to',
    date + 'T12:30:00Z',
    '--text',
    'synthetic repair',
    '--timezone',
    'UTC',
  );
  assert.equal(added.trace.match(/workspace_index_page/g)?.length, 1);
  assert.equal(added.trace.match(/workspace_record/g)?.length, 1);
  assert.equal(run('doctor').body.entries, w.entries.length + 1);
  // No local state or authorization to write on a broken new checkout.
  await rm(local, { recursive: true });
  const paths = Object.keys(files).filter((k) => k.startsWith('entries/'));
  const a = paths[0],
    b = paths.find((k) => k.slice(8, 15) !== a.slice(8, 15));
  const duplicates = JSON.parse(files[b]);
  duplicates[0].id = JSON.parse(files[a])[0].id;
  await persist({ [b]: JSON.stringify(duplicates) });
  const bad = raw('doctor');
  assert.notEqual(bad.status, 0);
  assert.doesNotMatch(bad.stderr, /workspace_(?:commit|record)\b/);
  await assert.rejects(readFile(join(local, 'state.json')), { code: 'ENOENT' });
  console.log(
    'Packaged initialization, monthly recovery, diagnostics, search and duplicate rejection passed',
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
