import { exportDoc } from '../fixtures/cli-export.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  backup,
  initialState,
  restoreBackupState,
} from '../../lib/browser-store.ts';
import { saveTemplate, deleteTemplate } from '../../lib/activity-templates.ts';
import { clone, updateEntry, workspaceFingerprint } from '../../lib/core.ts';

async function clients(t) {
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-restore-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const remote = join(dir, 'origin.git');
  function git(...args) {
    const r = spawnSync('git', ['--git-dir=' + remote, ...args], {
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  }
  function cli(client, args, fail = false) {
    const r = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/lifelog.mjs'),
        '--path',
        join(dir, client),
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
  }
  const exportFrom = (client) =>
    exportDoc((a) =>
      Promise.resolve(
        spawnSync(
          process.execPath,
          [
            '--experimental-strip-types',
            resolve('cli/lifelog.mjs'),
            '--path',
            join(dir, client),
            ...a,
            '--json',
          ],
          { encoding: 'utf8' },
        ),
      ),
    );
  const state = async (client) =>
    JSON.parse(
      await readFile(
        join(dir, client, '.timeflow-local', 'state.json'),
        'utf8',
      ),
    );
  const holder = { file: join(dir, 'portable.zip') };
  let serial = 0;
  const convert = (value) => {
    serial++;
    const raw = join(dir, `portable-${serial}.json`);
    const out = join(dir, `portable-${serial}.zip`);
    writeFileSync(raw, JSON.stringify(value));
    const conv = spawnSync(process.execPath, [
      '--experimental-strip-types',
      resolve('cli/lifelog.mjs'),
      '--path',
      dir,
      'convert-backup',
      raw,
      '--output',
      out,
      '--json',
    ]);
    assert.equal(conv.status, 0, conv.stderr);
    return out;
  };
  let file = holder.file;
  const connect = (client) => cli(client, ['remote', 'set', remote]);
  const importFile = async (client, value) => {
    file = convert(value);
    holder.file = file;
    void writeFile;
    cli(client, ['init']);
    const replaceArgs = ['import', file, '--replace'];
    const reviewToken = cli(client, [...replaceArgs, '--preview']).version;
    cli(client, [...replaceArgs, '--expect-review', reviewToken]);
    assert.equal((await state(client)).remote, null);
  };
  git('init', '--bare');
  cli('one', ['init']);
  const item = cli('one', [
    'add',
    '--from',
    '2020-03-05T12:00:00Z',
    '--to',
    '2020-03-05T13:00:00Z',
    '--text',
    'original',
  ]);
  const removed = cli('one', [
    'add',
    '--from',
    '2019-03-05T12:00:00Z',
    '--to',
    '2019-03-05T13:00:00Z',
    '--text',
    'removed',
  ]);
  connect('one');
  cli('one', ['sync', '--yes']);
  return {
    cli,
    remote,
    git,
    item,
    removed,
    connect,
    importFile,
    file: () => file,
    convert,
    state,
    exportFrom,
  };
}

void test('CLI to GUI to a new CLI: offline edits and a tombstone merge with the original branch without exporting an origin path', async (t) => {
  const { cli, remote, item, removed, connect, importFile, state, exportFrom } =
    await clients(t);
  const json = await exportFrom('one');
  assert.ok(!JSON.stringify(json).includes(remote));
  assert.match(json.recovery.linkedRemoteKey, /^git-local:[a-f0-9]{64}$/);
  const device = initialState();
  restoreBackupState(device, json);
  assert.equal(device.remote, null);
  assert.equal(device.recoveryPending, true);
  updateEntry(device.workspace, item.id, { description: 'offline' });
  updateEntry(device.workspace, removed.id, {
    deletedAt: '2026-12-01T09:00:00.000Z',
  });
  await importFile('two', backup(device));
  const offline = await exportFrom('two');
  assert.equal(
    workspaceFingerprint(offline.workspace),
    workspaceFingerprint(device.workspace),
  );
  assert.equal(offline.recovery.baselineHead, json.recovery.baselineHead);
  cli('one', ['edit', item.id, '--to', '2020-03-05T13:45:00Z']);
  cli('one', ['sync', '--yes']);
  connect('two');
  assert.equal((await state('two')).recoveryPending, true);
  cli('two', ['sync', '--yes']);
  assert.ok(!(await state('two')).recoveryPending);
  cli('one', ['sync', '--yes']);
  const result = await exportFrom('one');
  const row = result.workspace.entries.find((e) => e.id === item.id);
  assert.equal(row.description, 'offline');
  assert.equal(Date.parse(row.endedAt), Date.parse('2020-03-05T13:45:00Z'));
  assert.ok(
    result.workspace.entries.find((e) => e.id === removed.id).deletedAt,
  );
  assert.deepEqual(result.recovery.conflicts, []);
});

void test('an older unlinked backup opens offline and a different branch cannot reuse the old progress', async (t) => {
  const { cli, remote, importFile, state, exportFrom } = await clients(t);
  const original = await exportFrom('one');
  await importFile('older', original.workspace);
  assert.equal((await state('older')).baseline, null);
  assert.equal(
    workspaceFingerprint((await exportFrom('older')).workspace),
    workspaceFingerprint(original.workspace),
  );
  await importFile('other', original);
  cli('other', ['remote', 'set', remote, '--branch', 'different']);
  const meta = await state('other');
  assert.equal(meta.baseline, null);
  assert.equal(meta.baselineHead, null);
  assert.ok(!meta.recoveryPending);
  assert.match(cli('other', ['sync'], true), /merge-workspace/);
});

void test('CLI verifies a restored receipt against actual Git history, even after another commit, without republishing', async (t) => {
  const { git, item, cli, connect, importFile, state, exportFrom } =
    await clients(t);
  const file = await exportFrom('one');
  const expectedHead = file.recovery.baselineHead;
  const batchId = 'synthetic-batch';
  const tree = git('rev-parse', expectedHead + '^{tree}');
  const commit = (message, parent) =>
    git(
      '-c',
      'user.name=LifeLog',
      '-c',
      'user.email=synthetic@example.invalid',
      'commit-tree',
      tree,
      '-p',
      parent,
      '-m',
      message,
    );
  const ack = commit('TimeFlow-Batch: ' + batchId, expectedHead);
  const head = commit('another change', ack);
  git('update-ref', 'refs/heads/main', head, expectedHead);
  const captured = clone(file.workspace);
  file.recovery.flight = {
    expectedHead,
    batchId,
    captured,
    sent: clone(captured),
    upload: { token: 'secret-marker' },
  };
  await importFile('two', file);
  assert.ok(!JSON.stringify(await state('two')).includes('secret-marker'));
  connect('two');
  cli('two', ['sync', '--yes']);
  assert.equal(git('rev-parse', 'refs/heads/main'), head);
  assert.equal((await state('two')).flight, null);
  assert.equal(
    (await exportFrom('two')).workspace.entries.find((e) => e.id === item.id)
      .description,
    'original',
  );
});

void test('CLI previews are read-only and bound to both the local revision and selected restore file', async (t) => {
  const ctx = await clients(t);
  const { cli, importFile, item, exportFrom } = ctx;
  const currentFile = () => ctx.file();
  const original = await exportFrom('one');
  await importFile('target', original);
  cli('target', ['edit', item.id, '--text', 'edited after backup']);
  let base = ['import', currentFile(), '--replace'];
  const preview = cli('target', [...base, '--preview', '--details']);
  assert.equal(preview.counts.changed, 1);
  assert.equal(preview.changes[0].current.description, 'edited after backup');
  assert.equal(preview.changes[0].backup.description, 'original');
  cli('target', ['edit', item.id, '--text', 'another change']);
  assert.match(
    cli('target', [...base, '--expect-review', preview.version], true),
    /重新比较|Compare again/,
  );
  const next = cli('target', [...base, '--preview']);
  const altered = clone(original);
  updateEntry(altered.workspace, item.id, { description: 'swapped file' });
  base = ['import', ctx.convert(altered), '--replace'];
  assert.match(
    cli('target', [...base, '--expect-review', next.version], true),
    /重新比较|Compare again/,
  );
  assert.equal(
    (await exportFrom('target')).workspace.entries.find((e) => e.id === item.id)
      .description,
    'another change',
  );
  cli('target', [
    'import',
    currentFile(),
    '--replace',
    '--expect-review',
    next.version,
  ]);
  assert.equal(
    (await exportFrom('target')).workspace.entries.find((e) => e.id === item.id)
      .description,
    'original',
  );
});

void test('templates survive CLI Git sync, bounded recording and tombstones without exporting shortcut preferences', async (t) => {
  const { cli, git, connect, importFile, exportFrom } = await clients(t);
  const device = initialState();
  restoreBackupState(device, await exportFrom('one'));
  const item = saveTemplate(device.workspace, device, {
    name: 'Template',
    description: 'Synthetic reading',
    categoryId: null,
    tagIds: [],
    projectId: null,
    taskId: null,
    habitId: null,
  });
  device.widgetSettings = { shortcuts: { boundTemplateId: item.id } };
  await importFile('two', backup(device));
  connect('two');
  cli('two', ['sync', '--yes']);
  const path = 'templates/' + item.id + '.json';
  assert.deepEqual(JSON.parse(git('show', 'main:' + path)), item);
  assert.doesNotMatch(
    git('ls-tree', '-r', '--name-only', 'main'),
    /shortcuts|timeflow-local/,
  );
  cli('one', ['sync', '--yes']);
  cli('one', ['start', '--text', 'Synthetic timer']);
  const next = await exportFrom('one');
  assert.deepEqual(next.workspace.templates, [item]);
  restoreBackupState(device, next);
  deleteTemplate(device.workspace, device, item);
  await importFile('three', backup(device));
  connect('three');
  cli('three', ['sync', '--yes']);
  cli('two', ['sync', '--yes']);
  const confirmed = (await exportFrom('two')).workspace.templates;
  assert.equal(confirmed[0].id, item.id);
  assert.ok(confirmed[0].deletedAt);
});
