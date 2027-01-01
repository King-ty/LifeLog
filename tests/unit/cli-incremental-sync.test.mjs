import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fromFiles } from '../../lib/core.ts';
import { fileBaseVersion } from '../../lib/file-base-version.ts';

void test('manual CLI sync skips cold files and an explicit check safely recovers external edits', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lifelog-daily-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = process.env.LIFELOG_TEST_CLI;
  const env = {
    ...process.env,
    LIFELOG_HOST_EPHEMERAL_VAULT: '1',
    LIFELOG_HOST_TRACE: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(root, 'empty.gitconfig'),
  };
  const bare = join(root, 'repo.git');
  const git = (...args) =>
    execFileSync('git', ['--git-dir', bare, ...args], {
      env,
      encoding: 'utf8',
    }).trim();
  git('init', '--bare', '--quiet');
  const client =
    (name) =>
    (args, mode = 'ok') => {
      const res = spawnSync(
        bin || process.execPath,
        [
          ...(bin
            ? []
            : ['--experimental-strip-types', resolve('cli/lifelog.mjs')]),
          '--path',
          join(root, name),
          ...args,
          '--json',
        ],
        { env, encoding: 'utf8' },
      );
      assert.equal(
        res.status,
        mode === 'error' ? 2 : 0,
        res.stderr || res.stdout,
      );
      if (mode === 'error') return;
      if (['push', 'clean', 'receive'].includes(mode)) {
        assert.doesNotMatch(res.stderr, /-> workspace_(read|commit)\b/);
        if (mode === 'push')
          assert.match(res.stderr, /-> workspace_entry_sync\b/);
        else if (mode === 'receive')
          assert.match(res.stderr, /-> workspace_record\b/);
        else assert.doesNotMatch(res.stderr, /-> workspace_entry_sync\b/);
      }
      return res.stdout.trim() ? JSON.parse(res.stdout) : undefined;
    };
  const a = client('local'),
    b = client('peer');
  const sync = ['sync', '--yes'];
  const add = (day) =>
    a([
      'add',
      '--from',
      day + 'T12:15:00Z',
      '--to',
      day + 'T12:30:00Z',
      '--text',
      'synthetic',
      '--timezone',
      'UTC',
    ]);
  a(['init']);
  const cold = add('2010-03-04');
  assert.equal(a(['check']).entries, 1);
  a(['remote', 'set', bare]);
  const first = a(sync);
  b(['init']);
  b(['remote', 'set', bare]);
  b(sync);
  add('2026-11-03');
  const second = a(sync, 'push');
  assert.equal(
    git('diff', '--name-only', first.head, second.head),
    'entries/2026/11/03.json',
  );
  assert.equal(a(sync, 'clean').head, second.head);
  const path = join(root, 'local', 'entries', '2010', '03', '04.json');
  const rows = JSON.parse(await readFile(path, 'utf8'));
  rows[0].description = 'external change 中文🙂 e\u0301';
  await writeFile(path, JSON.stringify(rows));
  assert.equal(a(sync, 'clean').head, second.head);
  assert.equal(a(['check']).pending, true);
  assert.equal(git('rev-parse', 'main'), second.head);
  const last = a(sync, 'push');
  assert.equal(
    git('diff', '--name-only', second.head, last.head),
    'entries/2010/03/04.json',
  );
  assert.equal(a(['check']).pending, false);
  assert.equal(b(sync, 'receive').head, last.head);
  const [copy] = JSON.parse(
    await readFile(
      join(root, 'peer', 'entries', '2010', '03', '04.json'),
      'utf8',
    ),
  );
  assert.equal(copy.id, cold.id);
  assert.equal(copy.description, rows[0].description);
  // The packaged runtime and the GUI must agree on UTF-16 marks and UTF-8
  // sizes, including surrogate pairs and combining characters.
  const paths = git('ls-tree', '-r', '--name-only', last.head).split(/\r?\n/);
  const snapshot = fromFiles(
    Object.fromEntries(paths.map((p) => [p, git('show', last.head + ':' + p)])),
  );
  assert.ok(snapshot);
  const expected = fileBaseVersion(snapshot);
  for (const name of ['local', 'peer']) {
    const state = JSON.parse(
      await readFile(join(root, name, '.timeflow-local', 'state.json'), 'utf8'),
    );
    assert.equal(state.baseline.checksum, expected);
  }
  // Missing files are never a tombstone. A failed check cannot advance the
  // base, publish a deletion or rewrite the out-of-band files.
  await writeFile(path, '{');
  a(['check'], 'error');
  assert.equal(await readFile(path, 'utf8'), '{');
  await rm(path);
  a(['check'], 'error');
  assert.equal(git('rev-list', '--all', '--count'), '3');
  await writeFile(path, JSON.stringify(rows));
  assert.equal(a(['check']).pending, false);
});
