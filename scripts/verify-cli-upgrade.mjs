// Convert only the files at a reviewed commit. The test repository has no
// network remote, user identity, shared hooks, signing or global config.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';
import { beforeDayFiles } from '../tests/fixtures/pre-day.mjs';
import { inspectEntryLayout } from '../lib/entry-upgrade.ts';
import { encodeDataFile } from '../lib/core.ts';

function check(r, error) {
  assert.match(r.stderr, /\[lifelog-cli\] native/, r.stderr);
  assert.doesNotMatch(r.stderr, /credential_|workspace_(?:read|commit)\b/);
  if (error) {
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes(error), r.stderr);
    return;
  }
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

for (const scenario of ['valid', 'duplicate', 'mixed', 'join']) {
  const w = await nativeWorkspace();
  try {
    const {
      snapshot: { files },
    } = beforeDayFiles();
    const path = Object.keys(files).find((k) => k.startsWith('entries/'));
    const entry = JSON.parse(files[path]);
    if (scenario === 'duplicate')
      files[path.replace('/06/', '/07/')] = files[path];
    if (scenario === 'mixed')
      files['entries/2026/04/30.json'] = encodeDataFile([entry]);
    if (scenario === 'valid')
      for (let i = 0; i < 130; i++) {
        const id = 'synthetic-row-' + String(i).padStart(4, '0');
        files['entries/2026/06/' + id + '.json'] = encodeDataFile({
          ...entry,
          id,
        });
      }
    const work = join(w.root, 'seed'),
      repo = join(w.root, 'repo.git'),
      config = join(w.root, 'gitconfig');
    await writeFile(config, '');
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: w.root,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: config,
        },
      }).trim();
    git('init', '--quiet', '-b', 'main', work);
    for (const [file, body] of Object.entries({
      ...files,
      'README.md': 'fixture',
    })) {
      const dest = join(work, file);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, body);
    }
    git('-C', work, 'add', '.');
    git(
      '-C',
      work,
      '-c',
      'user.name=Synthetic',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '--quiet',
      '-m',
      'fixture',
    );
    // Transfer the fixture over local Git transport. Copying loose objects
    // directly has intermittently failed before the upgrade could run.
    git('clone', '--quiet', '--bare', '--no-local', work, repo);
    const read = (...args) => git('--git-dir', repo, ...args);
    const head = () => read('rev-parse', 'main');
    const old = head();
    assert.equal(old, git('-C', work, 'rev-parse', 'main'));
    w.call('init');
    if (scenario === 'join') w.call('task', 'add', 'Local only');
    check(w.run('remote', 'set', repo));
    const state = await w.state();
    const failure =
      scenario === 'duplicate'
        ? 'migration.duplicates'
        : scenario === 'mixed'
          ? 'migration.invalid'
          : 'review.cancelled';
    check(w.run('sync'), failure);
    assert.equal(head(), old);
    assert.equal(await w.state(), state);
    if (scenario === 'duplicate' || scenario === 'mixed') continue;
    const result = check(
      w.run(
        'sync',
        '--yes',
        ...(scenario === 'join'
          ? ['--merge-workspace', '--backup', join(w.root, 'before.zip')]
          : []),
      ),
    );
    assert.match(result.reviewed[0], /^Convert repository layout/);
    assert.equal(result.reviewed.length, scenario === 'join' ? 2 : 1);
    assert.equal(result.head, head());
    const first = read('rev-list', '--reverse', old + '..main').split('\n')[0];
    const expected = inspectEntryLayout(files);
    assert.equal(read('show', first + ':README.md'), 'fixture');
    const paths = read('ls-tree', '-r', '--name-only', first).split('\n');
    assert.deepEqual(
      paths.sort(),
      [...Object.keys(expected.daily), 'README.md'].sort(),
    );
    for (const k of paths.filter(
      (k) => k.startsWith('entries/') || k === 'manifest.json',
    ))
      assert.deepEqual(
        JSON.parse(read('show', first + ':' + k)),
        JSON.parse(expected.daily[k]),
      );
    assert.equal((await w.portable()).entries.length, expected.moves.length);
    assert.equal(check(w.run('sync')).head, result.head);
  } finally {
    await w.close();
  }
}
console.log(
  'Reviewed conversion kept non-data files, UTC days, tombstones and local edits. Rejected duplicates and mixed layouts.',
);
