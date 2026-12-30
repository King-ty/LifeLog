import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  readFile,
  writeFile,
  rm,
  rename,
  symlink,
  stat,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  compactGitCache,
  recoverGitCache,
  cacheBudget,
  GIT_BUDGET,
  maintainGitCache,
} from '../../cli/repository-cache.mjs';

function git(root, args) {
  const r = spawnSync('git', ['--git-dir=' + root, ...args], {
    encoding: 'utf8',
    cwd: tmpdir(),
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-cache-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const work = join(dir, 'local'),
    remote = join(dir, 'remote.git'),
    local = join(work, '.timeflow-local');
  const root = join(local, 'repository.git');
  const state = join(local, 'state.json');
  const cli = (args, ok = true) => {
    const r = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/timeflow.mjs'),
        '--path',
        work,
        ...args,
        '--json',
      ],
      { encoding: 'utf8' },
    );
    if (!ok) {
      assert.notEqual(r.status, 0);
      return r.stderr;
    }
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  git(remote, ['init', '--bare']);
  cli(['init']);
  const item = cli([
    'add',
    '--from',
    '2012-03-01T09:00:00Z',
    '--to',
    '2012-03-01T10:00:00Z',
    '--text',
    'original',
  ]);
  cli(['remote', 'set', remote]);
  cli(['sync']);
  for (let i = 0; i < 4; i++) {
    cli(['edit', item.id, '--text', 'confirmed ' + i]);
    cli(['sync']);
  }
  const head = git(remote, ['rev-parse', 'refs/heads/main']);
  return { work, dir, remote, local, root, state, cli, head, item };
}
void test('offline cleanup keeps the exact confirmed tree, pending tombstones and backups, and the next sync can advance the same remote history', async (t) => {
  const { dir, remote, local, root, state, cli, head, item } = await setup(t);
  cli(['delete', item.id]);
  const newer = cli([
    'add',
    '--from',
    '2025-10-01T10:00:00Z',
    '--to',
    '2025-10-01T11:00:00Z',
    '--text',
    'pending',
  ]);
  cli(['backup', 'create']);
  const before = cli(['cache', 'status']);
  const initial = await readFile(state, 'utf8');
  const tree = git(root, ['rev-parse', head + '^{tree}']);
  const offline = join(dir, 'offline');
  await rename(remote, offline);
  const after = cli(['cache', 'clear']);
  assert.equal(after.verified, true);
  assert.equal(after.businessBytes, before.businessBytes);
  assert.ok(before.backupBytes > 0);
  assert.equal(after.backupBytes, before.backupBytes);
  assert.equal(await readFile(state, 'utf8'), initial);
  assert.equal(git(root, ['rev-parse', 'HEAD']), head);
  assert.equal(git(root, ['rev-parse', 'HEAD^{tree}']), tree);
  assert.equal(git(root, ['rev-list', '--count', 'HEAD']), '1');
  assert.equal(git(root, ['rev-parse', '--is-shallow-repository']), 'true');
  assert.equal(git(root, ['remote']), '');
  assert.ok(cli(['list']).some((e) => e.id === newer.id));
  assert.ok(!cli(['list']).some((e) => e.id === item.id));
  assert.ok((await stat(join(local, 'backups'))).isDirectory());
  assert.equal(
    after.reclaimedBytes,
    Math.max(0, before.gitCacheBytes - after.gitCacheBytes),
  );
  t.diagnostic(
    'Synthetic bare cache bytes ' +
      before.gitCacheBytes +
      ' -> ' +
      after.gitCacheBytes,
  );
  await rename(offline, remote);
  cli(['sync']);
  assert.equal(git(remote, ['rev-parse', 'main^']), head);
  assert.ok(
    JSON.parse(git(remote, ['show', 'main:entries/2012/03/01.json'])).find(
      (e) => e.id === item.id,
    ).deletedAt,
  );
  assert.equal(
    JSON.parse(git(remote, ['show', 'main:entries/2025/10/01.json'])).find(
      (e) => e.id === newer.id,
    ).description,
    'pending',
  );
});

void test('a stopped cache swap always reopens a verified old or new tree without changing the application state', async (t) => {
  const { local, root, state, cli, head } = await setup(t);
  const initial = await readFile(state, 'utf8');
  for (const stop of ['verified', 'moved', 'installed']) {
    await assert.rejects(
      compactGitCache(local, head, git, (stage) => {
        if (stage === stop) throw new Error('simulated power loss');
      }),
      /power loss/,
    );
    await recoverGitCache(local, git);
    assert.ok(git(root, ['rev-parse', head + '^{tree}']));
    assert.equal(await readFile(state, 'utf8'), initial);
    assert.equal(cli(['list']).length, 1);
  }
  const other = { ...JSON.parse(initial), flight: { batchId: 'unconfirmed' } };
  await writeFile(state, JSON.stringify(other));
  cli(['cache', 'clear'], false);
  assert.deepEqual(JSON.parse(await readFile(state, 'utf8')), other);
  await writeFile(state, initial);
  git(root, ['update-ref', 'refs/heads/user-data', head]);
  cli(['cache', 'clear'], false);
  assert.equal(git(root, ['rev-parse', 'refs/heads/user-data']), head);
});

void test('maintenance uses a growing budget, verifies object identity, and refuses to traverse links', async (t) => {
  assert.equal(cacheBudget(10), GIT_BUDGET);
  assert.equal(cacheBudget(GIT_BUDGET), GIT_BUDGET * 1.5);
  const { local, root, state, head } = await setup(t);
  let swaps = 0;
  const reporting = (path, args) => {
    if (args[0] === 'count-objects')
      return 'size-pack: ' + (GIT_BUDGET / 1024 + 1);
    if (args[0] === 'init') swaps++;
    return git(path, args);
  };
  await maintainGitCache(local, head, reporting);
  assert.equal(swaps, 1);
  assert.equal(git(root, ['rev-parse', 'HEAD']), head);
  await assert.rejects(compactGitCache(local, '0'.repeat(40), git), {
    code: 'cache.unconfirmed',
  });
  await symlink(state, join(root, 'external'));
  await assert.rejects(compactGitCache(local, head, git), {
    code: 'cache.unsafe',
  });
  assert.ok((await stat(state)).isFile());
});
