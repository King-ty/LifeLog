import { exportDoc } from '../fixtures/cli-export.mjs';
import { readArchive } from '../../lib/archive-backup.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  readFile,
  writeFile,
  rm,
  readdir,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createWorkspace } from '../../lib/core.ts';
import {
  localBackup,
  expiredBackupIds,
  isBackupId,
} from '../../lib/local-backup.ts';

const id = (time) => `${time}-00000000-0000-0000-0000-000000000000.json`;
const cli = resolve('cli/lifelog.mjs');
function reviewed(path, args, extra = [], ok = true) {
  const { preview, version } = JSON.parse(
    run(path, [...args, '--preview']).stdout,
  );
  assert.equal(preview, true);
  return run(path, [...args, '--expect-review', version, ...extra], ok);
}
function run(path, args, ok = true) {
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', cli, '--path', path, ...args, '--json'],
    { encoding: 'utf8' },
  );
  if (ok) assert.equal(result.status, 0, result.stderr);
  return result;
}

const BACKUP_INTERVAL_MS = 15 * 60 * 1000;
void test('manual snapshot retention is bounded, strict about IDs and robust to corrected clocks', () => {
  const now = 1_800_000_000_000;
  const snapshots = Array.from({ length: 35 }, (_, i) => ({
    id: id(now + i * BACKUP_INTERVAL_MS),
  }));
  assert.equal(expiredBackupIds(snapshots).length, 5);
  assert.ok(expiredBackupIds(snapshots).includes(snapshots[0].id));
  // Same vector as native/store/src/backups.rs::tiered_retention_keeps_daily_and_weekly_snapshots.
  const day = 24 * 60 * 60 * 1000;
  const latest = now + 34 * BACKUP_INTERVAL_MS;
  const tiered = [
    ...Array.from({ length: 35 }, (_, i) => now + i * BACKUP_INTERVAL_MS),
    latest - 2 * day,
    latest - 2 * day - 3600000,
    latest - 10 * day,
    latest - 10 * day - 3600000,
    latest - 25 * day,
    latest - 26 * day,
    latest - 45 * day,
    latest - 80 * day,
  ].map((value) => ({ id: id(value) }));
  const expired = new Set(expiredBackupIds(tiered));
  assert.equal(expired.size, 9);
  for (const kept of [
    latest,
    latest - 2 * day,
    latest - 10 * day,
    latest - 25 * day,
    latest - 45 * day,
  ])
    assert.equal(expired.has(id(kept)), false, `should keep ${kept}`);
  for (const dropped of [
    now,
    latest - 2 * day - 3600000,
    latest - 10 * day - 3600000,
    latest - 26 * day,
    latest - 80 * day,
  ])
    assert.equal(expired.has(id(dropped)), true, `should expire ${dropped}`);
  assert.equal(isBackupId(id(now)), true);
  for (const invalid of [
    '../snapshot.json',
    `/tmp/${id(now)}`,
    id(now).replace('.json', '.tmp'),
    'snapshot.json',
  ])
    assert.equal(isBackupId(invalid), false);
});

void test('portable snapshot has independent data and recovery without native metadata or credentials', () => {
  const workspace = createWorkspace();
  const meta = {
    baseline: workspace,
    baselineHead: 'head',
    conflicts: [],
    flight: { batchId: 'pending' },
    joinBackups: [],
    token: 'secret-marker',
    remote: { url: 'private-remote' },
    deviceId: 'private-device',
  };
  const snapshot = localBackup(workspace, meta, '2026-09-15T00:00:00.000Z');
  assert.equal(snapshot.format, 'timeflow-backup');
  assert.equal(
    snapshot.recovery.linkedWorkspaceId,
    workspace.manifest.workspaceId,
  );
  assert.equal(snapshot.recovery.flight.batchId, 'pending');
  for (const marker of ['secret-marker', 'private-remote', 'private-device'])
    assert.ok(!JSON.stringify(snapshot).includes(marker));
  workspace.categories[0].name = 'changed';
  assert.notEqual(snapshot.workspace.categories[0].name, 'changed');
});

