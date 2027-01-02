import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  clone,
  validateWorkspace,
  toFiles,
  fromFiles,
  mergeWorkspaces,
  updateEntry,
  dateKey,
  shiftDate,
} from '../../lib/core.ts';
import {
  addHabit,
  addHabitLog,
  habitIndex,
  habitDay,
  habitPeriod,
  habitStatistics,
  updateHabit,
  pauseHabit,
  setHabitTotal,
  habitDayVersion,
  undoHabitLogs,
  ALL_WEEKDAYS,
  habitsCsv,
  habitWeek,
} from '../../lib/habits.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';
import { backup, parseBackup, initialState } from '../../lib/browser-store.ts';

const today = dateKey(Date.now(), 'UTC');
function setup(kind = 'quantity', goal = {}) {
  const w = createWorkspace();
  const h = addHabit(
    w,
    {
      name: 'Reading',
      kind,
      startDate: '2026-01-01',
      goal: {
        period: 'day',
        target: kind === 'check' ? 1 : 10,
        weekdays: ALL_WEEKDAYS,
        daysPerWeek: null,
        ...goal,
      },
    },
    'device-a',
  );
  return { w, h };
}
void test('habits round-trip through portable files and legacy workspaces normalize without requiring the feature', () => {
  const old = createWorkspace();
  delete old.habits;
  delete old.habitLogs;
  assert.equal(validateWorkspace(old).habits.length, 0);
  assert.ok(!old.manifest.requiredFeatures.includes('habits-v1'));
  const { w, h } = setup();
  addHabitLog(
    w,
    h.id,
    { date: today, timeZone: 'UTC', amount: 3, note: 'chapter' },
    'a',
  );
  assert.deepEqual(fromFiles(toFiles(w)), w);
  const missing = clone(w);
  missing.manifest.requiredFeatures = missing.manifest.requiredFeatures.filter(
    (f) => f !== 'habits-v1',
  );
  assert.throws(() => validateWorkspace(missing), /habits-v1/);
  const malformed = clone(w);
  malformed.habitLogs[0].habitId = 'missing-habit';
  assert.throws(() => validateWorkspace(malformed), /打卡/);
});
void test('independent quantity additions merge; editing one event concurrently preserves a conflict', () => {
  const { w, h } = setup(),
    a = clone(w),
    b = clone(w);
  addHabitLog(a, h.id, { date: today, timeZone: 'UTC', amount: 3 }, 'a');
  addHabitLog(b, h.id, { date: today, timeZone: 'UTC', amount: 4 }, 'b');
  const merged = mergeWorkspaces(w, a, b);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(
    habitDay(h, today, habitIndex(merged.workspace, today, today)).amount,
    7,
  );
  const base = merged.workspace,
    left = clone(base),
    right = clone(base);
  left.habitLogs[0].amount = 5;
  right.habitLogs[0].amount = 6;
  const result = mergeWorkspaces(base, left, right);
  assert.equal(result.conflicts[0].collection, 'habitLogs');
  assert.ok(
    habitIndex(result.workspace, today, today, result.conflicts).blocked.has(
      h.id,
    ),
  );
});
void test('same-day boolean check-in from two devices is idempotent; different notes conflict', () => {
  const { w, h } = setup('check'),
    a = clone(w),
    b = clone(w);
  addHabitLog(a, h.id, { date: today, timeZone: 'UTC' }, 'a');
  addHabitLog(b, h.id, { date: today, timeZone: 'Asia/Shanghai' }, 'b');
  let result = mergeWorkspaces(w, a, b);
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.workspace.habitLogs.length, 1);
  b.habitLogs[0].note = 'different';
  result = mergeWorkspaces(w, a, b);
  assert.equal(result.conflicts.length, 1);
});
void test('set total replaces observed manual events, supports undo and rejects a stale form', () => {
  const { w, h } = setup();
  addHabitLog(w, h.id, { date: today, timeZone: 'UTC', amount: 3 }, 'a');
  const old = habitDayVersion(w, h.id, today);
  addHabitLog(w, h.id, { date: today, timeZone: 'UTC', amount: 4 }, 'a');
  assert.throws(
    () => setHabitTotal(w, h.id, today, 'UTC', 2, 'a', old),
    /重新打开/,
  );
  const undo = setHabitTotal(
    w,
    h.id,
    today,
    'UTC',
    2,
    'a',
    habitDayVersion(w, h.id, today),
  );
  assert.equal(habitDay(h, today, habitIndex(w, today, today)).amount, 2);
  undoHabitLogs(w, undo);
  assert.equal(habitDay(h, today, habitIndex(w, today, today)).amount, 7);
  validateWorkspace(w);
});
void test('duration follows linked records across midnight and DST, without duplicating actual entries', () => {
  const { w, h } = setup('duration');
  const record = {
    schemaVersion: 1,
    id: crypto.randomUUID(),
    habitId: h.id,
    createdAt: '2026-03-08T05:00:00Z',
    updatedAt: '2026-03-08T05:00:00Z',
    startedAt: '2026-03-08T04:30:00Z',
    endedAt: '2026-03-08T08:30:00Z',
    startTimeZone: 'America/New_York',
    endTimeZone: 'America/New_York',
    description: 'reading',
    categoryId: null,
    tagIds: [],
    taskId: null,
    planId: null,
    source: 'manual',
    createdOnDeviceId: 'a',
    deletedAt: null,
    extensions: {},
  };
  w.entries.push(record);
  validateWorkspace(w);
  let index = habitIndex(w, '2026-03-07', '2026-03-08');
  assert.equal(habitDay(h, '2026-03-07', index).recorded, 30);
  assert.equal(habitDay(h, '2026-03-08', index).recorded, 210);
  assert.equal(w.entries.length, 1);
  assert.throws(
    () =>
      setHabitTotal(
        w,
        h.id,
        '2026-03-08',
        'UTC',
        30,
        'a',
        habitDayVersion(w, h.id, '2026-03-08'),
      ),
    /关联时间/,
  );
  updateEntry(w, record.id, { endedAt: '2026-03-08T07:30:00Z' });
  index = habitIndex(w, '2026-03-07', '2026-03-08');
  assert.equal(habitDay(h, '2026-03-08', index).recorded, 150);
  updateEntry(w, record.id, { deletedAt: new Date().toISOString() });
  assert.equal(
    habitDay(h, '2026-03-08', habitIndex(w, '2026-03-08', '2026-03-08')).amount,
    0,
  );
});
void test('weekly distinct days, pause and goal revisions preserve previous results', () => {
  const { w, h } = setup('quantity', {
    period: 'week',
    target: 10,
    daysPerWeek: 3,
  });
  for (const day of ['2026-09-07', '2026-09-08', '2026-09-09'])
    addHabitLog(w, h.id, { date: day, timeZone: 'UTC', amount: 12 }, 'a');
  addHabitLog(
    w,
    h.id,
    { date: '2026-09-07', timeZone: 'UTC', amount: 10 },
    'b',
  );
  const index = habitIndex(w, '2026-09-07', '2026-09-20');
  assert.equal(habitPeriod(h, '2026-09-09', index).value, 3);
  const next = updateHabit(
    w,
    h.id,
    {},
    { period: 'week', target: 20, weekdays: ALL_WEEKDAYS, daysPerWeek: 4 },
    '2026-09-09',
  );
  assert.equal(next.goals.at(-1).effectiveFrom, '2026-09-14');
  assert.ok(habitPeriod(next, '2026-09-09', index).complete);
  const stats = habitStatistics(
    next,
    '2026-09-07',
    '2026-09-20',
    index,
    '2026-09-17',
  );
  assert.equal(stats.periods, 1);
  assert.equal(stats.rate, 1);
  pauseHabit(w, h.id, '2026-09-14', true);
  pauseHabit(w, h.id, '2026-09-16', false);
  assert.ok(habitDay(w.habits[0], '2026-09-15', index).paused);
  assert.ok(!habitDay(w.habits[0], '2026-09-16', index).paused);
});
void test('skip preserves partial work and progress resumes it; future checks are rejected', () => {
  const { w, h } = setup();
  addHabitLog(w, h.id, { date: today, timeZone: 'UTC', amount: 3 }, 'a');
  const undo = addHabitLog(
    w,
    h.id,
    { date: today, timeZone: 'UTC', status: 'skipped' },
    'a',
  );
  assert.equal(
    habitDay(h, today, habitIndex(w, today, today)).state,
    'skipped',
  );
  undoHabitLogs(w, undo);
  assert.equal(habitDay(h, today, habitIndex(w, today, today)).amount, 3);
  assert.throws(
    () =>
      addHabitLog(w, h.id, { date: shiftDate(today, 2), timeZone: 'UTC' }, 'a'),
    /提前/,
  );
});
void test('join remaps habit taxonomy and CSV escapes untrusted content', () => {
  const { w, h } = setup();
  h.categoryId = w.categories[0].id;
  h.name = '=SUM(1)';
  const other = createWorkspace();
  const joined = joinWorkspace(w, other).workspace;
  assert.equal(joined.habits[0].categoryId, other.categories[0].id);
  validateWorkspace(joined);
  assert.match(habitsCsv(w, today, today), /'=SUM/);
});
void test('backup preserves habit conflict candidates', () => {
  const { w, h } = setup(),
    local = clone(w),
    remote = clone(w);
  local.habits[0].name = 'local';
  remote.habits[0].name = 'remote';
  const merged = mergeWorkspaces(w, local, remote);
  const state = initialState();
  state.workspace = merged.workspace;
  state.conflicts = merged.conflicts;
  const parsed = parseBackup(backup(state));
  assert.equal(parsed.workspace.habits[0].id, h.id);
  assert.equal(parsed.recovery.conflicts.length, 1);
});

void test('competing completion and skip, and competing total replacements, preserve conflict candidates', () => {
  for (const kind of ['check', 'quantity']) {
    const { w, h } = setup(kind),
      a = clone(w),
      b = clone(w);
    if (kind === 'check') {
      addHabitLog(a, h.id, { date: today, timeZone: 'UTC' }, 'a');
      addHabitLog(
        b,
        h.id,
        { date: today, timeZone: 'UTC', status: 'skipped' },
        'b',
      );
    } else {
      setHabitTotal(
        a,
        h.id,
        today,
        'UTC',
        2,
        'a',
        habitDayVersion(a, h.id, today),
      );
      setHabitTotal(
        b,
        h.id,
        today,
        'UTC',
        3,
        'b',
        habitDayVersion(b, h.id, today),
      );
    }
    const result = mergeWorkspaces(w, a, b);
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.conflicts[0].collection, 'habitLogs');
    validateWorkspace(result.workspace);
  }
});
void test('set total retains notes and concurrent unseen additions, and malformed checks are atomic', () => {
  const { w, h } = setup();
  addHabitLog(
    w,
    h.id,
    { date: today, timeZone: 'UTC', amount: 4, note: 'original note' },
    'a',
  );
  const a = clone(w),
    b = clone(w);
  setHabitTotal(a, h.id, today, 'UTC', 2, 'a', habitDayVersion(a, h.id, today));
  addHabitLog(b, h.id, { date: today, timeZone: 'UTC', amount: 3 }, 'b');
  const merged = mergeWorkspaces(w, a, b);
  assert.equal(merged.conflicts.length, 0);
  const day = habitDay(h, today, habitIndex(merged.workspace, today, today));
  assert.equal(day.amount, 5);
  assert.ok(day.logs.some((l) => l.note === 'original note'));
  const c = setup('check');
  const before = clone(c.w);
  assert.throws(
    () =>
      setHabitTotal(
        c.w,
        c.h.id,
        today,
        'UTC',
        0.5,
        'a',
        habitDayVersion(c.w, c.h.id, today),
      ),
    /有效数量/,
  );
  assert.deepEqual(c.w, before);
});
void test('yearly reports accept full aligned weeks and malformed goal arrays fail validation', () => {
  const { w, h } = setup();
  const from = shiftDate(today, -364);
  assert.doesNotThrow(() =>
    habitStatistics(
      h,
      from,
      today,
      habitIndex(w, habitWeek(from), shiftDate(habitWeek(today), 6)),
      today,
    ),
  );
  const bad = clone(w);
  bad.habits[0].goals = [null];
  assert.throws(() => validateWorkspace(bad), /习惯格式/);
  const immutable = updateHabit(w, h.id, { kind: 'duration', unit: 'minutes' });
  assert.equal(immutable.kind, 'quantity');
  assert.equal(immutable.unit, h.unit);
});

