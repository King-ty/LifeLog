import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  validateWorkspace,
  toFiles,
  fromFiles,
  workspaceFingerprint,
  clone,
  uid,
  updateEntry,
  mergeWorkspaces,
  report,
  localInput,
} from '../../lib/core.ts';
import {
  addPlan,
  updatePlan,
  recordPlan,
  planList,
  planOverlaps,
  planStats,
  calendarDates,
  calendarDay,
  calendarItems,
  layoutDay,
  occursOn,
} from '../../lib/plans.ts';
import { addTask } from '../../lib/tasks.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';
import {
  initialState,
  backup,
  parseBackup,
  applyConflict,
} from '../../lib/browser-store.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { resolveEntryInput } from '../../lib/entry-intervals.ts';
import { demoWorkspace } from '../../lib/demo.ts';
const timed = (
  start = '2027-03-10T09:00:00Z',
  end = '2027-03-10T10:00:00Z',
) => ({ kind: 'timed', start, end, timeZone: 'UTC' });

void test('future plans and all-day ranges roundtrip through legacy migration, backup and desktop files', () => {
  const legacy = createWorkspace();
  delete legacy.plans;
  const w = validateWorkspace(clone(legacy));
  assert.equal(workspaceFingerprint(w), workspaceFingerprint(legacy));
  assert.deepEqual(w.plans, []);
  assert.ok(!w.manifest.requiredFeatures.includes('plans-v1'));
  const p = addPlan(w, { title: '未来的预约', schedule: timed() }, uid());
  addPlan(
    w,
    {
      title: '假期',
      schedule: {
        kind: 'all-day',
        startDate: '2027-03-11',
        endDate: '2027-03-13',
      },
    },
    uid(),
  );
  assert.equal(w.entries.length, 0);
  assert.equal(report(w, '2027-03-10', '2027-03-13', 'UTC').totalMs, 0);
  assert.deepEqual(fromFiles(toFiles(w)), w);
  assert.ok(toFiles(w)['plans/' + p.id + '.json']);
  const state = { ...initialState(), workspace: w };
  assert.deepEqual(parseBackup(backup(state)).workspace, w);
  assert.deepEqual(
    decodeDesktopState(
      { ...encodeDesktopState(state, null), version: 'v1', path: '/synthetic' },
      initialState,
    ).workspace,
    w,
  );
  const invalid = clone(w);
  invalid.manifest.requiredFeatures = ['entries-v1', 'taxonomy-v1'];
  assert.throws(() => validateWorkspace(invalid), /能力声明/);
  assert.throws(
    () =>
      addPlan(
        w,
        {
          title: '逆序',
          schedule: timed('2027-03-10T10:00:00Z', '2027-03-10T09:00:00Z'),
        },
        uid(),
      ),
    /结束时间/,
  );
  assert.throws(
    () =>
      addPlan(
        w,
        {
          title: '日期',
          schedule: {
            kind: 'all-day',
            startDate: '2027-02-30',
            endDate: '2027-03-03',
          },
        },
        uid(),
      ),
    /日期范围/,
  );
});

