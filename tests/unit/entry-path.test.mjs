import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  addEntry,
  createWorkspace,
  fromFiles,
  toFiles,
  updateEntry,
  clone,
} from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import { entryPath, locationsOf } from '../../lib/entry-path.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
} from '../../lib/desktop-state.ts';
import { remoteSnapshot } from '../../cli/git-snapshot.mjs';
import { fileChangePlan } from '../../lib/github-upload.ts';
import { prepareGiteeUpload } from '../../lib/gitee.ts';

const start = '2025-05-01T00:30:00+08:00';
const moved = '2025-05-02T00:30:00+08:00';
const end = '2025-05-02T00:45:00+08:00';
function fixture() {
  const w = createWorkspace();
  const e = addEntry(
    w,
    { startedAt: start, endedAt: end, timeZone: 'Asia/Shanghai' },
    'sample',
  );
  e.createdAt = '2025-09-01T00:00:00Z';
  const april = 'entries/2025/04/' + e.id + '.json',
    may = 'entries/2025/05/' + e.id + '.json',
    old = 'entries/2025/09/' + e.id + '.json';
  const files = toFiles(w);
  return { w, e, april, may, old, files };
}
function legacy() {
  const f = fixture();
  f.files[f.old] = f.files[f.april];
  delete f.files[f.april];
  return { ...f, previous: fromFiles(f.files) };
}
void test('UTC start selects the path across zones, offset year changes and tombstones; untrusted paths cannot escape', () => {
  const { w, e, april, files } = fixture();
  assert.ok(files[april]);
  assert.equal(
    entryPath({ ...e, startedAt: '2026-01-01T00:30:00+14:00' }),
    'entries/2025/12/' + e.id + '.json',
  );
  assert.equal(
    entryPath({ ...e, startedAt: '2025-12-31T23:59:59-06:00' }),
    'entries/2026/01/' + e.id + '.json',
  );
  e.deletedAt = e.createdAt;
  w.preferences.timeZone = 'America/Los_Angeles';
  assert.ok(JSON.parse(toFiles(w)[april]).deletedAt);
  assert.throws(() => entryPath({ ...e, id: '../outside' }));
  assert.throws(() =>
    entryPath(e, { [e.id]: { month: '2025/04', folder: '2025/13' } }),
  );
  assert.throws(() =>
    fromFiles({
      ...files,
      ['entries/2025/01/other-identifier.json']: files[april],
    }),
  );
  assert.throws(() =>
    fromFiles({
      ...files,
      ['entries/2025/01/' + e.id + '.json']: files[april],
    }),
  );
});
void test('unchanged legacy locations survive desktop decode, metadata changes and a cached snapshot; an intentional UTC month edit moves the same ID in one provider batch', () => {
  const { previous, files, old, may, e } = legacy();
  assert.deepEqual(toFiles(previous), files);
  const state = decodeDesktopState(
    { files, meta: initialState(), version: 'initial', path: '' },
    initialState,
  );
  updateEntry(state.workspace, e.id, { description: 'new description' });
  const edited = encodeDesktopState(state, {}).files;
  assert.equal(JSON.parse(edited[old]).description, 'new description');
  assert.equal(
    toFiles(clone(previous), locationsOf(previous))[old],
    files[old],
  );
  assert.deepEqual(fileChangePlan(previous, clone(previous)).changes, []);
  updateEntry(state.workspace, e.id, { startedAt: moved });
  const after = encodeDesktopState(state, {}).files;
  assert.equal(after[old], undefined);
  assert.equal(JSON.parse(after[may]).id, e.id);
  const plan = fileChangePlan(previous, state.workspace);
  assert.deepEqual(
    plan.changes.map((c) => c.path),
    [may, old],
  );
  assert.equal(plan.changes[1].sha, null);
  assert.equal(JSON.parse(plan.changes[0].content).id, e.id);
  const actions = prepareGiteeUpload(
    { branch: 'main' },
    'test-batch',
    plan,
  ).actions;
  assert.deepEqual(
    actions.map((a) => a.action),
    ['create', 'delete'],
  );
  assert.deepEqual(plan.locations, {});
});
void test('CLI reads an old folder without migrating it and moves an edited entry in one ordinary Git commit', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'lifelog-month-'));
  const root = join(temp, 'local'),
    remote = join(temp, 'remote.git');
  const run = (...args) =>
    execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        'cli/timeflow.mjs',
        '--path',
        root,
        ...args,
        '--json',
      ],
      { encoding: 'utf8' },
    );
  const git = (...args) =>
    execFileSync('git', ['--git-dir', remote, ...args], {
      encoding: 'utf8',
    }).trim();
  try {
    execFileSync('git', ['init', '--bare', '--quiet', remote]);
    run('init');
    const e = JSON.parse(
      run('add', '--from', start, '--to', end, '--text', 'sample'),
    );
    const april = 'entries/2025/04/' + e.id + '.json',
      may = 'entries/2025/05/' + e.id + '.json',
      old = 'entries/2025/09/' + e.id + '.json';
    await mkdir(join(root, 'entries/2025/09'), { recursive: true });
    await rename(join(root, april), join(root, old));
    run('edit', e.id, '--text', 'same month');
    assert.equal(
      JSON.parse(await readFile(join(root, old), 'utf8')).description,
      'same month',
    );
    run('remote', 'set', remote);
    run('sync');
    const before = git('rev-parse', 'refs/heads/main');
    assert.equal(JSON.parse(git('show', before + ':' + april)).id, e.id);
    run('edit', e.id, '--from', moved);
    assert.equal(JSON.parse(await readFile(join(root, may), 'utf8')).id, e.id);
    await assert.rejects(stat(join(root, old)), { code: 'ENOENT' });
    run('sync');
    const after = git('rev-parse', 'refs/heads/main');
    assert.equal(git('rev-parse', after + '^'), before);
    assert.deepEqual(
      git('diff', '--no-renames', '--name-only', before, after).split('\n'),
      [april, may],
    );
    assert.equal(JSON.parse(git('show', after + ':' + may)).id, e.id);
    const paths = [];
    function command(_cache, args) {
      paths.push(args[0]);
      return git(...args);
    }
    const baseline = remoteSnapshot(remote, before, command);
    const previous = {
      baseline,
      baselineHead: before,
      baselineLocations: locationsOf(baseline),
    };
    paths.length = 0;
    assert.deepEqual(
      remoteSnapshot(remote, before, command, previous),
      baseline,
    );
    assert.deepEqual(paths, []);
    const loaded = [];
    const updated = remoteSnapshot(
      remote,
      after,
      command,
      previous,
      (_cache, ids) => {
        loaded.push(...ids);
        return new Map(
          ids.map((id) => [id, git('cat-file', 'blob', id) + '\n']),
        );
      },
    );
    assert.deepEqual(paths, ['diff-tree']);
    assert.deepEqual(loaded, [git('rev-parse', after + ':' + may)]);
    assert.deepEqual(
      toFiles(updated),
      toFiles(remoteSnapshot(remote, after, command)),
    );
    const client = join(temp, 'reader');
    const runClient = (...args) =>
      execFileSync(
        process.execPath,
        [
          '--experimental-strip-types',
          'cli/timeflow.mjs',
          '--path',
          client,
          ...args,
          '--json',
        ],
        { encoding: 'utf8' },
      );
    runClient('init');
    runClient('remote', 'set', remote);
    runClient('sync');
    const repository = join(client, '.timeflow-local', 'repository.git');
    assert.equal(
      execFileSync(
        'git',
        ['--git-dir', repository, 'rev-parse', '--is-shallow-repository'],
        { encoding: 'utf8' },
      ).trim(),
      'true',
    );
    assert.equal(JSON.parse(runClient('list'))[0].id, e.id);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