void test('CLI only saves explicitly requested snapshots and an optional ZIP before replacement', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-backup-'));
  try {
    run(root, ['init']);
    assert.deepEqual(JSON.parse(run(root, ['backup', 'list']).stdout), []);
    const entry = JSON.parse(
      run(root, [
        'add',
        '--from',
        '2026-09-15T09:00:00Z',
        '--to',
        '2026-09-15T10:00:00Z',
        '--text',
        'first',
      ]).stdout,
    );
    const first = JSON.parse(run(root, ['backup', 'list']).stdout);
    assert.equal(first.length, 0);
    run(root, ['edit', entry.id, '--text', 'second']);
    assert.equal(JSON.parse(run(root, ['backup', 'list']).stdout).length, 0);
    const saved = JSON.parse(run(root, ['backup', 'create']).stdout);
    assert.equal(saved.entries, 1);
    const exported = join(root, 'exported.zip');
    run(root, ['backup', 'export', saved.id, '--output', exported]);
    assert.equal(
      (await readArchive(new Blob([await readFile(exported)]))).workspace
        .entries[0].description,
      'second',
    );
    run(root, ['edit', entry.id, '--text', 'third']);
    run(root, ['remote', 'set', join(root, 'remote.git')]);
    const path = join(root, 'before.zip');
    await writeFile(path, 'existing');
    assert.notEqual(
      reviewed(root, ['backup', 'restore', saved.id], ['--backup', path], false)
        .status,
      0,
    );
    assert.equal(await readFile(path, 'utf8'), 'existing');
    assert.equal(
      JSON.parse(run(root, ['list']).stdout)[0].description,
      'third',
    );
    await rm(path);
    reviewed(root, ['backup', 'restore', saved.id], ['--backup', path]);
    assert.equal(
      JSON.parse(run(root, ['list']).stdout)[0].description,
      'second',
    );
    const meta = JSON.parse(
      await readFile(join(root, '.timeflow-local', 'state.json'), 'utf8'),
    );
    assert.equal(meta.remote, null);
    assert.equal(meta.baseline, null);
    const after = JSON.parse(run(root, ['backup', 'list']).stdout);
    assert.equal(after.length, 1);
    const recovery = await readArchive(new Blob([await readFile(path)]));
    assert.equal(recovery.workspace.entries[0].description, 'third');
    const second = join(root, 'second.zip');
    run(root, ['export', '--format', 'zip', '--output', second]);
    reviewed(root, ['import', path, '--replace']);
    assert.equal(
      JSON.parse(run(root, ['list']).stdout)[0].description,
      'third',
    );
    reviewed(root, ['import', second, '--replace']);
    assert.equal(
      JSON.parse(run(root, ['list']).stdout)[0].description,
      'second',
    );
    assert.equal(
      run(
        root,
        ['backup', 'export', '../state.json', '--output', exported],
        false,
      ).status,
      2,
    );
    run(root, ['doctor']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('unavailable legacy backup storage does not block ordinary recording and symlink directories are refused', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-backup-failure-'));
  try {
    run(root, ['init']);
    const backupPath = join(root, '.timeflow-local', 'backups');
    await writeFile(backupPath, 'blocked');
    run(root, ['start', '--text', 'offline']);
    assert.notEqual(run(root, ['backup', 'create'], false).status, 0);
    assert.equal(
      JSON.parse(run(root, ['list']).stdout)[0].description,
      'offline',
    );
    assert.ok(
      !(await readdir(join(root, '.timeflow-local'))).includes(
        'transaction.json',
      ),
    );
    if (process.platform !== 'win32') {
      await rm(backupPath);
      await symlink(tmpdir(), backupPath);
      assert.notEqual(run(root, ['backup', 'create'], false).status, 0);
      assert.equal(JSON.parse(run(root, ['list']).stdout).length, 1);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('CLI retention caps snapshots and leaves unrelated files alone', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-backup-retention-'));
  try {
    run(root, ['init']);
    run(root, ['backup', 'list']);
    const directory = join(root, '.timeflow-local', 'backups');
    await (
      await import('node:fs/promises')
    ).mkdir(directory, { recursive: true });
    const workspace = (
      await exportDoc(async (a) => {
        run(root, a);
        return { status: 0 };
      })
    ).workspace;
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const start = now - 40 * BACKUP_INTERVAL_MS;
    for (let i = 0; i < 35; i++) {
      const timestamp = start + i * BACKUP_INTERVAL_MS;
      await writeFile(
        join(directory, id(timestamp)),
        JSON.stringify(
          localBackup(workspace, null, new Date(timestamp).toISOString()),
        ),
      );
    }
    await writeFile(join(directory, 'keep.txt'), 'unrelated');
    run(root, ['backup', 'create']);
    const items = JSON.parse(run(root, ['backup', 'list']).stdout);
    // Tiered retention keeps the newest 30 (the new snapshot plus i=6..34)
    // plus, when the 10-hour history crosses a UTC midnight and the previous
    // day's last snapshot is older than that (index <= 5), that daily snapshot.
    const lastBeforeMidnight = Math.floor(now / dayMs) * dayMs - 1;
    const lastPrevIndex = Math.floor(
      (lastBeforeMidnight - start) / BACKUP_INTERVAL_MS,
    );
    const dailyExtra =
      lastPrevIndex >= 0 && lastPrevIndex <= 5
        ? id(start + lastPrevIndex * BACKUP_INTERVAL_MS)
        : null;
    assert.equal(items.length, dailyExtra ? 31 : 30);
    if (dailyExtra) assert.ok(items.some((item) => item.id === dailyExtra));
    assert.equal(
      await readFile(join(directory, 'keep.txt'), 'utf8'),
      'unrelated',
    );
    // Between 09:45 and 10:00 UTC, i=0 itself is yesterday's last snapshot
    // and survives as dailyExtra, so check i=1 was pruned instead.
    const prunedIndex = lastPrevIndex === 0 ? 1 : 0;
    assert.ok(
      !(await readdir(directory)).includes(
        id(start + prunedIndex * BACKUP_INTERVAL_MS),
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('CLI repeat completion and plan outcome survive backup export, edit and restore', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-daily-cli-'));
  try {
    run(root, ['init']);
    const task = JSON.parse(
      run(root, [
        'task',
        'add',
        'Repeat',
        '--plan',
        '2026-09-16',
        '--repeat',
        'weekly',
        '--timezone',
        'UTC',
      ]).stdout,
    );
    const done = JSON.parse(run(root, ['task', 'done', task.id]).stdout);
    assert.ok(done.nextTaskId);
    run(root, ['task', 'reopen', task.id]);
    run(root, ['task', 'done', task.id]);
    assert.equal(
      (
        await exportDoc(async (a) => {
          run(root, a);
          return { status: 0 };
        })
      ).workspace.tasks.length,
      2,
    );
    const p = JSON.parse(
      run(root, ['plan', 'add', 'Plan', '--date', '2026-09-16']).stdout,
    );
    run(root, ['plan', 'done', p.id]);
    assert.equal(
      JSON.parse(run(root, ['plan', 'show', p.id]).stdout).plan.outcome.status,
      'completed',
    );
    const b = JSON.parse(run(root, ['backup', 'create']).stdout);
    run(root, ['plan', 'skip', p.id]);
    run(root, ['task', 'edit', done.nextTaskId, '--repeat', 'none']);
    reviewed(root, ['backup', 'restore', b.id]);
    const w = (
      await exportDoc(async (a) => {
        run(root, a);
        return { status: 0 };
      })
    ).workspace;
    assert.equal(w.plans[0].outcome.status, 'completed');
    assert.equal(
      w.tasks.find((t) => t.id === done.nextTaskId).recurrence.frequency,
      'weekly',
    );
    run(root, ['plan', 'reopen', p.id]);
    assert.equal(
      JSON.parse(run(root, ['plan', 'show', p.id]).stdout).plan.outcome,
      null,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('replacement and snapshot restores reject unreviewed writes, typos and switched sources', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lifelog-reviewed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'work');
  const cliJSON = (args) => JSON.parse(run(path, args).stdout);
  const rejected = (args) =>
    assert.notEqual(run(path, args, false).status, 0, args.join(' '));
  rejected(['init', '--mispelled']);
  assert.deepEqual(await readdir(root), []);
  cliJSON(['init']);
  const first = join(root, 'first.zip'),
    copy = join(root, 'other.zip');
  cliJSON(['export', '--format', 'zip', '--output', first]);
  await writeFile(copy, await readFile(first));
  const saved = cliJSON(['backup', 'create']);
  const file = ['import', first, '--replace'],
    snap = ['backup', 'restore', saved.id];
  cliJSON(['note', 'add', '--text', 'Keep until confirmed']);
  const state = join(path, '.timeflow-local', 'state.json');
  const before = await readFile(state);
  const p = cliJSON([...file, '--preview']);
  const q = cliJSON([...snap, '--preview']);
  assert.ok(p.preview && q.preview);
  assert.notEqual(p.version, q.version);
  for (const args of [file, snap]) {
    rejected(args);
    rejected([...args, '--preveiw']);
    rejected([...args, '--preview', '--expect-review', p.version]);
    rejected([...args, '--expect-review']);
    rejected([
      ...args,
      '--expect-review',
      args === file ? q.version : p.version,
    ]);
  }
  rejected(['import', copy, '--replace', '--expect-review', p.version]);
  rejected([...file, '--expect-review', p.version, '--bakcup', copy]);
  rejected([...file, '--expect-review', p.version, '--apply']);
  rejected([...file, '--expect-review', p.version, '--replace']);
  rejected(['import', first, '--repalce']);
  rejected(['import', first, '--preview']);
  rejected(['note', 'add', '--text', 'Unwanted', '--preveiw']);
  assert.deepEqual(await readFile(state), before);
  assert.equal(cliJSON(['note', 'list']).length, 1);
  cliJSON(['import', first]);
  assert.equal(cliJSON(['note', 'list']).length, 1);
  rejected([...snap, '--expect-review', q.version]);
  const next = cliJSON([...snap, '--preview']);
  cliJSON([...snap, '--expect-review', next.version]);
  assert.equal(cliJSON(['note', 'list']).length, 0);
  rejected([...snap, '--expect-review', next.version]);
});
