import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  clone,
  createWorkspace,
  csv,
  fromFiles,
  mergeWorkspaces,
  toFiles,
  uid,
  validateWorkspace,
  workspaceFingerprint,
} from '../../lib/core.ts';
import {
  addProject,
  updateProject,
  setProjectBudget,
  projectReport,
  projectReportCsv,
} from '../../lib/projects.ts';
import {
  addTask,
  updateTask,
  recordTask,
  completeTask,
} from '../../lib/tasks.ts';
import { addPlan, recordPlan } from '../../lib/plans.ts';
import { createSeries, editOccurrence } from '../../lib/recurrence.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';
import { parseBackup } from '../../lib/browser-store.ts';
import { localBackup } from '../../lib/local-backup.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
} from '../../lib/desktop-state.ts';
import { initialState } from '../../lib/local-state.ts';

const at = Date.parse('2025-09-21T20:00Z');
const input = (
  startedAt = '2025-09-15T09:00Z',
  endedAt = '2025-09-15T10:00Z',
  projectId,
) => ({ startedAt, endedAt, timeZone: 'UTC', projectId });
function fixture() {
  const w = createWorkspace(),
    device = uid();
  const a = addProject(w, { name: '论文', totalBudgetMinutes: 2400 }, device);
  const b = addProject(w, { name: '课程' }, device);
  return { w, a, b, device };
}
void test('project membership is optional, inherited on creation and stored independently of task moves', () => {
  const { w, a, b, device } = fixture();
  const task = addTask(w, { title: '初稿', projectId: a.id }, device);
  const plan = addPlan(
    w,
    {
      title: '写初稿',
      taskId: task.id,
      schedule: {
        kind: 'timed',
        start: '2025-09-15T09:00Z',
        end: '2025-09-15T11:00Z',
        timeZone: 'UTC',
      },
    },
    device,
  );
  assert.equal(plan.projectId, a.id);
  const entry = recordTask(w, task.id, input(), device);
  const planned = recordPlan(w, plan.id, input(), device);
  updateTask(w, task.id, { projectId: b.id });
  assert.equal(entry.projectId, a.id);
  assert.equal(planned.projectId, a.id);
  assert.equal(recordTask(w, task.id, input(), device).projectId, b.id);
  assert.equal(
    recordTask(w, task.id, input(undefined, undefined, null), device).projectId,
    null,
  );
  plan.projectId = null;
  assert.equal(recordPlan(w, plan.id, input(), device).projectId, null);
  const legacy = clone(w);
  delete legacy.entries[0].projectId;
  assert.equal(validateWorkspace(legacy).entries[0].projectId, undefined);
});
void test('projects round-trip through portable files, desktop state and recovery backups without losing conflicts', () => {
  const { w, a, device } = fixture();
  const budget = setProjectBudget(w, a.id, '2025-09-17', 480, device);
  addEntry(w, input(undefined, undefined, a.id), device);
  assert.ok(w.manifest.requiredFeatures.includes('projects-v1'));
  assert.equal(budget.weekStart, '2025-09-15');
  assert.equal(
    toFiles(w)[`project-budgets/${budget.id}.json`] !== undefined,
    true,
  );
  assert.deepEqual(fromFiles(toFiles(w)), w);
  const state = initialState();
  state.workspace = w;
  state.conflicts = [
    {
      id: 'projectBudgets:' + budget.id,
      collection: 'projectBudgets',
      entityId: budget.id,
      base: null,
      local: budget,
      remote: { ...budget, minutes: 240 },
    },
  ];
  const encoded = encodeDesktopState(state, null);
  const decoded = decodeDesktopState(
    { files: encoded.files, meta: encoded.meta, version: 'qa', path: '/qa' },
    initialState,
  );
  assert.deepEqual(decoded.workspace, w);
  assert.deepEqual(
    parseBackup(localBackup(w, state)).recovery.conflicts,
    state.conflicts,
  );
  assert.match(csv(w), /项目ID/);
  assert.match(csv(w), /论文/);
  const sorted = clone(w);
  sorted.projects.reverse();
  sorted.projectBudgets.reverse();
  assert.equal(workspaceFingerprint(w), workspaceFingerprint(sorted));
});
void test('legacy workspaces remain valid and new data requires an explicit capability and valid references', () => {
  const old = createWorkspace();
  delete old.projects;
  delete old.projectBudgets;
  assert.deepEqual(validateWorkspace(old).projects, []);
  const { w, a, device } = fixture();
  const unsupported = clone(w);
  unsupported.manifest.requiredFeatures =
    unsupported.manifest.requiredFeatures.filter((f) => f !== 'projects-v1');
  assert.throws(() => validateWorkspace(unsupported), /projects-v1/);
  assert.throws(
    () => addTask(w, { title: 'bad', projectId: 'missing-project' }, device),
    /项目/,
  );
  assert.throws(
    () => addEntry(w, input(undefined, undefined, 'missing-project'), device),
    /项目/,
  );
  assert.throws(
    () => setProjectBudget(w, a.id, '2025-09-15', -1, device),
    /预算/,
  );
  assert.throws(
    () => setProjectBudget(w, a.id, '2025-09-15', 1.5, device),
    /预算/,
  );
  assert.throws(
    () => updateProject(w, a.id, { totalBudgetMinutes: Infinity }),
    /预算/,
  );
});
void test('weekly budgets retain explicit zero, clear via tombstones and merge concurrent device edits safely', () => {
  const { w, a, device } = fixture();
  const id = setProjectBudget(w, a.id, '2025-09-15', 0, device).id;
  assert.equal(
    projectReport(w, '2025-09-15', '2025-09-21', 'UTC', at).rows.find(
      (r) => r.project?.id === a.id,
    ).weeklyBudgetMinutes,
    0,
  );
  const base = clone(w),
    left = clone(w),
    right = clone(w);
  setProjectBudget(left, a.id, '2025-09-18', 480, device);
  setProjectBudget(right, a.id, '2025-09-21', 240, uid());
  const merged = mergeWorkspaces(base, left, right);
  assert.equal(merged.conflicts[0].collection, 'projectBudgets');
  assert.equal(merged.conflicts[0].entityId, id);
  assert.equal(merged.conflicts[0].local.minutes, 480);
  assert.equal(merged.conflicts[0].remote.minutes, 240);
  const freshLeft = clone(base),
    freshRight = clone(base);
  setProjectBudget(freshLeft, a.id, '2025-09-22', 60, device);
  setProjectBudget(freshRight, a.id, '2025-09-22', 120, uid());
  assert.equal(
    mergeWorkspaces(base, freshLeft, freshRight).conflicts.length,
    1,
  );
  setProjectBudget(left, a.id, '2025-09-15', null, device);
  assert.ok(left.projectBudgets[0].deletedAt);
  assert.equal(mergeWorkspaces(base, left, right).conflicts.length, 1);
  const removal = clone(base);
  removal.projectBudgets = [];
  assert.throws(() => mergeWorkspaces(base, removal, right), /手工移除/);
});
void test('period review clips entries and plans, separates running time and never invents all-day durations', () => {
  const { w, a, b: _b, device } = fixture();
  setProjectBudget(w, a.id, '2025-09-15', 180, device);
  addEntry(w, input('2025-09-14T23:30Z', '2025-09-15T01:00Z', a.id), device);
  addEntry(w, input('2025-09-21T19:30Z', null, a.id), device);
  const task = addTask(
    w,
    {
      title: '过期未完成',
      projectId: a.id,
      deadlineDate: '2025-09-18',
      estimateMinutes: 90,
    },
    device,
  );
  const done = addTask(w, { title: '已完成', projectId: a.id }, device);
  completeTask(w, done.id, '2025-09-17T10:00Z');
  addPlan(
    w,
    {
      title: '跨周',
      projectId: a.id,
      schedule: {
        kind: 'timed',
        start: '2025-09-14T23:00Z',
        end: '2025-09-15T01:00Z',
        timeZone: 'UTC',
      },
    },
    device,
  );
  addPlan(
    w,
    {
      title: '全天',
      projectId: a.id,
      schedule: {
        kind: 'all-day',
        startDate: '2025-09-17',
        endDate: '2025-09-18',
      },
    },
    device,
  );
  const r = projectReport(w, '2025-09-15', '2025-09-21', 'UTC', at).rows.find(
    (r) => r.project?.id === a.id,
  );
  assert.equal(r.actualMs, 60 * 60000);
  assert.equal(r.totalActualMs, 90 * 60000);
  assert.equal(r.runningMs, 30 * 60000);
  assert.equal(r.plannedMs, 60 * 60000);
  assert.equal(r.allDayPlans, 1);
  assert.equal(r.overdueTasks, 1);
  assert.equal(r.completedInPeriod, 1);
  assert.equal(r.completedTasks, 1);
  assert.equal(r.weeklyBudgetMinutes, 180);
  assert.equal(r.totalBudgetMinutes, 2400);
  assert.equal(
    projectReport(w, '2025-09-01', '2025-09-30', 'UTC', at).rows.find(
      (r) => r.project?.id === a.id,
    ).weeklyBudgetMinutes,
    null,
  );
  updateProject(w, a.id, {
    archivedAt: new Date(at).toISOString(),
    completedAt: new Date(at).toISOString(),
  });
  assert.equal(w.entries.filter((e) => !e.endedAt).length, 1);
  assert.equal(w.tasks.find((t) => t.id === task.id).completedAt, null);
  assert.equal(
    projectReport(w, '2025-09-15', '2025-09-21', 'UTC', at).total.actualMs,
    60 * 60000,
  );
  assert.equal(
    projectReport(w, '2025-09-15', '2025-09-21', 'Asia/Shanghai', at).rows.find(
      (r) => r.project?.id === a.id,
    ).actualMs,
    90 * 60000,
  );
});
void test('DST, recurring plans, exclusions and budget conflicts use one consistent report', () => {
  const { w, a, device } = fixture();
  addEntry(
    w,
    {
      ...input('2025-03-09T05:00Z', '2025-03-10T04:00Z', a.id),
      timeZone: 'America/New_York',
    },
    device,
  );
  assert.equal(
    projectReport(w, '2025-03-09', '2025-03-09', 'America/New_York', at).total
      .actualMs,
    23 * 3600000,
  );
  const plan = addPlan(
    w,
    {
      title: '每日研究',
      projectId: a.id,
      schedule: {
        kind: 'timed',
        start: '2025-09-15T09:00Z',
        end: '2025-09-15T10:00Z',
        timeZone: 'UTC',
      },
    },
    device,
  );
  const series = createSeries(w, plan, {
    frequency: 'daily',
    until: '2025-09-21',
  });
  w.plans = w.plans.filter((p) => p.id !== plan.id);
  editOccurrence(w, `${series.id}-on-2025-09-16`, {
    outcome: { status: 'skipped', at: '2025-09-16T08:00Z' },
  });
  setProjectBudget(w, a.id, '2025-09-15', 480, device);
  const budget = w.projectBudgets[0];
  const conflicts = [
    { collection: 'projectBudgets', entityId: budget.id },
    { collection: 'entries', entityId: w.entries[0].id },
  ];
  const report = projectReport(
    w,
    '2025-09-15',
    '2025-09-21',
    'UTC',
    at,
    conflicts,
  );
  const row = report.rows.find((r) => r.project?.id === a.id);
  assert.equal(row.plannedMs, 6 * 3600000);
  assert.equal(row.weeklyBudgetMinutes, null);
  assert.equal(row.budgetConflict, true);
  assert.equal(report.excludedEntries, 1);
  assert.equal(
    projectReport(w, '2025-09-15', '2025-09-21', 'UTC', at, [
      { collection: 'planSeries', entityId: series.id },
    ]).total.plannedMs,
    0,
  );
});
void test('new-workspace joining preserves same-name project identities and project budget exports protect spreadsheet cells', () => {
  const { w, a, device } = fixture();
  a.name = '=HYPERLINK("example")';
  setProjectBudget(w, a.id, '2025-09-15', 480, device);
  const remote = createWorkspace();
  addProject(remote, { name: a.name }, uid());
  const joined = joinWorkspace(w, remote).workspace;
  assert.equal(joined.projects.length, 3);
  assert.equal(joined.projectBudgets[0].projectId, a.id);
  validateWorkspace(joined);
  const text = projectReportCsv(
    projectReport(w, '2025-09-15', '2025-09-21', 'UTC', at),
  );
  assert.ok(text.startsWith('\ufeff'));
  assert.ok(text.includes('"\'=HYPERLINK'));
  assert.match(text, /weekly_budget_minutes/);
});

