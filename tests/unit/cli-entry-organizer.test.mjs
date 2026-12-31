import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
void test('CLI previews, saves and reopens structural edits and undo without automatic snapshots; grouped Git conflicts resolve atomically', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-entry-edit-')),
    a = join(root, 'a'),
    b = join(root, 'b'),
    remote = join(root, 'remote.git');
  const run = (path, args) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/lifelog.mjs'),
        '--path',
        path,
        '--timezone',
        'UTC',
        ...args,
        '--json',
      ],
      { encoding: 'utf8', timeout: 20000 },
    );
  const ok = (path, args) => {
    const r = run(path, args);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  try {
    const git = spawnSync('git', ['init', '--bare', remote], {
      encoding: 'utf8',
    });
    assert.equal(git.status, 0, git.stderr);
    ok(a, ['init']);
    const e = ok(a, [
      'add',
      '--from',
      '2025-01-01T09:00',
      '--to',
      '2025-01-01T11:00',
      '--text',
      'Work',
    ]);
    const preview = ok(a, ['split', e.id, '--at', '2025-01-01T10:00']);
    assert.equal(preview.preview, true);
    assert.equal(ok(a, ['list']).length, 1);
    const pieces = ok(a, [
      'split',
      e.id,
      '--at',
      '2025-01-01T10:00',
      '--apply',
    ]);
    assert.equal(pieces.length, 2);
    assert.deepEqual(ok(a, ['backup', 'list']), []);
    const merged = ok(a, [
      'merge',
      pieces.map((e) => e.id).join(','),
      '--apply',
    ]);
    assert.equal(merged.length, 1);
    assert.equal(ok(a, ['list']).length, 1);
    ok(a, ['undo-entry-edit']);
    assert.equal(ok(a, ['list']).length, 2);
    ok(a, [
      'bulk-edit',
      pieces.map((e) => e.id).join(','),
      '--tag-mode',
      'add',
      '--tags',
      'focus',
      '--apply',
    ]);
    assert.ok(ok(a, ['list']).every((e) => e.tagIds.length === 1));
    ok(a, ['undo-entry-edit']);
    assert.ok(ok(a, ['list']).every((e) => e.tagIds.length === 0));
    const timer = ok(a, ['repeat', pieces[0].id]);
    assert.equal(timer.endedAt, null);
    ok(a, ['stop', '--keep']);
    ok(a, ['remote', 'set', remote, '--branch', 'main']);
    ok(a, ['sync', '--yes']);
    ok(b, ['init']);
    ok(b, ['remote', 'set', remote, '--branch', 'main']);
    ok(b, ['sync', '--yes']);
    const source = pieces[1];
    ok(a, ['split', source.id, '--at', '2025-01-01T10:20', '--apply']);
    ok(b, ['split', source.id, '--at', '2025-01-01T10:40', '--apply']);
    ok(a, ['sync', '--yes']);
    assert.notEqual(run(b, ['sync', '--yes']).status, 0);
    const conflicts = ok(b, ['conflicts', 'list']);
    assert.ok(conflicts.length >= 5);
    assert.equal(new Set(conflicts.map((c) => c.groupId)).size, 1);
    ok(b, ['conflicts', 'resolve', conflicts[0].id, '--use', 'local']);
    assert.equal(ok(b, ['conflicts', 'list']).length, 0);
    ok(b, ['sync', '--yes']);
    ok(a, ['sync', '--yes']);
    assert.deepEqual(
      ok(a, ['list'])
        .map((e) => e.id)
        .sort(),
      ok(b, ['list'])
        .map((e) => e.id)
        .sort(),
    );
    const historical = ok(a, ['list']).filter((e) =>
      e.startedAt.startsWith('2025-01-01'),
    );
    assert.equal(
      historical.reduce(
        (n, e) => n + Date.parse(e.endedAt) - Date.parse(e.startedAt),
        0,
      ),
      7200000,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
