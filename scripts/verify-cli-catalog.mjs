// Exercise real native catalog commands against the portable file codec.
// All input and output files live in a fresh temporary directory.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fromFiles, validateWorkspace } from '../lib/core.ts';
import { habitDay, habitIndex } from '../lib/habit-progress.ts';
import { notesText } from '../lib/notes.ts';

if (!process.argv[2]) throw Error('Expected a packaged CLI executable');
const binary = resolve(process.argv[2]);
const root = await mkdtemp(join(tmpdir(), 'lifelog-cli-catalog-'));
const path = join(root, 'synthetic');
const local = join(path, '.timeflow-local');
const state = () => readFile(join(local, 'state.json'), 'utf8');
function run(...args) {
  return invoke('en', ...args);
}
function invoke(lang, ...args) {
  return spawnSync(
    binary,
    ['--path', path, '--timezone', 'UTC', '--json', '--lang', lang, ...args],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        LIFELOG_HOST_TRACE: '1',
        LIFELOG_HOST_EPHEMERAL_VAULT: '1',
      },
    },
  );
}
function call(...args) {
  const result = run(...args);
  assert.equal(
    result.status,
    0,
    args.slice(0, 2).join(' ') + '\n' + result.stderr,
  );
  assert.match(
    result.stderr,
    /\[lifelog-cli\] native/,
    args.slice(0, 2).join(' ') + '\n' + result.stderr,
  );
  assert.doesNotMatch(result.stderr, /credential_read/);
  if (args[0] !== 'init')
    assert.doesNotMatch(result.stderr, /workspace_(?:read|commit)\b/);
  const readOnly =
    ['show', 'list', 'export', 'report'].includes(args[1]) ||
    ['init', 'doctor'].includes(args[0]);
  assert.equal(
    (result.stderr.match(/workspace_record\b/g) || []).length,
    readOnly ? 0 : 1,
  );
  return JSON.parse(result.stdout);
}
async function rejected(...args) {
  const before = await state();
  const result = run(...args);
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stderr, /workspace_(?:commit|record)\b/);
  assert.equal(await state(), before);
}
async function invalidTotal(id, value, day, messages) {
  const before = await state();
  for (const [lang, error] of Object.entries(messages)) {
    const result = invoke(
      lang,
      'habit',
      'set',
      id,
      '--amount',
      value,
      '--date',
      day,
    );
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /\[lifelog-cli\] native/);
    assert.deepEqual(JSON.parse(result.stderr.trim().split('\n').at(-1)), {
      error,
    });
    assert.doesNotMatch(result.stderr, /workspace_(?:commit|record)\b/);
    assert.equal(await state(), before);
  }
}
async function portable() {
  const files = {};
  async function load(dir) {
    for (const e of await readdir(join(path, dir), { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const file = dir + e.name;
      if (e.isDirectory()) await load(file + '/');
      else if (e.name.endsWith('.json'))
        files[file] = await readFile(join(path, file), 'utf8');
    }
  }
  await load('');
  const w = fromFiles(files);
  validateWorkspace(w);
  return w;
}
try {
  call('init');
  const category = call('category', 'add', 'Lab', '--color', '#ff8800');
  await rejected('category', 'add', 'Lab');
  const project = call(
    'project',
    'add',
    'Study',
    '--weekly-budget',
    '120',
    '--budget',
    '600',
    '--notes',
    'draft',
  );
  const prefix = project.id.slice(0, 12);
  assert.equal(
    call('project', 'budget', prefix, '--week', '2024-02-29', '--minutes', '0')
      .weekStart,
    '2024-02-26',
  );
  const cleared = call(
    'project',
    'budget',
    project.id,
    '--week',
    '2024-03-01',
    '--minutes',
    'none',
  );
  assert.equal(cleared.minutes, 0);
  assert.ok(cleared.deletedAt);
  const edited = call(
    'project',
    'edit',
    prefix,
    '--name',
    '  Study 2  ',
    '--budget',
    'none',
  );
  assert.equal(edited.name, 'Study 2');
  assert.equal(edited.totalBudgetMinutes, null);
  for (const op of [
    'done',
    'reopen',
    'archive',
    'unarchive',
    'delete',
    'restore',
  ])
    call('project', op, prefix);
  assert.equal(call('project', 'show', prefix).createdAt, project.createdAt);
  assert.equal(call('project', 'list').length, 1);
  await rejected('project', 'edit', prefix, '--budget', '-1');
  const file = join(root, '合成.txt');
  await writeFile(file, 'two\nlines  ✏️\n');
  const day = '2024-02-29';
  const note = call('note', 'add', '--date', day, '--file', file);
  assert.equal(note.text, 'two\nlines  ✏️\n');
  const notes = call('note', 'list', '--search', 'TW', '--date', day);
  assert.deepEqual(notes, [note]);
  const output = join(root, 'out.txt');
  call('note', 'export', '--output', output);
  assert.equal(await readFile(output, 'utf8'), notesText(notes));
  call('note', 'delete', note.id);
  await rejected('note', 'edit', note.id, '--text', 'changed');
  assert.equal(call('note', 'list', '--deleted').length, 1);
  call('note', 'restore', note.id);
  call('note', 'edit', note.id, '--text', 'updated', '--date', '2024-02-28');
  assert.equal(call('note', 'show', note.id).text, 'updated');
  const check = call('habit', 'add', 'Stretch', '--date', day);
  assert.equal(
    call('habit', 'check', check.id, '--date', day)[0].after.amount,
    1,
  );
  assert.equal(
    call('habit', 'set', check.id, '--amount', '0', '--date', day)[0].after
      .deletedAt != null,
    true,
  );
  await invalidTotal(check.id, '2', day, {
    en: 'Enter a valid amount',
    'zh-CN': '请输入有效数量',
  });
  const h = call(
    'habit',
    'add',
    'Water',
    '--kind',
    'quantity',
    '--unit',
    'cup',
    '--step',
    '0.5',
    '--frequency',
    'weekly-total',
    '--target',
    '4',
    '--date',
    day,
  );
  const log = call('habit', 'check', h.id, '--date', day, '--note', 'first');
  assert.equal(log[0].after.amount, 0.5);
  call('habit', 'skip', h.id, '--date', day);
  const resumed = call(
    'habit',
    'check',
    h.id,
    '--date',
    day,
    '--amount',
    '1.25',
  );
  assert.equal(resumed.length, 2);
  assert.ok(resumed[0].after.deletedAt);
  call('habit', 'uncheck', resumed[1].after.id);
  const total = call('habit', 'set', h.id, '--amount', '2.75', '--date', day);
  assert.equal(total.length, 2);
  assert.equal(total[0].after.id, log[0].after.id);
  assert.ok(total[0].after.deletedAt);
  assert.equal(total.at(-1).after.note, 'first');
  const replacement = call(
    'habit',
    'set',
    h.id,
    '--amount',
    '3.5',
    '--date',
    day,
  );
  assert.equal(replacement.length, 1);
  assert.deepEqual(replacement[0].before, total.at(-1).after);
  assert.equal(replacement[0].after.amount, 3.5);
  const update = call('habit', 'edit', h.id, '--target', '8', '--date', day);
  assert.equal(update.goals.at(-1).effectiveFrom, '2024-03-04');
  for (const op of ['pause', 'resume', 'archive', 'unarchive'])
    call('habit', op, h.id, '--date', '2024-03-01');
  const duration = call(
    'habit',
    'add',
    'Practice',
    '--kind',
    'duration',
    '--target',
    '20',
    '--date',
    day,
    '--bound',
    'range',
    '--upper',
    '60',
    '--match',
    'category',
    '--match-id',
    category.id,
    '--goal-alert',
    'on',
    '--tag',
    'learn',
    '--project',
    prefix,
  );
  call(
    'add',
    '--from',
    day + 'T23:40Z',
    '--to',
    '2024-03-01T00:05Z',
    '--text',
    'session',
    '--category',
    'Lab',
  );
  await invalidTotal(duration.id, '19', day, {
    en: 'The total cannot be less than the linked time entries',
    'zh-CN': '总量不能小于关联时间记录的投入',
  });
  call('habit', 'set', duration.id, '--amount', '26.5', '--date', day);
  const timer = call('habit', 'start', duration.id);
  assert.equal(timer.categoryId, category.id);
  assert.equal(timer.habitId, duration.id);
  assert.equal(timer.projectId, project.id);
  call('stop', '--keep', '--id', timer.id);
  assert.equal(call('habit', 'list').length, 3);
  assert.equal(call('habit', 'show', duration.id).name, 'Practice');
  const ws = await portable();
  assert.equal(habitDay(duration, day, habitIndex(ws, day, day)).amount, 26.5);
  assert.equal(ws.projectBudgets.length, 1);
  assert.equal(ws.notes.length, 1);
  assert.equal(ws.manifest.requiredFeatures.includes('time-goals-v1'), true);
  assert.equal(call('doctor').valid, true);
  console.log(
    'Native categories, project budgets, notes, habit targets, logs and linked timers passed',
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