void test('starting and recording a plan links effort, while rescheduling and cancellation preserve actual history', () => {
  const w = createWorkspace(),
    device = uid();
  const task = addTask(w, { title: '完成阅读' }, device);
  const p = addPlan(
    w,
    {
      title: '阅读时段',
      taskId: task.id,
      categoryId: w.categories[1].id,
      tags: ['研究'],
      schedule: timed(),
    },
    device,
  );
  const e = recordPlan(
    w,
    p.id,
    {
      startedAt: '2026-01-01T09:00:00Z',
      endedAt: '2026-01-01T09:45:00Z',
      timeZone: 'UTC',
    },
    device,
  );
  assert.equal(e.planId, p.id);
  assert.equal(e.taskId, task.id);
  assert.equal(e.description, p.title);
  const saved = clone(e);
  updatePlan(w, p.id, {
    schedule: timed('2027-03-11T09:00:00Z', '2027-03-11T11:00:00Z'),
    title: '新的计划',
    deletedAt: new Date().toISOString(),
  });
  assert.deepEqual(w.entries[0], saved);
  assert.equal(planStats(w, p.id).actualMs, 45 * 60000);
  assert.equal(planStats(w, p.id).plannedMs, 120 * 60000);
  assert.equal(planStats(w, p.id, Date.now(), [e.id]).actualMs, 0);
  assert.throws(
    () =>
      recordPlan(
        w,
        p.id,
        { startedAt: new Date().toISOString(), endedAt: null, timeZone: 'UTC' },
        device,
      ),
    /已取消/,
  );
  updatePlan(w, p.id, { deletedAt: null });
  const running = recordPlan(
    w,
    p.id,
    {
      startedAt: new Date(Date.now() - 60000).toISOString(),
      endedAt: null,
      timeZone: 'UTC',
    },
    device,
  );
  assert.equal(planStats(w, p.id).entries.length, 2);
  const parallel = recordPlan(
    w,
    p.id,
    { startedAt: new Date().toISOString(), endedAt: null, timeZone: 'UTC' },
    device,
  );
  assert.notEqual(parallel.id, running.id);
  assert.equal(planStats(w, p.id).entries.length, 3);
  updateEntry(w, parallel.id, { planId: null });
  updateEntry(w, running.id, { planId: null });
  assert.equal(planStats(w, p.id).entries.length, 1);
});

void test('calendar weeks start Monday, all-day dates do not drift and DST axes preserve repeated instants', () => {
  assert.deepEqual(calendarDates('2026-09-15', 'week'), [
    '2026-09-14',
    '2026-09-15',
    '2026-09-16',
    '2026-09-17',
    '2026-09-18',
    '2026-09-19',
    '2026-09-20',
  ]);
  assert.equal(calendarDates('2026-09-15', 'month').length, 42);
  assert.equal(calendarDates('2026-09-15', 'month')[0], '2026-08-31');
  const allDay = {
    kind: 'all-day',
    startDate: '2026-09-15',
    endDate: '2026-09-17',
  };
  for (const zone of ['Asia/Shanghai', 'America/Los_Angeles']) {
    assert.equal(occursOn(allDay, '2026-09-16', zone), true);
    assert.equal(occursOn(allDay, '2026-09-17', zone), false);
  }
  assert.equal(calendarDay('2026-03-08', 'America/New_York').minutes, 23 * 60);
  const fall = calendarDay('2026-11-01', 'America/New_York');
  assert.equal(fall.minutes, 25 * 60);
  const repeats = fall.slots.filter((at) =>
    localInput(at, 'America/New_York').endsWith('T01:30'),
  );
  assert.equal(repeats.length, 2);
  assert.equal(repeats[1] - repeats[0], 3600000);
  for (const at of repeats)
    assert.equal(
      Date.parse(resolveEntryInput('2026-11-01T01:30', 'America/New_York', at)),
      at,
    );
  assert.throws(
    () => resolveEntryInput('2026-11-01T01:30', 'America/New_York'),
    /夏令时重叠/,
  );
});

void test('calendar clips cross-midnight events, lays overlaps side by side and keeps actual optional', () => {
  const w = createWorkspace(),
    device = uid();
  const p = addPlan(
    w,
    {
      title: '跨午夜',
      schedule: timed('2026-01-01T23:30:00Z', '2026-01-02T01:00:00Z'),
    },
    device,
  );
  addPlan(
    w,
    {
      title: '并行',
      schedule: timed('2026-01-02T00:30:00Z', '2026-01-02T02:00:00Z'),
    },
    device,
  );
  recordPlan(
    w,
    p.id,
    {
      startedAt: '2026-01-01T23:40:00Z',
      endedAt: '2026-01-02T00:50:00Z',
      timeZone: 'UTC',
    },
    device,
  );
  const day = calendarDay('2026-01-02', 'UTC');
  const layout = layoutDay(
    calendarItems(w, Date.now(), false),
    day.start,
    day.end,
  );
  assert.equal(layout[0].top, 0);
  assert.equal(layout[0].height, 60);
  assert.equal(layout[0].lanes, 2);
  assert.notEqual(layout[0].lane, layout[1].lane);
  assert.equal(
    layoutDay(calendarItems(w, Date.now(), true), day.start, day.end).length,
    3,
  );
  assert.equal(
    planOverlaps(
      w,
      timed('2026-01-02T02:00:00Z', '2026-01-02T03:00:00Z'),
      'UTC',
    ).length,
    0,
  );
  assert.equal(
    planList(w, { from: '2026-01-02', to: '2026-01-02' }, 'UTC').length,
    2,
  );
  assert.equal(planList(w, { search: '跨午夜' }, 'UTC').length, 1);
  assert.equal(
    occursOn(
      timed('2026-01-01T22:00:00Z', '2026-01-02T00:00:00Z'),
      '2026-01-02',
      'UTC',
    ),
    false,
  );
});

