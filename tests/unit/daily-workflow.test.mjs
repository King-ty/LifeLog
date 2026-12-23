import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  clone,
  uid,
  toFiles,
  fromFiles,
  validateWorkspace,
  mergeWorkspaces,
  addEntry,
  report,
} from '../../lib/core.ts';
import {
  addTask,
  completeTask,
  updateTask,
  setTaskRepeat,
  nextTaskDate,
  taskStats,
  recordTask,
} from '../../lib/tasks.ts';
import { addPlan, setPlanOutcome, recordPlan } from '../../lib/plans.ts';
import {
  createSeries,
  occurrence,
  getPlan,
  editOccurrence,
} from '../../lib/recurrence.ts';
import { planReview } from '../../lib/plan-review.ts';
import { reminderItems } from '../../lib/reminders.ts';
import { effortIndex } from '../../lib/effort.ts';
const at = '2026-09-16T02:00:00.000Z';
function recurring(
  frequency = 'daily',
  plannedDate = '2026-09-14',
  until = null,
) {
  const w = createWorkspace();
  const task = addTask(
    w,
    {
      title: '复盘',
      plannedDate,
      deadlineDate: plannedDate,
      estimateMinutes: 30,
      repeat: { frequency, until },
      timeZone: 'Asia/Shanghai',
    },
    uid(),
  );
  return { w, task };
}
void test('completion creates one next task, skips missed dates, keeps effort and active timers independent', () => {
  const { w, task } = recurring();
  const e = recordTask(
    w,
    task.id,
    {
      startedAt: '2026-09-16T01:00:00Z',
      endedAt: null,
      timeZone: 'Asia/Shanghai',
    },
    uid(),
  );
  const done = completeTask(w, task.id, at),
    next = w.tasks.find((t) => t.id === done.nextTaskId);
  assert.equal(next.plannedDate, '2026-09-17');
  assert.equal(next.deadlineDate, '2026-09-17');
  assert.equal(next.estimateMinutes, 30);
  assert.equal(next.completedAt, null);
  assert.equal(taskStats(w, next.id).entries.length, 0);
  assert.equal(w.entries[0].endedAt, null);
  assert.equal(w.entries[0].id, e.id);
  completeTask(w, task.id, at);
  updateTask(w, task.id, { completedAt: null });
  completeTask(w, task.id, '2026-09-25T02:00:00Z');
  assert.equal(w.tasks.length, 2);
  assert.throws(() => setTaskRepeat(w, task.id, null), /下一次/);
  validateWorkspace(w);
  assert.deepEqual(fromFiles(toFiles(w)), w);
});
void test('repeat weekdays, monthly missing dates, weekly anchors, until and creation timezone', () => {
  assert.equal(
    nextTaskDate(recurring('weekdays', '2026-09-18').task, '2026-09-18T12:00Z'),
    '2026-09-21',
  );
  assert.equal(
    nextTaskDate(recurring('monthly', '2026-01-31').task, '2026-01-31T12:00Z'),
    '2026-03-31',
  );
  assert.equal(nextTaskDate(recurring('weekly').task, at), '2026-09-21');
  assert.equal(
    nextTaskDate(recurring('daily', '2026-09-14', '2026-09-16').task, at),
    null,
  );
  // UTC has not advanced to the 17th, but the task's creation timezone has.
  assert.equal(
    nextTaskDate(recurring().task, '2026-09-16T17:00:00Z'),
    '2026-09-18',
  );
  const { w, task } = recurring();
  assert.throws(
    () => updateTask(w, task.id, { plannedDate: null }),
    /计划日期/,
  );
  const broken = clone(w);
  delete broken.tasks[0].recurrence.timeZone;
  assert.throws(() => validateWorkspace(broken), /时区/);
  setTaskRepeat(w, task.id, null);
  completeTask(w, task.id, at);
  assert.equal(w.tasks.length, 1);
});
void test('two devices completing a repeat never produce duplicate next task IDs and retain differing decisions as conflicts', () => {
  const { w, task } = recurring();
  const a = clone(w),
    b = clone(w);
  completeTask(a, task.id, at);
  completeTask(b, task.id, at);
  const merged = mergeWorkspaces(w, a, b);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.workspace.tasks.length, 2);
  const c = clone(w);
  completeTask(c, task.id, '2026-09-20T02:00Z');
  const conflicted = mergeWorkspaces(w, a, c);
  assert.equal(conflicted.workspace.tasks.length, 2);
  assert.ok(conflicted.conflicts.length > 0);
  validateWorkspace(conflicted.workspace);
});
function dailyPlan() {
  const w = createWorkspace();
  const p = addPlan(
    w,
    {
      title: '阅读',
      schedule: {
        kind: 'timed',
        start: '2026-09-14T01:00:00Z',
        end: '2026-09-14T02:00:00Z',
        timeZone: 'Asia/Shanghai',
      },
      reminder: { minutesBefore: 10, timeZone: 'Asia/Shanghai' },
    },
    uid(),
  );
  const series = createSeries(w, p, { frequency: 'daily', until: null });
  w.plans = [];
  return { w, series, p: occurrence(series, '2026-09-16') };
}
void test('complete/skip applies to a single virtual occurrence, suppresses its reminder and preserves actual records', () => {
  const { w, series, p } = dailyPlan();
  recordPlan(
    w,
    p.id,
    {
      startedAt: '2026-09-16T01:00:00Z',
      endedAt: null,
      timeZone: 'Asia/Shanghai',
    },
    uid(),
  );
  const savedEntries = clone(w.entries);
  setPlanOutcome(w, p.id, 'completed', at);
  assert.equal(getPlan(w, p.id).outcome.status, 'completed');
  assert.equal(occurrence(series, '2026-09-17').outcome, undefined);
  assert.ok(
    !reminderItems(w, Date.parse(at), 'Asia/Shanghai').some(
      (r) => r.planId === p.id,
    ),
  );
  assert.deepEqual(w.entries, savedEntries);
  assert.throws(
    () =>
      recordPlan(
        w,
        p.id,
        { startedAt: at, endedAt: null, timeZone: 'UTC' },
        uid(),
      ),
    /重新打开/,
  );
  assert.throws(
    () =>
      editOccurrence(w, p.id, { outcome: { status: 'skipped', at } }, 'all'),
    /只适用/,
  );
  setPlanOutcome(w, p.id, 'skipped', at);
  const review = planReview(
    w,
    '2026-09-16',
    '2026-09-16',
    'Asia/Shanghai',
    Date.parse(at),
  );
  assert.equal(review.rows[0].status, '已跳过');
  assert.equal(review.total.missing, 0);
  assert.ok(review.total.runningMs > 0);
  setPlanOutcome(w, p.id, null);
  assert.ok(
    reminderItems(w, Date.parse(at), 'Asia/Shanghai').some(
      (r) => r.planId === p.id,
    ),
  );
  validateWorkspace(w);
  assert.deepEqual(fromFiles(toFiles(w)), w);
});
void test('outcome conflicts stay reviewable and capability declarations guard old clients', () => {
  const { w, p } = dailyPlan(),
    a = clone(w),
    b = clone(w);
  setPlanOutcome(a, p.id, 'completed', at);
  setPlanOutcome(b, p.id, 'skipped', at);
  const merged = mergeWorkspaces(w, a, b);
  assert.equal(merged.conflicts.length, 1);
  assert.equal(merged.conflicts[0].local.outcome.status, 'completed');
  assert.equal(merged.conflicts[0].remote.outcome.status, 'skipped');
  a.manifest.requiredFeatures = a.manifest.requiredFeatures.filter(
    (f) => f !== 'plan-outcomes-v1',
  );
  assert.throws(() => validateWorkspace(a), /缺少/);
  const { w: tasks } = recurring();
  tasks.manifest.requiredFeatures = tasks.manifest.requiredFeatures.filter(
    (f) => f !== 'recurring-tasks-v1',
  );
  assert.throws(() => validateWorkspace(tasks), /缺少/);
});
void test('completing an over-budget plan does not hide its real overrun', () => {
  const { w, p } = dailyPlan();
  recordPlan(
    w,
    p.id,
    { startedAt: '2026-09-16T00:00:00Z', endedAt: at, timeZone: 'UTC' },
    uid(),
  );
  setPlanOutcome(w, p.id, 'completed', at);
  const r = planReview(w, '2026-09-16', '2026-09-16', 'UTC', Date.parse(at));
  assert.equal(r.total.over, 1);
  assert.equal(r.rows[0].status, '已完成');
  assert.equal(r.rows[0].deltaMs, 3600000);
});
void test('indexed effort agrees with filtered scans including excluded, deleted, running and unlinked entries', () => {
  const { w, task } = recurring();
  for (let i = 0; i < 15; i++) {
    const e = addEntry(
      w,
      {
        startedAt: '2026-09-16T00:00:00Z',
        endedAt: i % 4 ? at : null,
        timeZone: 'UTC',
        taskId: i % 3 ? task.id : null,
      },
      uid(),
    );
    if (i % 5 === 0) e.deletedAt = at;
  }
  const excluded = [w.entries[2].id, w.entries[4].id];
  assert.deepEqual(
    taskStats(
      w,
      task.id,
      Date.parse(at),
      excluded,
      effortIndex(w.entries, 'taskId', excluded),
    ),
    taskStats(w, task.id, Date.parse(at), excluded),
  );
});
void test('optimized reports retain daily clipping across DST and overlapping records', () => {
  const w = createWorkspace();
  for (let i = 0; i < 2; i++)
    addEntry(
      w,
      {
        startedAt: '2026-03-08T04:30:00Z',
        endedAt: '2026-03-09T05:00:00Z',
        timeZone: 'America/New_York',
        categoryId: w.categories[i].id,
      },
      uid(),
    );
  const r = report(w, '2026-03-07', '2026-03-09', 'America/New_York');
  assert.deepEqual(
    r.daily.map((d) => d.totalMs),
    [3600000, 46 * 3600000, 2 * 3600000],
  );
  assert.equal(r.totalMs, 49 * 3600000);
  assert.equal(r.coveredMs, 24.5 * 3600000);
  assert.equal(
    r.daily.reduce((n, d) => n + d.totalMs, 0),
    r.totalMs,
  );
});
