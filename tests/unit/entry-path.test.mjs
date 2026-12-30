import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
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
import { entryPath, validDay, DAY_FEATURE } from '../../lib/entry-path.ts';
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
  const april = 'entries/2025/04/30.json',
    may = 'entries/2025/05/01.json';
  const files = toFiles(w);
  return { w, e, april, may, files };
}
void test('UTC start selects the path across zones, offset year changes and tombstones; untrusted paths cannot escape', () => {
  const { w, e, april, files } = fixture();
  assert.ok(files[april]);
  assert.equal(
    entryPath({ ...e, startedAt: '2026-01-01T00:30:00+14:00' }),
    'entries/2025/12/31.json',
  );
  assert.equal(
    entryPath({ ...e, startedAt: '2025-12-31T23:59:59-06:00' }),
    'entries/2026/01/01.json',
  );
  e.deletedAt = e.createdAt;
  w.preferences.timeZone = 'America/Los_Angeles';
  assert.ok(JSON.parse(toFiles(w)[april])[0].deletedAt);
  assert.throws(() => entryPath({ ...e, id: '../outside' }));
  assert.throws(() => entryPath({ ...e, startedAt: '2025-03-23T01:30:00' }), {
    code: 'storage.entryDay',
  });
  assert.throws(() => fromFiles({ [april]: files[april] }), {
    code: 'storage.entryDay',
  });
  assert.equal(validDay('2024/02/29'), true);
  assert.equal(validDay('2025/02/29'), false);
  assert.equal(validDay('2025/04/31'), false);
  assert.throws(
    () => fromFiles({ ...files, [april]: JSON.stringify([e, e]) }),
    { code: 'storage.entryDay' },
  );
  assert.throws(() => fromFiles({ ...files, [april]: '[]' }), {
    code: 'storage.entryDay',
  });
  assert.throws(() => fromFiles({ ...files, [april]: JSON.stringify(e) }), {
    code: 'storage.entryDay',
  });
  assert.throws(
    () => fromFiles({ ...files, ['entries/2025/04/29.json']: files[april] }),
    { code: 'storage.entryDay' },
  );
  const manifest = JSON.parse(files['manifest.json']);
  manifest.requiredFeatures = manifest.requiredFeatures.filter(
    (x) => x !== DAY_FEATURE,
  );
  assert.throws(
    () => fromFiles({ ...files, 'manifest.json': JSON.stringify(manifest) }),
    { code: 'storage.entryDay' },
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
void test('desktop round trip uses deterministic daily documents and moves a stable ID in one provider batch', () => {
  const { w: previous, files, april: old, may, e } = fixture();
  assert.deepEqual(toFiles(previous), files);
  const state = decodeDesktopState(
    { files, meta: initialState(), version: 'initial', path: '' },
    initialState,
  );
  updateEntry(state.workspace, e.id, { description: 'new description' });
  const edited = encodeDesktopState(state, {}).files;
  assert.equal(JSON.parse(edited[old])[0].description, 'new description');
  assert.equal(toFiles(clone(previous))[old], files[old]);
  assert.deepEqual(fileChangePlan(previous, clone(previous)).changes, []);
  updateEntry(state.workspace, e.id, { startedAt: moved });
  const after = encodeDesktopState(state, {}).files;
  assert.equal(after[old], undefined);
  assert.equal(JSON.parse(after[may])[0].id, e.id);
  const plan = fileChangePlan(previous, state.workspace);
  assert.deepEqual(
    plan.changes.map((c) => c.path),
    [old, may],
  );
  assert.equal(plan.changes[0].sha, null);
  assert.equal(JSON.parse(plan.changes[1].content)[0].id, e.id);
  const actions = prepareGiteeUpload(
    { branch: 'main' },
    'test-batch',
    plan,
  ).actions;
  assert.deepEqual(
    actions.map((a) => a.action),
    ['delete', 'create'],
  );
});
void test('CLI refuses a per-record file and moves an edited entry in one ordinary Git commit', async () => {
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
    const april = 'entries/2025/04/30.json',
      may = 'entries/2025/05/01.json',
      old = 'entries/2025/04/' + e.id + '.json';
    const intact = await readFile(join(root, april), 'utf8');
    await rename(join(root, april), join(root, old));
    assert.throws(() => run('edit', e.id, '--text', 'blocked'));
    assert.equal(await readFile(join(root, old), 'utf8'), intact);
    await rename(join(root, old), join(root, april));
    run('edit', e.id, '--text', 'same month');
    assert.equal(
      JSON.parse(await readFile(join(root, april), 'utf8'))[0].description,
      'same month',
    );
    run('remote', 'set', remote);
    run('sync');
    const before = git('rev-parse', 'refs/heads/main');
    assert.equal(JSON.parse(git('show', before + ':' + april))[0].id, e.id);
    run('edit', e.id, '--from', moved);
    assert.equal(
      JSON.parse(await readFile(join(root, may), 'utf8'))[0].id,
      e.id,
    );
    await assert.rejects(stat(join(root, april)), { code: 'ENOENT' });
    run('sync');
    const after = git('rev-parse', 'refs/heads/main');
    assert.equal(git('rev-parse', after + '^'), before);
    assert.deepEqual(
      git('diff', '--no-renames', '--name-only', before, after).split('\n'),
      [april, may],
    );
    assert.equal(JSON.parse(git('show', after + ':' + may))[0].id, e.id);
    const paths = [];
    function command(_cache, args) {
      paths.push(args[0]);
      return git(...args);
    }
    const baseline = remoteSnapshot(remote, before, command);
    const previous = {
      baseline,
      baselineHead: before,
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