void test('plan schedules merge atomically, conflicts survive backup and new workspace joins map taxonomy', () => {
  const base = createWorkspace(),
    device = uid();
  const p = addPlan(
    base,
    {
      title: '计划',
      categoryId: base.categories[0].id,
      tags: ['标签'],
      schedule: timed(),
    },
    device,
  );
  const local = clone(base),
    remote = clone(base);
  updatePlan(local, p.id, {
    schedule: timed('2027-03-11T09:00:00Z', '2027-03-11T10:00:00Z'),
  });
  updatePlan(remote, p.id, {
    schedule: timed('2027-03-10T11:00:00Z', '2027-03-10T12:00:00Z'),
  });
  const merged = mergeWorkspaces(base, local, remote);
  assert.equal(merged.conflicts[0].collection, 'plans');
  const state = {
    ...initialState(),
    workspace: merged.workspace,
    conflicts: merged.conflicts,
  };
  assert.equal(parseBackup(backup(state)).recovery.conflicts.length, 1);
  applyConflict(state, merged.conflicts[0].id, 'remote');
  assert.deepEqual(state.workspace.plans[0].schedule, remote.plans[0].schedule);
  const joined = joinWorkspace(base, createWorkspace());
  assert.equal(
    joined.workspace.plans[0].categoryId,
    joined.categoryIds[p.categoryId],
  );
  validateWorkspace(joined.workspace);
  updatePlan(local, p.id, { deletedAt: new Date().toISOString() });
  assert.equal(mergeWorkspaces(base, local, remote).conflicts.length, 1);
  remote.plans = [];
  assert.throws(() => mergeWorkspaces(base, local, remote), /手工移除/);
});

void test('demo includes timed, future and all-day plans with linked actual effort', () => {
  const w = demoWorkspace();
  validateWorkspace(w);
  assert.ok(w.plans.some((p) => p.schedule.kind === 'all-day'));
  assert.ok(
    w.plans.some(
      (p) =>
        p.schedule.kind === 'timed' &&
        Date.parse(p.schedule.start) > Date.now(),
    ),
  );
  assert.ok(w.plans.some((p) => planStats(w, p.id).actualMs > 0));
  assert.equal(createWorkspace().plans.length, 0);
});
void test('all-day plans coexist with timed and all-day plans while timed overlaps are still reported', () => {
  const w = createWorkspace();
  const meeting = addPlan(
    w,
    {
      title: '会议',
      schedule: timed('2027-03-02T02:00:00Z', '2027-03-02T03:00:00Z'),
    },
    uid(),
  );
  const leave = addPlan(
    w,
    {
      title: '休假',
      schedule: {
        kind: 'all-day',
        startDate: '2027-03-02',
        endDate: '2027-03-03',
      },
    },
    uid(),
  );
  assert.deepEqual(planOverlaps(w, leave.schedule, 'UTC', leave.id), []);
  assert.deepEqual(
    planOverlaps(
      w,
      { kind: 'all-day', startDate: '2027-03-02', endDate: '2027-03-03' },
      'UTC',
    ),
    [],
  );
  assert.deepEqual(
    planOverlaps(
      w,
      timed('2027-03-02T02:30:00Z', '2027-03-02T03:30:00Z'),
      'UTC',
    ).map((p) => p.id),
    [meeting.id],
  );
});