void test('10k progress events are indexed once for a full-year report', (t) => {
  const { w, h } = setup();
  const at = new Date().toISOString();
  for (let i = 0; i < 10000; i++)
    w.habitLogs.push({
      schemaVersion: 1,
      id: `benchmark-habit-log-${i}`,
      habitId: h.id,
      date: shiftDate(today, -(i % 200)),
      timeZone: 'UTC',
      status: 'progress',
      amount: 1,
      note: '',
      createdAt: at,
      updatedAt: at,
      createdOnDeviceId: 'benchmark',
      deletedAt: null,
    });
  const start = performance.now(),
    index = habitIndex(w, shiftDate(today, -364), today);
  const result = habitStatistics(
    h,
    shiftDate(today, -364),
    today,
    index,
    today,
  );
  assert.equal(result.total, 10000);
  assert.equal(index.days.get(h.id).size, 200);
  t.diagnostic(
    `10k habit logs + year summary: ${(performance.now() - start).toFixed(1)} ms`,
  );
});

void test('setting a total to zero still conflicts with a concurrent replacement', () => {
  const { w, h } = setup(),
    a = clone(w),
    b = clone(w);
  setHabitTotal(a, h.id, today, 'UTC', 0, 'a', habitDayVersion(a, h.id, today));
  setHabitTotal(b, h.id, today, 'UTC', 2, 'b', habitDayVersion(b, h.id, today));
  validateWorkspace(a);
  const result = mergeWorkspaces(w, a, b);
  assert.equal(result.conflicts.length, 1);
});

