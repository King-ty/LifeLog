import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtemp,
  mkdir,
  rm,
  writeFile,
  readFile,
  stat,
  symlink,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  addEntry,
  updateEntry,
  workspaceFingerprint,
  fromFiles,
  toFiles,
  report,
} from '../../lib/core.ts';
import { addTask } from '../../lib/tasks.ts';
import { entryPath } from '../../lib/entry-path.ts';
import { migratePaths } from '../../cli/migrate-paths.mjs';
import { migrationPlan } from '../../cli/path-migration.mjs';
import { inRepository } from '../../cli/path-repository.mjs';

async function write(path, text) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}
const read = (path) => readFile(path, 'utf8');
function exec(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...options });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trimEnd();
}
async function fixture(t, withGit = false) {
  const temp = await mkdtemp(join(tmpdir(), 'lifelog-archive-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dir = join(temp, 'workspace'),
    local = join(dir, '.timeflow-local'),
    remote = join(temp, 'remote.git');
  const cli = (args, fail = false) => {
    const r = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/timeflow.mjs'),
        '--path',
        dir,
        '--lang',
        'en',
        ...args,
        '--json',
      ],
      { encoding: 'utf8' },
    );
    if (fail) {
      assert.notEqual(r.status, 0);
      return r.stderr;
    }
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  cli(['init']);
  const w = cli(['export']).workspace;
  const task = addTask(w, { title: 'synthetic task' }, 'sample');
  const make = (start, end) =>
    addEntry(
      w,
      {
        startedAt: start,
        endedAt: end,
        timeZone: 'Asia/Shanghai',
        description: 'synthetic',
        taskId: task.id,
        tags: ['test'],
      },
      'synthetic',
    );
  const item = make('2025-04-30T16:30:00.000Z', '2025-04-30T17:01:00.000Z');
  const deleted = make('2025-04-30T18:00:00.000Z', '2025-04-30T18:03:00.000Z');
  updateEntry(w, deleted.id, { deletedAt: '2025-05-03T00:00:00.000Z' });
  make('2025-05-01T11:00:00.000Z', null);
  const files = toFiles(w);
  const old = (e) => 'entries/2025/09/' + e.id + '.json';
  for (const e of w.entries) {
    const p = entryPath(e);
    files[old(e)] = files[p];
    delete files[p];
  }
  for (const [p, body] of Object.entries(files))
    await write(join(dir, p), body);
  const git = (...args) =>
    exec('git', [
      '--git-dir=' + remote,
      '-c',
      'user.name=LifeLog',
      '-c',
      'user.email=synthetic@example.invalid',
      ...args,
    ]);
  if (withGit) {
    // A real bare repository, with an unrelated tracked file.
    git('init', '--bare', '--quiet');
    await write(join(dir, 'README.md'), 'unchanged');
    git('--work-tree=' + dir, 'add', '--all');
    const tree = git('write-tree');
    const head = git('commit-tree', tree, '-m', 'initial synthetic records');
    git('update-ref', 'refs/heads/main', head);
    cli(['remote', 'set', remote]);
  }
  const base = ['migrate-paths', ...(withGit ? ['--git'] : [])];
  const preview = (...extra) => cli([...base, ...extra]);
  const apply = (v, ...extra) =>
    cli([...base, ...extra, '--apply', '--expect-review', v]);
  const undo = (id) => ['--rollback', id];
  return {
    temp,
    dir,
    local,
    remote,
    cli,
    git,
    w,
    item,
    old,
    files,
    base,
    preview,
    apply,
    undo,
  };
}

void test('local migration changes only paths, preserves time, links, running timers and tombstones, and supports a verified reversal', async (t) => {
  const { dir, local, w, item, old, preview, apply, undo, cli } =
    await fixture(t);
  const first = preview();
  assert.equal(first.moves.length, 3);
  assert.deepEqual(first.summary, {
    entries: 3,
    removed: 1,
    running: 1,
    elapsedMs: 1860000,
  });
  assert.ok(
    first.moves.some(
      (m) =>
        m.from === old(item) && m.to === 'entries/2025/04/' + item.id + '.json',
    ),
  );
  const previous = await read(join(dir, old(item)));
  assert.equal(JSON.stringify(first).includes('synthetic task'), false);
  const result = apply(first.version);
  assert.equal(result.verified, true);
  assert.equal(await read(join(dir, entryPath(item))), previous);
  await assert.rejects(stat(join(dir, old(item))), { code: 'ENOENT' });
  const protectedFile = JSON.parse(
    await read(join(local, 'path-backups', result.backup + '.json')),
  );
  assert.equal(protectedFile.format, 'lifelog-path-receipt-v1');
  assert.equal(protectedFile.workspace, undefined);
  assert.equal(protectedFile.migration.moves.length, 3);
  assert.ok(!JSON.stringify(protectedFile).includes('synthetic task'));
  const after = cli(['export']).workspace;
  assert.equal(workspaceFingerprint(after), workspaceFingerprint(w));
  assert.deepEqual(
    report(after, '2025-05-01', '2025-05-01', 'Asia/Shanghai'),
    report(w, '2025-05-01', '2025-05-01', 'Asia/Shanghai'),
  );
  assert.equal(preview().moves.length, 0);
  assert.equal(apply(preview().version).applied, 0);
  const reverse = undo(result.backup);
  assert.equal(apply(preview(...reverse).version, ...reverse).applied, 3);
  assert.equal(await read(join(dir, old(item))), previous);
  assert.equal(preview().moves.length, 3);
});

void test('same-ID duplicates are reported separately from divergent versions, and neither is auto-selected', async (t) => {
  const { dir, files, item, old, preview, cli, base } = await fixture(t);
  const p = join(dir, entryPath(item));
  await write(p, files[old(item)]);
  const identical = preview();
  assert.equal(identical.blocked, true);
  assert.deepEqual(
    identical.duplicates.map((d) => d.identical),
    [true],
  );
  await write(p, JSON.stringify({ ...item, description: 'different' }));
  assert.equal(preview().duplicates[0].identical, false);
  assert.match(
    cli([...base, '--apply', '--expect-review', 'a'.repeat(64)], true),
    /same ID/,
  );
  assert.equal(await read(join(dir, old(item))), files[old(item)]);
});

void test('a stale review, an interrupted journal and damaged or linked protection files cannot silently replace records', async (t) => {
  const { dir, local, files, item, old, preview, cli, base } = await fixture(t);
  const v = preview().version;
  await write(
    join(dir, old(item)),
    JSON.stringify({ ...item, description: 'edited by an old client' }),
  );
  assert.match(
    cli([...base, '--apply', '--expect-review', v], true),
    /changed/,
  );
  await write(join(dir, old(item)), files[old(item)]);
  const path = join(local, 'path-backups', v + '.json');
  await write(path, JSON.stringify({ invalid: true }));
  assert.ok(cli([...base, '--apply', '--expect-review', v], true));
  assert.equal(await read(join(dir, old(item))), files[old(item)]);
  await rm(path);
  await symlink(join(dir, old(item)), path);
  assert.ok(cli([...base, '--apply', '--expect-review', v], true));
  await rm(path);
  const statePath = join(local, 'state.json');
  const commands = {
    dir,
    local,
    statePath,
    lock: (fn) => fn(),
    acquireLock: async () => () => {},
    readWorkspaceText: async (p) =>
      read(p).catch((e) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      }),
    scan: async () => files,
    atomicWorkspace: write,
    recover: async () => {
      const tx = JSON.parse(await read(join(local, 'transaction.json')));
      await write(join(dir, entryPath(item)), tx.files[entryPath(item)]);
      throw new Error('simulated power loss');
    },
  };
  await assert.rejects(
    migratePaths({ apply: true, 'expect-review': v }, commands),
    /power loss/,
  );
  assert.equal(await read(join(dir, entryPath(item))), files[old(item)]);
  assert.equal(await read(join(dir, old(item))), files[old(item)]);
  await write(
    join(dir, old(item)),
    JSON.stringify({ ...item, description: 'concurrent after crash' }),
  );
  assert.match(cli(['doctor'], true), /journal were preserved/);
  assert.equal(
    JSON.parse(await read(join(dir, old(item)))).description,
    'concurrent after crash',
  );
  await write(join(dir, old(item)), files[old(item)]);
  assert.equal(cli(['doctor']).entries, 3);
  assert.equal(preview().moves.length, 0);
  await assert.rejects(stat(join(dir, old(item))), { code: 'ENOENT' });
});

