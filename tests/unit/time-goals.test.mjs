import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createWorkspace,
  addEntry,
  ensureTags,
  clone,
  toFiles,
  fromFiles,
  validateWorkspace,
  mergeWorkspaces,
} from '../../lib/core.ts';
import {
  addHabit,
  updateHabit,
  habitDay,
  habitDayVersion,
  habitIndex,
  startHabit,
  ALL_WEEKDAYS,
} from '../../lib/habits.ts';
import { backup, initialState, parseBackup } from '../../lib/browser-store.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';

const day = '2026-02-16',
  tomorrow = '2026-02-17';
const defaults = {
  period: 'day',
  target: 30,
  weekdays: ALL_WEEKDAYS,
  daysPerWeek: null,
};
function goal(w, rule = {}) {
  return addHabit(
    w,
    {
      kind: 'duration',
      name: 'Reading',
      startDate: day,
      goal: { ...defaults, ...rule },
    },
    'alpha',
  );
}
function record(w, fields = {}) {
  return addEntry(
    w,
    {
      startedAt: day + 'T10:00:00Z',
      endedAt: day + 'T10:30:00Z',
      timeZone: 'UTC',
      ...fields,
    },
    'alpha',
  );
}

void test('a record counts once per effective source even with a direct link, child classification and a matching tag', () => {
  const w = createWorkspace(),
    [parent, child] = w.categories;
  child.parentId = parent.id;
  const tag = ensureTags(w, ['book'])[0];
  const category = goal(w, { match: { by: 'category', id: parent.id } });
  const tagged = goal(w, { match: { by: 'tag', id: tag } });
  const direct = goal(w);
  const before = habitDayVersion(w, category.id, day);
  const entry = record(w, {
    categoryId: child.id,
    tags: ['book'],
    habitId: category.id,
  });
  assert.notEqual(before, habitDayVersion(w, category.id, day));
  let index = habitIndex(w, day, day);
  for (const h of [category, tagged]) {
    const d = habitDay(h, day, index);
    assert.equal(d.recorded, 30);
    assert.equal(d.entries.length, 1);
    assert.ok(d.complete);
  }
  assert.equal(habitDay(direct, day, index).recorded, 0);
  record(w, { habitId: direct.id });
  const conflict = {
    collection: 'entries',
    entityId: entry.id,
    local: entry,
    remote: null,
    base: null,
  };
  index = habitIndex(w, day, day, [conflict]);
  assert.equal(habitDay(direct, day, index).recorded, 30);
  for (const h of [category, tagged]) {
    assert.ok(index.blocked.has(h.id));
    assert.equal(habitDay(h, day, index).recorded, 0);
  }
  entry.deletedAt = tomorrow + 'T00:00Z';
  assert.equal(habitDay(tagged, day, habitIndex(w, day, day)).recorded, 0);
});

void test('a category goal changing to a tag keeps prior days and splits a crossing entry at local midnight', () => {
  const w = createWorkspace();
  const category = w.categories[0].id,
    tag = ensureTags(w, ['book'])[0];
  const h = goal(w, { match: { by: 'category', id: category } });
  const updated = updateHabit(
    w,
    h.id,
    {},
    { ...defaults, match: { by: 'tag', id: tag } },
    day,
  );
  record(w, {
    startedAt: day + 'T15:30Z',
    endedAt: day + 'T16:10Z',
    timeZone: 'Asia/Shanghai',
    categoryId: category,
  });
  record(w, {
    startedAt: day + 'T16:10Z',
    endedAt: day + 'T16:25Z',
    timeZone: 'Asia/Shanghai',
    tags: ['book'],
  });
  const index = habitIndex(w, day, tomorrow);
  assert.equal(habitDay(updated, day, index).recorded, 30);
  assert.equal(habitDay(updated, tomorrow, index).recorded, 15);
  const running = startHabit(
    w,
    h.id,
    'alpha',
    'Asia/Shanghai',
    day + 'T17:10Z',
  );
  assert.deepEqual(running.tagIds, [tag]);
  assert.equal(
    habitDay(updated, tomorrow, habitIndex(w, tomorrow, tomorrow)).recorded,
    15,
  );
});