void test('a failed Rust replacement leaves the visible daily total and source logs intact', async () => {
  const { setActionEngine } = await import('../../lib/action-engine.ts');
  const { exchange } = await import('../../scripts/test-core.mjs');
  const { w, h } = setup();
  addHabitLog(w, h.id, { date: today, timeZone: 'UTC', amount: 4 }, 'a');
  const original = clone(w);
  const expected = habitDayVersion(w, h.id, today);
  let attempted = false;
  const previous = setActionEngine((raw) => {
    if (JSON.parse(raw).op === 'habitLog') {
      attempted = true;
      return null;
    }
    return exchange(raw);
  });
  try {
    assert.throws(
      () => setHabitTotal(w, h.id, today, 'UTC', 9, 'a', expected),
      { code: 'storage.journal' },
    );
    assert.equal(attempted, true);
    assert.deepEqual(w, original);
  } finally {
    setActionEngine(previous);
  }
});

void test('progress pages retain source notes locally and reject incomplete replies', async () => {
  const { progressProgram } = await import('../../lib/habit-progress.ts');
  const { run, runInline } = await import('../../lib/operation.ts');
  const { w, h } = setup();
  const start = '2026-01-01',
    end = '2026-12-31';
  const subjects = Array.from({ length: 5 }, (_, i) => ({
    ...h,
    id: h.id + '-' + i,
    notes: 'private'.repeat(180000),
  }));
  const index = habitIndex(w, start, end);
  const query = progressProgram(index, subjects, start, end);
  const first = query.next();
  assert.equal(first.value.op, 'habitProgress');
  assert.equal(first.value.args.series.length, 2);
  assert.doesNotMatch(JSON.stringify(first.value.args), /private/);
  assert.throws(() => query.next([]), { code: 'core.command' });
  assert.equal(index.prepared, undefined);
  const review = {
    habit: subjects[0],
    range: { from: start, to: end, today: '2027-01-01' },
  };
  const inline = runInline(
    progressProgram(index, subjects, start, end, review),
  );
  const ipc = await run(progressProgram(index, subjects, start, end, review));
  for (const habit of subjects) {
    assert.deepEqual(
      habitPeriod(habit, end, inline),
      habitPeriod(habit, end, ipc),
    );
  }
  const report = habitStatistics(
    subjects[0],
    start,
    end,
    ipc,
    review.range.today,
  );
  assert.equal(report.rows.length, 365);
  assert.equal(report.unrecordedDays, 365);
  assert.throws(() => habitDay(subjects[0], '2025-01-01', ipc), {
    code: 'core.command',
  });
});
