import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

void test('CLI search supports types, trash, paging, English and JSON while leaving the workspace unchanged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeflow-search-'));
  const run = (args, json = true) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/timeflow.mjs'),
        '--path',
        dir,
        ...args,
        ...(json ? ['--json'] : []),
      ],
      { encoding: 'utf8' },
    );
  const ok = (args) => {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  try {
    ok(['init']);
    const task = ok(['task', 'add', 'Search release']);
    const note = ok(['note', 'add', '--text', 'Search release notes']);
    ok(['note', 'delete', note.id]);
    const statePath = join(dir, '.timeflow-local/state.json');
    const before = await readFile(statePath, 'utf8');
    const found = ok(['search', 'RELEASE']);
    assert.equal(found.total, 1);
    assert.equal(found.items[0].id, task.id);
    assert.equal(
      ok(['search', 'release', '--deleted', '--type', 'note']).items[0].id,
      note.id,
    );
    assert.equal(
      ok(['search', 'release', '--deleted', '--limit', '1', '--offset', '1'])
        .items.length,
      1,
    );
    assert.equal(ok(['search', 'release', '--offset', '99']).items.length, 0);
    assert.deepEqual(ok(['search', 'release', '--lang', 'en']), found);
    const english = run(['search', 'release', '--lang', 'en'], false);
    assert.equal(english.status, 0, english.stderr);
    assert.match(english.stdout, /1 result found/);
    assert.match(english.stdout, /Search release/);
    assert.equal(run(['search']).status, 2);
    assert.equal(run(['search', 'release', '--limit', '-1']).status, 2);
    assert.equal(run(['search', 'release', '--offset', 'NaN']).status, 2);
    assert.equal(run(['search', 'release', '--type', 'bogus']).status, 2);
    assert.equal(await readFile(statePath, 'utf8'), before);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