void test('weekly default repeats, explicit zero overrides it and clearing restores the default', () => {
  const { w, a, device } = fixture();
  updateProject(w, a.id, { defaultWeeklyBudgetMinutes: 480 });
  const budgetFor = (date) =>
    projectReport(
      w,
      date,
      new Date(Date.parse(date) + 6 * 86400000).toISOString().slice(0, 10),
      'UTC',
      at,
    ).rows.find((r) => r.project?.id === a.id).weeklyBudgetMinutes;
  assert.equal(budgetFor('2025-09-15'), 480);
  assert.equal(budgetFor('2025-09-22'), 480);
  setProjectBudget(w, a.id, '2025-09-17', 0, device);
  assert.equal(budgetFor('2025-09-15'), 0);
  assert.equal(budgetFor('2025-09-22'), 480);
  setProjectBudget(w, a.id, '2025-09-17', null, device);
  assert.equal(budgetFor('2025-09-15'), 480);
});

void test('project commands retain oversized private text and combine budget and task pages', async () => {
  const { loadProjectReport } = await import('../../lib/projects.ts');
  const { setActionEngine } = await import('../../lib/action-engine.ts');
  const { exchange } = await import('../../scripts/test-core.mjs');
  const observed = [];
  const prev = setActionEngine((raw) => {
    assert.ok(!raw.includes('synthetic-private'));
    observed.push(JSON.parse(raw).op);
    return exchange(raw);
  });
  try {
    const w = createWorkspace(),
      device = uid();
    const notes = 'synthetic-private'.repeat(80000);
    const p = addProject(
      w,
      { name: '  P  ', notes, defaultWeeklyBudgetMinutes: 60 },
      device,
    );
    assert.equal(p.notes, notes);
    p.extensions.note = notes;
    const changed = updateProject(w, p.id, {
      name: '  Work  ',
      id: 'wrong',
      createdOnDeviceId: 'wrong',
    });
    assert.equal(changed.name, 'Work');
    assert.equal(changed.id, p.id);
    assert.equal(changed.createdOnDeviceId, device);
    assert.equal(changed.extensions.note, notes);
    setProjectBudget(w, p.id, '2025-09-15', 0, device);
    const task = addTask(
      w,
      { title: 'T', projectId: p.id, estimateMinutes: 1 },
      device,
    );
    w.tasks = Array.from({ length: 2049 }, () => ({ ...task, id: uid() }));
    const args = [
      w,
      '2025-09-15',
      '2025-09-21',
      'UTC',
      Date.parse('2025-09-18T09:00Z'),
    ];
    const report = projectReport(...args);
    assert.equal(observed.filter((op) => op === 'projectReview').length, 3);
    const row = report.rows.find((r) => r.project?.id === p.id);
    assert.equal(row.taskCount, 2049);
    assert.equal(row.taskEstimateMs, 2049 * 60000);
    assert.equal(row.weeklyBudgetMinutes, 0);
    assert.deepEqual(await loadProjectReport(...args), report);
  } finally {
    setActionEngine(prev);
  }
});
