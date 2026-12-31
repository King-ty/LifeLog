import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  createWorkspace,
  addEntry,
  validateWorkspace,
  clone,
} from '../../lib/core.ts';
import {
  addHabit,
  addHabitLog,
  updateHabit,
  pauseHabit,
  ALL_WEEKDAYS,
  habitDay,
  habitIndex,
} from '../../lib/habits.ts';
import { reminderItems } from '../../lib/reminders.ts';
import { addPlan } from '../../lib/plans.ts';
import { createSeries, occurrence } from '../../lib/recurrence.ts';
import { demoWorkspace } from '../../lib/demo.ts';
import {
  buildSearchIndex,
  searchWorkspace,
} from '../../lib/workspace-search.ts';

function setup(kind = 'check', goal = {}) {
  const w = createWorkspace();
  const h = addHabit(
    w,
    {
      name: 'Reading',
      kind,
      startDate: '2026-01-01',
      goal: {
        period: 'day',
        target: kind === 'check' ? 1 : 20,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: null,
        ...goal,
      },
    },
    'test-device',
  );
  return { w, h };
}

void test('habit reminders are opt-in, use the device or creation zone, and cancel after check/skip/pause', () => {
  const { w, h } = setup();
  const now = Date.parse('2026-09-14T06:00Z');
  const items = () =>
    reminderItems(w, now, 'Asia/Shanghai', [], 'Europe/London');
  assert.equal(items().length, 0);
  updateHabit(w, h.id, {
    reminder: { time: '09:00', mode: 'local', timeZone: 'Asia/Shanghai' },
  });
  assert.equal(items()[0].due, Date.parse('2026-09-14T08:00Z'));
  updateHabit(w, h.id, {
    reminder: { time: '09:00', mode: 'fixed', timeZone: 'Asia/Shanghai' },
  });
  assert.equal(items()[0].due, Date.parse('2026-09-14T01:00Z'));
  addHabitLog(
    w,
    h.id,
    { date: '2026-09-14', timeZone: 'Asia/Shanghai' },
    'test-device',
  );
  assert.equal(items()[0].due, Date.parse('2026-09-15T01:00Z'));
  addHabitLog(
    w,
    h.id,
    { date: '2026-09-15', timeZone: 'Asia/Shanghai', status: 'skipped' },
    'test-device',
  );
  assert.equal(items()[0].due, Date.parse('2026-09-16T01:00Z'));
  pauseHabit(w, h.id, '2026-09-16', true);
  assert.equal(items().length, 0);
});

void test('weekly targets stop remaining reminders in that week and conflicted habits never schedule', () => {
  const { w, h } = setup('check', { period: 'week', daysPerWeek: 2 });
  updateHabit(w, h.id, {
    reminder: { time: '18:00', mode: 'fixed', timeZone: 'UTC' },
  });
  for (const date of ['2026-09-14', '2026-09-15'])
    addHabitLog(w, h.id, { date, timeZone: 'UTC' }, 'a');
  const now = Date.parse('2026-09-15T12:00Z');
  assert.equal(
    reminderItems(w, now, 'UTC')[0].due,
    Date.parse('2026-09-21T18:00Z'),
  );
  const conflicts = [
    {
      collection: 'habitLogs',
      entityId: w.habitLogs[0].id,
      local: w.habitLogs[0],
    },
  ];
  assert.equal(reminderItems(w, now, 'UTC', conflicts).length, 0);
});