void test('legacy goals stay compatible, new sources survive joining, conflict merge, portable export and backup', () => {
  const w = createWorkspace();
  goal(w);
  assert.ok(!w.manifest.requiredFeatures.includes('time-goals-v1'));
  const cat = w.categories[0].id;
  const h = goal(w, { match: { by: 'category', id: cat } });
  const id = ensureTags(w, ['topic'])[0];
  const tagged = goal(w, { match: { by: 'tag', id } });
  assert.deepEqual(
    fromFiles(toFiles(w)).habits.find((x) => x.id === h.id).goals,
    h.goals,
  );
  const state = initialState();
  state.workspace = w;
  assert.deepEqual(
    parseBackup(backup(state)).workspace.habits.find((x) => x.id === h.id)
      .goals,
    h.goals,
  );
  const missing = clone(w);
  missing.manifest.requiredFeatures = missing.manifest.requiredFeatures.filter(
    (f) => f !== 'time-goals-v1',
  );
  assert.throws(() => validateWorkspace(missing), /time-goals-v1/);
  const other = createWorkspace(),
    otherTag = ensureTags(other, ['topic'])[0];
  const joined = joinWorkspace(w, other).workspace;
  assert.equal(
    joined.habits.find((x) => x.id === h.id).goals[0].match.id,
    other.categories[0].id,
  );
  assert.equal(
    joined.habits.find((x) => x.id === tagged.id).goals[0].match.id,
    otherTag,
  );
  const local = clone(w),
    remote = clone(w);
  local.habits[1].goals[0].match.id = w.categories[1].id;
  remote.habits[1].goals[0].match.id = w.categories[2].id;
  assert.equal(mergeWorkspaces(w, local, remote).conflicts[0].entityId, h.id);
  assert.throws(() => goal(w, { match: { by: 'tag', id: 'nonexistent' } }));
  assert.throws(() => goal(w, { match: { by: 'invalid', id: cat } }));
  assert.equal(
    startHabit(w, h.id, 'alpha', 'UTC', day + 'T12:00Z').categoryId,
    cat,
  );
});

import { goalResult } from '../../lib/time-goals.ts';
import { habitPeriod, habitStatistics, habitsCsv } from '../../lib/habits.ts';
void test('thresholds compare unrounded seconds and include both boundaries; legacy rules still mean at least', () => {
  for (const [rule, expected] of [
    [{}, ['below', 'within', 'within', 'within', 'within']],
    [{ bound: 'max' }, ['within', 'within', 'over', 'over', 'over']],
    [
      { bound: 'range', upper: 40 },
      ['below', 'within', 'within', 'within', 'over'],
    ],
  ]) {
    const w = createWorkspace(),
      h = goal(w, rule);
    const samples = [30 - 1 / 60, 30, 30 + 1 / 60, 40, 40 + 1 / 60];
    assert.deepEqual(
      samples.map((value) => goalResult(h.goals[0], value)),
      expected,
    );
    const entry = record(w, { habitId: h.id });
    for (const [i, minutes] of samples.entries()) {
      entry.endedAt = new Date(
        Date.parse(entry.startedAt) + Math.round(minutes * 60000),
      ).toISOString();
      const index = habitIndex(w, day, day);
      assert.equal(habitDay(h, day, index).complete, expected[i] === 'within');
      assert.equal(
        habitPeriod(h, day, index).complete,
        expected[i] === 'within',
      );
    }
    assert.deepEqual(fromFiles(toFiles(w)).habits[0].goals, h.goals);
    assert.ok(habitsCsv(w, day, day).includes(rule.bound || 'min'));
  }
});
void test('weekly bounds reset and edits retain earlier limits, including closed-period statistics', () => {
  const w = createWorkspace(),
    h = goal(w, { period: 'week', bound: 'max', target: 30 });
  record(w, { habitId: h.id });
  record(w, {
    habitId: h.id,
    startedAt: tomorrow + 'T12:00Z',
    endedAt: tomorrow + 'T12:05Z',
  });
  const next = updateHabit(
    w,
    h.id,
    {},
    { ...defaults, period: 'week', bound: 'range', target: 10, upper: 40 },
    day,
  );
  record(w, {
    habitId: h.id,
    startedAt: '2026-02-23T12:00Z',
    endedAt: '2026-02-23T12:10Z',
  });
  const index = habitIndex(w, day, '2026-03-01');
  const first = habitPeriod(next, day, index),
    second = habitPeriod(next, '2026-02-23', index);
  assert.deepEqual(
    [first.value, first.complete, second.value, second.complete],
    [35, false, 10, true],
  );
  assert.equal(
    habitStatistics(next, day, '2026-03-01', index, '2026-03-02').rate,
    0.5,
  );
});
void test('reject ambiguous ranges and incompatible goal kinds before mutation', () => {
  const w = createWorkspace();
  for (const rule of [
    { bound: 'range' },
    { bound: 'range', upper: 30 },
    { bound: 'range', upper: 29 },
    { upper: 42 },
    { bound: 'wrong' },
    { bound: 'max', period: 'week', daysPerWeek: 2 },
  ]) {
    assert.throws(() => goal(w, rule));
  }
  assert.throws(() =>
    addHabit(
      w,
      {
        name: 'water',
        kind: 'quantity',
        startDate: day,
        goal: { ...defaults, bound: 'max' },
      },
      'alpha',
    ),
  );
  assert.equal(w.habits.length, 0);
  assert.ok(!w.manifest.requiredFeatures.includes('time-goals-v1'));
});

