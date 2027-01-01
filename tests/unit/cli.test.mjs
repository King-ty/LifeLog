import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  readFile,
  writeFile,
  rm,
  readdir,
  stat,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliProgram, cliArgs } from '../fixtures/cli-command.mjs';
import { spawnSync } from 'node:child_process';
function reviewed(path, args, extra = [], ok = true) {
  const { preview, version } = JSON.parse(
    run(path, [...args, '--preview']).stdout,
  );
  assert.equal(preview, true);
  return run(path, [...args, '--expect-review', version, ...extra], ok);
}
function run(path, args, ok = true) {
  const r = spawnSync(
    cliProgram,
    [...cliArgs, '--path', path, ...args, '--json'],
    { encoding: 'utf8' },
  );
  if (ok) assert.equal(r.status, 0, r.stderr);
  return r;
}
function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
void test('settings examples work in both languages with a configured local remote', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lifelog-cli-settings-'));
  try {
    for (const [lang, text] of [
      ['en', 'Reading'],
      ['zh-CN', '阅读'],
    ]) {
      const path = join(root, lang);
      const repo = join(root, lang + '.git');
      git(['init', '--bare', repo]);
      const cli = (...args) => run(path, ['--lang', lang, ...args]);
      cli('init');
      cli('remote', 'set', repo);
      cli('sync', '--yes');
      cli('start', '--text', text);
      cli('stop', '--keep');
      cli('report', '--week');
      cli('sync');
      cli('cache', 'info');
      assert.equal(JSON.parse(cli('list').stdout)[0].description, text);
      assert.match(cli('help').stdout, /format v1|格式 v1/);
      const failure = (...args) => {
        const result = run(path, ['--lang', lang, ...args], false);
        assert.notEqual(result.status, 0);
        const { error } = JSON.parse(result.stderr);
        assert.doesNotMatch(error, /timeflow /);
        return error;
      };
      assert.match(
        failure('invalid'),
        lang === 'en'
          ? /Unknown command.*lifelog help/
          : /未知命令.*lifelog help/,
      );
      assert.match(
        failure('habit', 'invalid'),
        lang === 'en' ? /Unknown habit command/ : /未知习惯命令/,
      );
      assert.match(failure('start', '--bad'), /lifelog help/);
      assert.match(failure('cache', 'invalid'), /lifelog cache info/);
      for (const suffix of [[], ['--output'], ['--output', '  ']]) {
        assert.match(
          failure('convert-backup', 'old.json', ...suffix),
          /lifelog convert-backup FILE.json --output NEW.zip/,
        );
      }
      assert.match(failure('export', '--output'), /lifelog help/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
void test('a local morning crosses the UTC file boundary without losing either day’s neighbours', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-cli-day-'));
  try {
    const call = (...args) => JSON.parse(run(root, args).stdout);
    const zone = ['--timezone', 'Asia/Shanghai'];
    const add = (from, to) => call('add', '--from', from, '--to', to, ...zone);
    const day = (d) => join(root, 'entries/2026/01/' + d + '.json');
    const read = async (d) => JSON.parse(await readFile(day(d), 'utf8'));
    call('init');
    const before = add('2026-01-01T20:00', '2026-01-01T20:15');
    const after = add('2026-01-02T10:00', '2026-01-02T10:15');
    const entry = add('2026-01-02T00:30', '2026-01-02T09:00');
    const original = await read('01');
    assert.deepEqual(
      original.find((e) => e.id === entry.id),
      entry,
    );
    assert.deepEqual(await read('02'), [after]);
    const local = call('list', '--date', '2026-01-02', ...zone);
    assert.equal(local.length, 2);
    assert.deepEqual(
      new Set(local.map((e) => e.id)),
      new Set([entry.id, after.id]),
    );
    const utc = call('report', '--date', '2026-01-01', '--timezone', 'UTC');
    assert.equal(utc.totalMs, (15 + 450) * 60000);
    assert.deepEqual(await read('01'), original);
    assert.deepEqual(await read('02'), [after]);
    const edited = call(
      'edit',
      entry.id,
      '--from',
      '2026-01-02T08:30',
      ...zone,
    );
    assert.equal(edited.id, entry.id);
    assert.deepEqual(await read('01'), [before]);
    const target = await read('02');
    assert.equal(target.length, 2);
    assert.deepEqual(
      target.find((e) => e.id === after.id),
      after,
    );
    assert.deepEqual(
      target.find((e) => e.id === entry.id),
      edited,
    );
    assert.equal(
      call('report', '--date', '2026-01-02', ...zone).totalMs,
      45 * 60000,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
void test('CLI small edits preserve untouched files and recover an interrupted sparse native journal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-cli-delta-'));
  try {
    run(root, ['init']);
    const add = (text, day) =>
      JSON.parse(
        run(root, [
          'add',
          '--from',
          '2025-01-' + day + 'T09:00:00Z',
          '--to',
          '2025-01-' + day + 'T10:00:00Z',
          '--text',
          text,
        ]).stdout,
      );
    const a = add('kept', '01'),
      b = add('edited', '02'),
      c = add('unaffected', '03');
    const path = (id) => {
      const entry = [a, b, c].find((item) => item.id === id);
      return `entries/${entry.startedAt.slice(0, 4)}/${entry.startedAt.slice(5, 7)}/${entry.startedAt.slice(8, 10)}.json`;
    };
    const untouched = await stat(join(root, path(a.id)));
    run(root, ['edit', b.id, '--text', 'only this file changes']);
    const after = await stat(join(root, path(a.id)));
    assert.equal(after.mtimeMs, untouched.mtimeMs);
    assert.equal(after.ino, untouched.ino);
    const meta = JSON.parse(
      await readFile(join(root, '.timeflow-local/state.json'), 'utf8'),
    );
    meta.revision++;
    const changed = { ...a, description: 'recovered native edit' };
    const files = {
      'manifest.json': await readFile(join(root, 'manifest.json'), 'utf8'),
      'preferences.json': await readFile(
        join(root, 'preferences.json'),
        'utf8',
      ),
      [path(a.id)]: JSON.stringify([changed]),
    };
    const journal = join(root, '.timeflow-local/transaction.json');
    await writeFile(
      journal,
      JSON.stringify({ files, removed: [path(b.id)], meta }),
    );
    // The writer crashed after applying one file but before removal/metadata.
    await writeFile(join(root, path(a.id)), files[path(a.id)]);
    const result = JSON.parse(run(root, ['list']).stdout);
    assert.deepEqual(
      result.map((e) => e.id).sort((a, b) => a.localeCompare(b)),
      [a.id, c.id].sort((a, b) => a.localeCompare(b)),
    );
    assert.equal(
      result.find((e) => e.id === a.id).description,
      changed.description,
    );
    assert.equal(
      JSON.parse(
        await readFile(join(root, '.timeflow-local/state.json'), 'utf8'),
      ).revision,
      meta.revision,
    );
    await assert.rejects(readFile(journal), { code: 'ENOENT' });
    run(root, ['doctor']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
void test('CLI records, analyzes, exports and restores without a GUI', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-cli-'));
  try {
    const a = join(root, 'a');
    run(a, ['init']);
    const e = JSON.parse(
      run(a, [
        'add',
        '--from',
        '2025-01-01T09:00:00Z',
        '--to',
        '2025-01-01T10:30:00Z',
        '--text',
        '阅读',
      ]).stdout,
    );
    const report = JSON.parse(
      run(a, ['report', '--date', '2025-01-01', '--timezone', 'UTC']).stdout,
    );
    assert.equal(report.totalMs, 90 * 60000);
    run(a, ['delete', e.id]);
    assert.equal(JSON.parse(run(a, ['list']).stdout).length, 0);
    run(a, ['restore', e.id]);
    const backup = join(root, 'backup.zip');
    run(a, ['export', '--output', backup]);
    const b = join(root, 'b');
    run(b, ['init']);
    reviewed(b, ['import', backup, '--replace']);
    assert.equal(JSON.parse(run(b, ['list']).stdout)[0].id, e.id);
    run(b, ['doctor']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
void test('CLI date filters keep timezone boundaries and combine with task filters', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-cli-date-'));
  try {
    run(root, ['init']);
    const task = JSON.parse(
      run(root, ['task', 'add', 'date-filter task']).stdout,
    );
    const add = (from, to, linked = false) =>
      JSON.parse(
        run(root, [
          'add',
          '--from',
          from,
          '--to',
          to,
          ...(linked ? ['--task', task.id] : []),
        ]).stdout,
      );
    // New York's DST-start day has 23 hours: 05:00Z to next-day 04:00Z.
    add('2026-03-08T04:00:00Z', '2026-03-08T05:00:00Z');
    const crossingStart = add(
      '2026-03-08T04:30:00Z',
      '2026-03-08T05:30:00Z',
      true,
    );
    const crossingEnd = add('2026-03-09T03:30:00Z', '2026-03-09T04:30:00Z');
    add('2026-03-09T04:00:00Z', '2026-03-09T05:00:00Z');
    const filter = [
      'list',
      '--date',
      '2026-03-08',
      '--timezone',
      'America/New_York',
    ];
    assert.deepEqual(
      JSON.parse(run(root, filter).stdout)
        .map((e) => e.id)
        .sort((a, b) => a.localeCompare(b)),
      [crossingStart.id, crossingEnd.id].sort((a, b) => a.localeCompare(b)),
    );
    assert.deepEqual(
      JSON.parse(run(root, [...filter, '--task', task.id]).stdout).map(
        (e) => e.id,
      ),
      [crossingStart.id],
    );
    assert.notEqual(
      run(root, ['list', '--date', '2026-02-30'], false).status,
      0,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
void test('two CLI clients can share one Git day, edit different IDs and resolve a same-field conflict', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-git-'));
  try {
    const a = join(root, 'a'),
      b = join(root, 'b'),
      remote = join(root, 'remote.git');
    git(['init', '--bare', remote]);
    run(a, ['init']);
    const e = JSON.parse(
      run(a, [
        'add',
        '--from',
        '2025-01-01T09:00:00Z',
        '--to',
        '2025-01-01T10:00:00Z',
        '--text',
        '原始',
      ]).stdout,
    );
    run(a, ['remote', 'set', remote]);
    run(a, ['sync', '--yes']);
    const backup = join(root, 'backup.zip');
    run(a, ['export', '--output', backup]);
    run(b, ['init']);
    reviewed(b, ['import', backup, '--replace']);
    run(b, ['remote', 'set', remote]);
    run(b, ['sync', '--yes']);
    const add = (client, text) =>
      JSON.parse(
        run(client, [
          'add',
          '--from',
          '2025-01-01T11:00:00Z',
          '--to',
          '2025-01-01T12:00:00Z',
          '--text',
          text,
        ]).stdout,
      );
    const left = add(a, 'A新增'),
      right = add(b, 'B新增');
    run(a, ['sync', '--yes']);
    run(b, ['sync', '--yes']);
    run(a, ['sync', '--yes']);
    const day = () =>
      JSON.parse(
        git(['--git-dir=' + remote, 'show', 'main:entries/2025/01/01.json']),
      );
    assert.deepEqual(
      day().map((row) => row.id),
      [e.id, left.id, right.id].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)),
    );
    run(a, ['edit', left.id, '--text', 'A编辑']);
    run(b, ['edit', right.id, '--text', 'B编辑']);
    run(a, ['sync', '--yes']);
    run(b, ['sync', '--yes']);
    run(a, ['sync', '--yes']);
    assert.deepEqual(
      day()
        .map((row) => row.description)
        .sort(),
      ['A编辑', 'B编辑', '原始'],
    );
    assert.equal(JSON.parse(run(a, ['list']).stdout).length, 3);
    run(a, ['edit', e.id, '--text', '版本A']);
    run(b, ['edit', e.id, '--text', '版本B']);
    run(a, ['sync', '--yes']);
    const failure = run(b, ['sync', '--yes'], false);
    assert.equal(failure.status, 6);
    const conflicts = JSON.parse(run(b, ['conflicts', 'list']).stdout);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].local.description, '版本B');
    assert.equal(conflicts[0].remote.description, '版本A');
    run(b, ['conflicts', 'resolve', conflicts[0].id, '--use', 'local']);
    run(b, ['sync', '--yes']);
    run(a, ['sync', '--yes']);
    assert.equal(
      JSON.parse(run(a, ['list']).stdout).find((x) => x.id === e.id)
        .description,
      '版本B',
    );
    assert.deepEqual(
      day()
        .map((row) => row.description)
        .sort(),
      ['A编辑', 'B编辑', '版本B'],
    );
    // A separate user's Git index is never used by the sync transport.
    git(['init', a]);
    await writeFile(join(a, 'unrelated.txt'), 'do not include');
    git(['-C', a, 'add', 'unrelated.txt']);
    const before = git(['-C', a, 'ls-files', '--stage']);
    run(a, ['sync', '--yes']);
    assert.equal(git(['-C', a, 'ls-files', '--stage']), before);
    assert.ok(
      !git(['--git-dir=' + remote, 'ls-tree', '-r', 'main']).includes(
        'unrelated.txt',
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
void test('a fresh CLI joins two populated workspaces only after review and saves an optional ZIP', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-first-join-'));
  try {
    const a = join(root, 'a'),
      b = join(root, 'b'),
      remote = join(root, 'remote.git');
    git(['init', '--bare', remote]);
    for (const [path, text] of [
      [a, '远端已有'],
      [b, '新设备未拉取先记录'],
    ]) {
      run(path, ['init']);
      run(path, [
        'add',
        '--from',
        '2025-01-01T09:00Z',
        '--to',
        '2025-01-01T10:00Z',
        '--text',
        text,
      ]);
      run(path, ['remote', 'set', remote]);
    }
    run(a, ['sync', '--yes']);
    assert.match(run(b, ['sync'], false).stderr, /--merge-workspace/);
    const path = join(root, 'pre-join.zip');
    run(b, ['sync', '--merge-workspace', '--yes', '--backup', path]);
    run(a, ['sync', '--yes']);
    assert.equal(JSON.parse(run(a, ['list']).stdout).length, 2);
    const exportedFile = join(root, 'after-join.zip');
    run(b, ['export', '--format', 'zip', '--output', exportedFile]);
    const { readArchive: readZip2 } =
      await import('../../lib/archive-backup.ts');
    const savedDoc = await readZip2(new Blob([await readFile(exportedFile)]));
    assert.equal(savedDoc.workspace.categories.length, 4);
    assert.equal((savedDoc.recovery?.joinBackups || []).length, 0);
    const { readArchive } = await import('../../lib/archive-backup.ts');
    const before = await readArchive(new Blob([await readFile(path)]));
    assert.equal(before.workspace.entries[0].description, '新设备未拉取先记录');
    run(b, ['sync', '--yes']);
    // Export is ZIP-first; legacy v1 JSON files convert via convert-backup first.
    const { localBackup } = await import('../../lib/local-backup.ts');
    const legacyPath = join(root, 'plain-v1.json');
    const convertedZip = join(root, 'plain.zip');
    await writeFile(
      legacyPath,
      JSON.stringify(localBackup(savedDoc.workspace, null)),
    );
    run(b, ['convert-backup', legacyPath, '--output', convertedZip]);
    reviewed(b, ['import', convertedZip, '--replace']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('CLI tasks retain estimates, linked sessions, deletion history and portable exports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-cli-tasks-'));
  try {
    const a = join(root, 'a');
    run(a, ['init']);
    const task = JSON.parse(
      run(a, [
        'task',
        'add',
        '设计文档',
        '--plan',
        '2025-01-01',
        '--deadline',
        '2025-01-05',
        '--estimate',
        '90',
        '--category',
        '工作',
        '--tag',
        '研究',
      ]).stdout,
    );
    const first = JSON.parse(
      run(a, [
        'add',
        '--task',
        task.id,
        '--from',
        '2025-01-01T09:00:00Z',
        '--to',
        '2025-01-01T09:40:00Z',
      ]).stdout,
    );
    assert.equal(first.description, '设计文档');
    assert.equal(first.taskId, task.id);
    run(a, [
      'add',
      '--task',
      task.id,
      '--from',
      '2025-01-02T09:00:00Z',
      '--to',
      '2025-01-02T09:35:00Z',
    ]);
    const report = () => JSON.parse(run(a, ['task', 'report', task.id]).stdout);
    assert.equal(report().actualMs, 75 * 60000);
    assert.equal(report().task.estimateMinutes, 90);
    run(a, ['task', 'edit', task.id, '--plan', 'none', '--notes', '稍后安排']);
    assert.equal(
      JSON.parse(run(a, ['task', 'list', '--view', 'inbox']).stdout)[0].id,
      task.id,
    );
    run(a, ['task', 'start', task.id]);
    run(a, ['task', 'done', task.id]);
    assert.equal(report().running.length, 1);
    run(a, ['stop', '--keep']);
    assert.equal(report().task.completedAt !== null, true);
    assert.equal(run(a, ['task', 'start', task.id], false).status, 2);
    run(a, ['task', 'delete', task.id]);
    assert.equal(
      JSON.parse(run(a, ['task', 'list', '--view', 'deleted']).stdout)[0].id,
      task.id,
    );
    assert.equal(JSON.parse(run(a, ['list']).stdout).length, 3);
    run(a, ['task', 'restore', task.id]);
    run(a, ['task', 'reopen', task.id]);
    run(a, ['edit', first.id, '--task', 'none']);
    assert.equal(
      JSON.parse(run(a, ['list', '--task', task.id]).stdout).length,
      2,
    );
    const file = join(root, 'backup.zip');
    run(a, ['export', '--output', file]);
    const b = join(root, 'b');
    run(b, ['init']);
    reviewed(b, ['import', file, '--replace']);
    assert.equal(
      JSON.parse(run(b, ['task', 'show', task.id]).stdout).task.notes,
      '稍后安排',
    );
    run(b, ['doctor']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('CLI Git sync joins new devices with task files and resolves task conflicts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-task-git-'));
  try {
    const a = join(root, 'a'),
      b = join(root, 'b'),
      remote = join(root, 'remote.git');
    git(['init', '--bare', remote]);
    run(a, ['init']);
    run(b, ['init']);
    const task = JSON.parse(run(a, ['task', 'add', '共同任务']).stdout);
    run(a, ['remote', 'set', remote]);
    run(b, ['remote', 'set', remote]);
    run(a, ['sync', '--yes']);
    run(b, ['sync', '--yes']);
    assert.equal(JSON.parse(run(b, ['task', 'list']).stdout)[0].id, task.id);
    run(a, ['task', 'edit', task.id, '--title', '本地修改']);
    run(b, ['task', 'edit', task.id, '--title', '另一设备修改']);
    run(a, ['sync', '--yes']);
    assert.equal(run(b, ['sync', '--yes'], false).status, 6);
    const conflicts = JSON.parse(run(b, ['conflicts', 'list']).stdout);
    assert.equal(conflicts[0].collection, 'tasks');
    run(b, ['conflicts', 'resolve', conflicts[0].id, '--use', 'remote']);
    run(b, ['sync', '--yes']);
    assert.equal(
      JSON.parse(run(b, ['task', 'show', task.id]).stdout).task.title,
      '本地修改',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('CLI notes preserve multiline files, search, export, restore and merge through Git', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-cli-notes-'));
  try {
    const a = join(root, 'a'),
      b = join(root, 'b'),
      remote = join(root, 'notes.git');
    run(a, ['init']);
    run(b, ['init']);
    git(['init', '--bare', remote]);
    const input = join(root, 'input.txt');
    await writeFile(input, '第一行\n 第二行\n');
    const note = JSON.parse(
      run(a, ['note', 'add', '--file', input, '--date', '2026-09-15']).stdout,
    );
    assert.equal(note.text, '第一行\n 第二行\n');
    run(b, ['note', 'add', '--text', '同一天的另一条', '--date', '2026-09-15']);
    run(a, ['remote', 'set', remote]);
    run(b, ['remote', 'set', remote]);
    run(a, ['sync', '--yes']);
    run(b, ['sync', '--merge-workspace', '--yes']);
    run(a, ['sync', '--yes']);
    assert.equal(JSON.parse(run(a, ['note', 'list']).stdout).length, 2);
    assert.equal(
      JSON.parse(run(b, ['note', 'list', '--search', '第一行']).stdout)[0].id,
      note.id,
    );
    run(a, ['note', 'edit', note.id, '--text', '修改后的文字']);
    run(a, ['sync', '--yes']);
    run(b, ['sync', '--yes']);
    assert.equal(
      JSON.parse(run(b, ['note', 'show', note.id]).stdout).text,
      '修改后的文字',
    );
    const output = join(root, 'output.txt');
    run(b, ['note', 'export', '--output', output, '--search', '修改后']);
    assert.equal(await readFile(output, 'utf8'), '2026-09-15\n修改后的文字\n');
    run(b, ['note', 'delete', note.id]);
    run(b, ['sync', '--yes']);
    run(a, ['sync', '--yes']);
    assert.equal(
      JSON.parse(run(a, ['note', 'list', '--deleted']).stdout)[0].id,
      note.id,
    );
    run(a, ['note', 'restore', note.id]);
    const backupFile = join(root, 'backup.zip');
    run(a, ['export', '--output', backupFile]);
    const c = join(root, 'c');
    run(c, ['init']);
    reviewed(c, ['import', backupFile, '--replace']);
    assert.equal(JSON.parse(run(c, ['note', 'list']).stdout).length, 2);
    run(c, ['doctor']);
    assert.equal(run(c, ['note', 'add', '--text', '  '], false).status, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('CLI plans support future dates, overlaps, actual links and two-client Git sync', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-cli-plans-'));
  try {
    const a = join(root, 'a'),
      b = join(root, 'b'),
      remote = join(root, 'plans.git');
    run(a, ['init']);
    run(b, ['init']);
    git(['init', '--bare', remote]);
    const task = JSON.parse(run(a, ['task', 'add', '读书']).stdout);
    const p = JSON.parse(
      run(a, [
        'plan',
        'add',
        '读书日程',
        '--from',
        '2027-01-01T09:00Z',
        '--to',
        '2027-01-01T10:00Z',
        '--task',
        task.id,
      ]).stdout,
    );
    run(b, [
      'plan',
      'add',
      '出行',
      '--date',
      '2027-01-02',
      '--through',
      '2027-01-03',
    ]);
    run(a, ['remote', 'set', remote]);
    run(b, ['remote', 'set', remote]);
    run(a, ['sync', '--yes']);
    run(b, ['sync', '--merge-workspace', '--yes']);
    run(a, ['sync', '--yes']);
    assert.equal(JSON.parse(run(a, ['plan', 'list']).stdout).length, 2);
    assert.equal(
      run(
        a,
        [
          'plan',
          'add',
          '并行',
          '--from',
          '2027-01-01T09:00Z',
          '--to',
          '2027-01-01T10:00Z',
        ],
        false,
      ).status,
      2,
    );
    run(a, [
      'plan',
      'add',
      '并行',
      '--from',
      '2027-01-01T09:00Z',
      '--to',
      '2027-01-01T10:00Z',
      '--allow-overlap',
    ]);
    const entry = JSON.parse(
      run(a, [
        'add',
        '--plan',
        p.id,
        '--from',
        '2026-01-01T09:00Z',
        '--to',
        '2026-01-01T09:30Z',
      ]).stdout,
    );
    assert.equal(entry.taskId, task.id);
    assert.equal(entry.planId, p.id);
    run(a, [
      'plan',
      'edit',
      p.id,
      '--from',
      '2027-01-05T09:00Z',
      '--to',
      '2027-01-05T11:00Z',
    ]);
    run(a, ['sync', '--yes']);
    run(b, ['sync', '--yes']);
    const report = JSON.parse(run(b, ['plan', 'report', p.id]).stdout);
    assert.equal(report.actualMs, 30 * 60000);
    assert.equal(report.plannedMs, 120 * 60000);
    run(b, ['plan', 'delete', p.id]);
    run(b, ['sync', '--yes']);
    run(a, ['sync', '--yes']);
    assert.equal(
      JSON.parse(run(a, ['plan', 'list', '--deleted']).stdout)[0].id,
      p.id,
    );
    assert.equal(
      JSON.parse(run(a, ['list', '--plan', p.id]).stdout)[0].endedAt,
      entry.endedAt,
    );
    run(a, ['plan', 'restore', p.id]);
    const running = JSON.parse(run(a, ['plan', 'start', p.id]).stdout);
    assert.equal(running.planId, p.id);
    run(a, ['stop', '--keep']);
    const file = join(root, 'backup.zip');
    run(a, ['export', '--output', file]);
    const c = join(root, 'c');
    run(c, ['init']);
    reviewed(c, ['import', file, '--replace']);
    run(c, ['doctor']);
    assert.equal(JSON.parse(run(c, ['plan', 'list']).stdout).length, 3);
    run(c, ['edit', entry.id, '--plan', 'none']);
    assert.equal(JSON.parse(run(c, ['list', '--plan', p.id]).stdout).length, 1);
    assert.equal(
      run(c, ['plan', 'add', '无效日期', '--date', '2027-02-30'], false).status,
      2,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('CLI recurring calendars, overrides, review exports and two-client Git synchronization', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-recurring-cli-'));
  try {
    const a = join(root, 'a'),
      b = join(root, 'b'),
      remote = join(root, 'remote.git');
    git(['init', '--bare', remote]);
    run(a, ['init']);
    const _series = JSON.parse(
      run(a, [
        'plan',
        'add',
        '每周学习',
        '--from',
        '2025-01-06T09:00Z',
        '--to',
        '2025-01-06T10:00Z',
        '--timezone',
        'UTC',
        '--repeat',
        'weekly',
        '--remind',
        '10',
      ]).stdout,
    );
    const occurrences = JSON.parse(
      run(a, [
        'plan',
        'list',
        '--from',
        '2025-01-06',
        '--to',
        '2025-01-20',
        '--timezone',
        'UTC',
      ]).stdout,
    );
    assert.equal(occurrences.length, 3);
    const selected = occurrences[1];
    run(a, [
      'plan',
      'edit',
      selected.id,
      '--title',
      '这次改名',
      '--scope',
      'this',
    ]);
    run(a, [
      'add',
      '--from',
      '2025-01-13T09:00Z',
      '--to',
      '2025-01-13T10:15Z',
      '--plan',
      selected.id,
    ]);
    const review = JSON.parse(
      run(a, [
        'plan',
        'review',
        '--from',
        '2025-01-06',
        '--to',
        '2025-01-20',
        '--timezone',
        'UTC',
      ]).stdout,
    );
    assert.equal(review.total.actualMs, 75 * 60000);
    assert.equal(review.total.over, 1);
    assert.match(
      run(a, [
        'plan',
        'review',
        '--from',
        '2025-01-06',
        '--to',
        '2025-01-20',
        '--format',
        'csv',
      ]).stdout,
      /这次改名/,
    );
    run(a, ['plan', 'review']);
    run(a, ['remote', 'set', remote]);
    run(a, ['sync', '--yes']);
    run(b, ['init']);
    run(b, ['remote', 'set', remote]);
    run(b, ['sync', '--yes']);
    assert.equal(
      JSON.parse(run(b, ['plan', 'show', selected.id]).stdout).plan.title,
      '这次改名',
    );
    run(b, [
      'plan',
      'edit',
      occurrences[2].id,
      '--scope',
      'future',
      '--repeat',
      'daily',
      '--title',
      '后续每天',
    ]);
    run(b, ['sync', '--yes']);
    run(a, ['sync', '--yes']);
    assert.equal(
      JSON.parse(
        run(a, [
          'plan',
          'list',
          '--from',
          '2025-01-21',
          '--to',
          '2025-01-21',
          '--timezone',
          'UTC',
        ]).stdout,
      )[0].title,
      '后续每天',
    );
    run(a, ['doctor']);
    run(b, ['doctor']);
    const files = await readdir(join(a, 'plan-series'));
    assert.equal(files.length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('real Git transport persists project defaults and resolves single-week budget conflicts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-git-projects-'));
  try {
    const a = join(root, 'a'),
      b = join(root, 'b'),
      remote = join(root, 'remote.git');
    git(['init', '--bare', remote]);
    run(a, ['init']);
    const p = JSON.parse(
      run(a, ['project', 'add', 'Thesis', '--weekly-budget', '480']).stdout,
    );
    run(a, [
      'project',
      'budget',
      p.id,
      '--week',
      '2026-09-14',
      '--minutes',
      '360',
    ]);
    run(a, ['remote', 'set', remote]);
    run(a, ['sync', '--yes']);
    run(b, ['init']);
    run(b, ['remote', 'set', remote]);
    run(b, ['sync', '--yes']);
    assert.equal(
      JSON.parse(run(b, ['project', 'show', p.id]).stdout)
        .defaultWeeklyBudgetMinutes,
      480,
    );
    run(a, [
      'project',
      'budget',
      p.id,
      '--week',
      '2026-09-14',
      '--minutes',
      '240',
    ]);
    run(b, [
      'project',
      'budget',
      p.id,
      '--week',
      '2026-09-14',
      '--minutes',
      '600',
    ]);
    run(a, ['sync', '--yes']);
    assert.equal(run(b, ['sync', '--yes'], false).status, 6);
    const conflict = JSON.parse(run(b, ['conflicts', 'list']).stdout)[0];
    assert.equal(conflict.collection, 'projectBudgets');
    run(b, ['conflicts', 'resolve', conflict.id, '--use', 'local']);
    run(b, ['sync', '--yes']);
    run(a, ['sync', '--yes']);
    const report = JSON.parse(
      run(a, [
        'project',
        'report',
        p.id,
        '--from',
        '2026-09-14',
        '--to',
        '2026-09-20',
      ]).stdout,
    );
    assert.equal(report.rows[0].weeklyBudgetMinutes, 600);
    assert.match(
      git(['--git-dir=' + remote, 'ls-tree', '-r', 'main']),
      /project-budgets\//,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('CLI task exact times, independent reminders and conversion preserve the shared data model', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lifelog-task-times-'));
  try {
    run(root, ['init']);
    const invoke = (args, ok = true) =>
      run(root, [...args, '--timezone', 'Asia/Shanghai'], ok);
    const task = JSON.parse(
      invoke([
        'task',
        'add',
        'call',
        '--plan',
        '2026-09-21T15:00',
        '--remind',
        '10',
      ]).stdout,
    );
    assert.equal(task.plannedAt.at, '2026-09-21T07:00:00.000Z');
    assert.deepEqual(task.reminder, { basis: 'planned', minutesBefore: 10 });
    assert.notEqual(
      invoke(
        [
          'task',
          'edit',
          task.id,
          '--remind',
          '0',
          '--remind-at',
          '2026-09-21T15:00',
        ],
        false,
      ).status,
      0,
    );
    const plan = JSON.parse(
      invoke([
        'task',
        'arrange',
        task.id,
        '--from',
        '2026-09-21T15:00',
        '--to',
        '2026-09-21T16:00',
      ]).stdout,
    );
    assert.equal(plan.taskId, task.id);
    assert.equal(plan.reminder.minutesBefore, 10);
    const arranged = JSON.parse(invoke(['task', 'list']).stdout)[0];
    assert.equal(arranged.plannedAt, null);
    assert.equal(arranged.scheduledPlanId, plan.id);
    assert.equal(JSON.parse(invoke(['list']).stdout).length, 0);
    const day = JSON.parse(
      invoke([
        'task',
        'add',
        'date only',
        '--plan',
        '2026-09-21',
        '--remind-at',
        '2026-09-21T17:00',
      ]).stdout,
    );
    assert.equal(day.plannedAt, undefined);
    assert.equal(day.reminder.basis, 'custom');
    invoke(['doctor']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