void test('planned and recurring habit blocks inherit the link only for duration habits', () => {
  const { w, h } = setup('duration');
  const p = addPlan(
    w,
    {
      title: h.name,
      habitId: h.id,
      schedule: {
        kind: 'timed',
        start: '2026-09-14T08:00:00Z',
        end: '2026-09-14T09:00:00Z',
        timeZone: 'UTC',
      },
    },
    'a',
  );
  const series = createSeries(w, p, { frequency: 'daily', until: null });
  const next = occurrence(series, '2026-09-15');
  assert.equal(next.habitId, h.id);
  const e = addEntry(
    w,
    {
      planId: p.id,
      startedAt: p.schedule.start,
      endedAt: p.schedule.end,
      timeZone: 'UTC',
    },
    'a',
  );
  assert.equal(e.habitId, h.id);
  assert.equal(
    habitDay(h, '2026-09-14', habitIndex(w, '2026-09-14', '2026-09-14'))
      .recorded,
    60,
  );
  const c = setup();
  const cp = addPlan(
    c.w,
    { title: c.h.name, habitId: c.h.id, schedule: clone(p.schedule) },
    'a',
  );
  const ce = addEntry(
    c.w,
    {
      planId: cp.id,
      startedAt: p.schedule.start,
      endedAt: p.schedule.end,
      timeZone: 'UTC',
    },
    'a',
  );
  assert.ok(!ce.habitId);
  validateWorkspace(w);
  validateWorkspace(c.w);
});

void test('examples contain valid habits and habit notes are searchable', () => {
  const w = validateWorkspace(demoWorkspace());
  assert.equal(w.habits.length, 3);
  const h = w.habits[1];
  addHabitLog(
    w,
    h.id,
    { date: h.startDate, timeZone: 'UTC', note: 'searchable habit memory' },
    'a',
  );
  const result = searchWorkspace(
    buildSearchIndex(w),
    'searchable habit memory',
    { kind: 'habit' },
  );
  assert.ok(result.items.some((r) => r.id === h.id));
});

void test('CLI habits survive export/import and support counting, reminders, time records and reports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lifelog-habits-'));
  const a = join(root, 'a'),
    b = join(root, 'b');
  function run(path, args, json = true) {
    const result = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/lifelog.mjs'),
        '--path',
        path,
        ...args,
        ...(json ? ['--json'] : []),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    return json ? JSON.parse(result.stdout) : result.stdout;
  }
  try {
    run(a, ['init']);
    const h = run(a, [
      'habit',
      'add',
      'Water',
      '--kind',
      'quantity',
      '--target',
      '6',
      '--unit',
      'cups',
      '--date',
      '2026-09-01',
    ]);
    assert.equal(h.reminder, null);
    run(a, [
      'habit',
      'check',
      h.id,
      '--amount',
      '2',
      '--date',
      '2026-09-14',
      '--note',
      'Morning',
    ]);
    run(a, ['habit', 'set', h.id, '--amount', '3', '--date', '2026-09-14']);
    const report = run(a, [
      'habit',
      'report',
      h.id,
      '--from',
      '2026-09-14',
      '--to',
      '2026-09-14',
    ]);
    assert.equal(report[0].total, 3);
    const csv = run(
      a,
      [
        'habit',
        'report',
        h.id,
        '--from',
        '2026-09-14',
        '--to',
        '2026-09-14',
        '--format',
        'csv',
      ],
      false,
    );
    assert.match(csv, /Morning/);
    const d = run(a, [
      'habit',
      'add',
      'Read',
      '--kind',
      'duration',
      '--target',
      '20',
      '--date',
      '2026-09-01',
    ]);
    run(a, [
      'add',
      '--habit',
      d.id,
      '--from',
      '2026-09-14T08:00Z',
      '--to',
      '2026-09-14T08:30Z',
      '--timezone',
      'UTC',
    ]);
    const time = run(a, [
      'habit',
      'report',
      d.id,
      '--from',
      '2026-09-14',
      '--to',
      '2026-09-14',
      '--timezone',
      'UTC',
    ]);
    assert.equal(time[0].total, 30);
    const backup = join(root, 'backup.zip');
    run(a, ['export', '--format', 'zip', '--output', backup]);
    run(b, ['init']);
    const replaceArgs = ['import', backup, '--replace'];
    const reviewToken = run(b, [...replaceArgs, '--preview']).version;
    run(b, [...replaceArgs, '--expect-review', reviewToken]);
    assert.equal(run(b, ['habit', 'list']).length, 2);
    assert.equal(
      run(b, [
        'habit',
        'report',
        h.id,
        '--from',
        '2026-09-14',
        '--to',
        '2026-09-14',
      ])[0].total,
      3,
    );
    run(b, ['doctor']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