void test('Git migration is a normal child commit, preserving original blobs, unrelated files, history, and a separate local layout', async (t) => {
  const { git, dir, old, item, preview, apply, undo, cli } = await fixture(
    t,
    true,
  );
  const ref = 'refs/heads/main';
  const before = git('rev-parse', ref);
  const plan = preview();
  assert.equal(git('rev-parse', ref), before);
  const result = apply(plan.version);
  assert.equal(result.applied, 3);
  assert.equal(git('rev-parse', ref + '^'), before);
  assert.equal(
    git('rev-parse', ref + ':' + entryPath(item)),
    git('rev-parse', before + ':' + old(item)),
  );
  assert.equal(git('show', ref + ':README.md'), 'unchanged');
  assert.equal(git('rev-parse', ref), result.commit);
  assert.equal(preview().moves.length, 0);
  assert.ok(await read(join(dir, old(item))));
  const rollback = undo(result.backup);
  const reverted = apply(preview(...rollback).version, ...rollback);
  assert.equal(git('rev-parse', ref + '^'), result.commit);
  assert.equal(
    git('rev-parse', reverted.commit + '^{tree}'),
    git('rev-parse', before + '^{tree}'),
  );
  assert.equal(git('rev-list', '--count', ref), '3');
  cli(['sync']);
  assert.equal(git('rev-parse', ref), reverted.commit);
});

void test('a competing Git commit before publication wins, even with exactly the same workspace content', async (t) => {
  const { git, remote, w, base, preview, cli } = await fixture(t, true);
  const ref = 'refs/heads/main';
  const prior = preview();
  const old = git('rev-parse', ref);
  const other = git(
    'commit-tree',
    git('rev-parse', old + '^{tree}'),
    '-p',
    old,
    '-m',
    'concurrent',
  );
  const intercepted = (cache, args, options) => {
    if (args[0] === 'push') git('update-ref', ref, other, old);
    return exec('git', ['--git-dir=' + cache, ...args], options);
  };
  await assert.rejects(
    inRepository(
      { url: remote, branch: 'main' },
      intercepted,
      async ({ files, head, publish }) => {
        assert.equal(
          workspaceFingerprint(fromFiles(files)),
          workspaceFingerprint(w),
        );
        publish(
          migrationPlan(files, {
            workspaceId: w.manifest.workspaceId,
            key: 'fixture',
            head,
          }),
        );
      },
    ),
    { code: 'migration.changed' },
  );
  assert.equal(git('rev-parse', ref), other);
  assert.match(
    cli([...base, '--apply', '--expect-review', prior.version], true),
    /changed/,
  );
  assert.equal(git('rev-parse', ref), other);
});