import { withRunningTime } from '../../lib/habit-progress.ts';
import { goalReminders } from '../../lib/goal-reminders.ts';
import {
  reminderItems,
  claimNotifications,
  settleNotifications,
} from '../../lib/reminders.ts';
import { scheduledCandidates } from '../../lib/reminder-scheduler.ts';
void test('running goals update separately from finished reports, signal once and never stop a timer', () => {
  const w = createWorkspace(),
    h = goal(w, { bound: 'range', upper: 40 });
  const entry = startHabit(w, h.id, 'alpha', 'UTC', day + 'T10:00:00Z');
  const start = Date.parse(entry.startedAt),
    minute = 60000,
    at = start + 30 * minute;
  assert.deepEqual(goalReminders(w, at, 'UTC'), []);
  const enabled = updateHabit(w, h.id, { progressReminder: true });
  const formal = habitIndex(w, day, day);
  const live = withRunningTime(formal, w, day, day, [], at);
  assert.equal(habitDay(enabled, day, formal).recorded, 0);
  assert.equal(habitDay(enabled, day, live).recorded, 30);
  assert.equal(habitStatistics(enabled, day, day, formal, day).total, 0);
  const alarms = reminderItems(w, at, 'UTC');
  assert.deepEqual(
    alarms.map((r) => [r.basis, r.due]),
    [
      ['goal', at],
      ['limit', start + 40 * minute + 1],
    ],
  );
  const ledger = { enabled: true, receipts: {} };
  assert.equal(
    claimNotifications(alarms, { enabled: false, receipts: {} }, at).length,
    0,
  );
  const claimed = claimNotifications(alarms, ledger, at);
  assert.equal(claimed.length, 1);
  settleNotifications(claimed, ledger, at, 'delivered');
  assert.equal(
    claimNotifications(reminderItems(w, at + 20000, 'UTC'), ledger, at + 20000)
      .length,
    0,
  );
  assert.equal(
    claimNotifications(alarms, ledger, start + 40 * minute).length,
    0,
  );
  assert.equal(
    claimNotifications(alarms, ledger, start + 40 * minute + 1).length,
    1,
  );
  assert.equal(entry.endedAt, null);
  entry.endedAt = new Date(at + minute).toISOString();
  assert.equal(habitDay(enabled, day, habitIndex(w, day, day)).recorded, 31);
  assert.equal(goalReminders(w, at + minute, 'UTC').length, 1);
  updateHabit(w, h.id, { progressReminder: false });
  assert.equal(goalReminders(w, at + minute, 'UTC').length, 0);
});
void test('concurrent alarms are rescheduled when a timer ends, independent of disabled goals and conflicts', () => {
  const w = createWorkspace(),
    categoryId = w.categories[0].id;
  const h = goal(w, {
    match: { by: 'category', id: categoryId },
    bound: 'max',
  });
  goal(w, { match: { by: 'category', id: categoryId } });
  updateHabit(w, h.id, { progressReminder: true });
  const a = startHabit(w, h.id, 'alpha', 'UTC', day + 'T10:00:00Z');
  const b = startHabit(w, h.id, 'beta', 'UTC', day + 'T10:10:00Z');
  const now = Date.parse(b.startedAt);
  const ledger = { enabled: true, receipts: {} };
  const first = scheduledCandidates(
    reminderItems(w, now, 'UTC'),
    ledger,
    now,
    'UTC',
  );
  assert.equal(first.length, 1);
  assert.equal(first[0].due, now + 10 * 60000 + 1);
  b.endedAt = day + 'T10:11:00Z';
  const second = scheduledCandidates(
    reminderItems(w, now + 60000, 'UTC'),
    ledger,
    now + 60000,
    'UTC',
  );
  assert.equal(second[0].key, first[0].key);
  assert.equal(second[0].due, now + 19 * 60000 + 1);
  assert.equal(a.endedAt, null);
  assert.equal(
    goalReminders(w, now, 'UTC', [
      { collection: 'entries', entityId: a.id, local: a },
    ]).length,
    0,
  );
  a.endedAt = day + 'T10:12:00Z';
  assert.equal(goalReminders(w, now + 120000, 'UTC').length, 0);
});

void test('goal alarms span bridge pages and retain the first crossing at equal instants', async () => {
  const { setActionEngine } = await import('../../lib/action-engine.ts');
  const { exchange } = await import('../../scripts/test-core.mjs');
  const { goalReminders: reference } =
    await import('../../legacy/lib/goal-reminders.ts');
  const w = createWorkspace();
  const h = goal(w, { bound: 'range', upper: 60 });
  updateHabit(w, h.id, { progressReminder: true });
  const entry = record(w, { habitId: h.id });
  const start = Date.parse(entry.startedAt);
  // Both the simultaneous starts and their ends span several frames.
  w.entries = Array.from({ length: 5100 }, (_, i) => ({
    ...entry,
    id: 'synthetic-' + i,
  }));
  const now = start + 1800001;
  const expected = reference(w, now, 'UTC');
  const pages = [];
  const previous = setActionEngine((raw) => {
    const command = JSON.parse(raw);
    if (command.op === 'goalAlerts') {
      pages.push(command.points.length);
      assert.ok(raw.length < 1024 * 1024);
    }
    return exchange(raw);
  });
  try {
    const actual = goalReminders(w, now, 'UTC');
    assert.deepEqual(pages, [4096, 4096, 2008]);
    assert.deepEqual(actual, expected);
    assert.deepEqual(
      actual.map((x) => x.due - start),
      [Math.ceil(1800000 / 5100), Math.ceil(3600001 / 5100)],
    );
  } finally {
    setActionEngine(previous);
  }
});
