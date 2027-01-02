import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  uid,
  clone,
  toFiles,
  fromFiles,
  validateWorkspace,
  mergeWorkspaces,
  localInput,
} from '../../lib/core.ts';
import {
  addTask,
  updateTask,
  completeTask,
  taskList,
} from '../../lib/tasks.ts';
import {
  taskTimeInput,
  taskDate,
  taskInstant,
  taskOverdue,
} from '../../lib/task-time.ts';
import {
  addPlan,
  arrangeTask,
  updatePlan,
  calendarItems,
  layoutDay,
} from '../../lib/plans.ts';
import { expandedPlans } from '../../lib/recurrence.ts';
import { reminderItems } from '../../lib/reminders.ts';
import { initialState, backup, parseBackup } from '../../lib/browser-store.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { scheduleReminders } from '../../lib/reminder-scheduler.ts';

const zone = 'Asia/Shanghai';
const instant = (at = '2026-09-21T07:00:00.000Z', timeZone = zone) => ({
  at,
  timeZone,
});
const input = {
  title: '打电话',
  plannedDate: '2026-09-21',
  plannedAt: instant(),
  reminder: { basis: 'planned', minutesBefore: 0 },
};
const block = {
  title: '打电话',
  schedule: {
    kind: 'timed',
    start: input.plannedAt.at,
    end: '2026-09-21T08:00:00.000Z',
    timeZone: zone,
  },
};
const at = Date.parse('2026-09-21T06:00:00Z');
function fixture(extra = {}) {
  const w = createWorkspace();
  const task = addTask(w, { ...input, ...extra }, uid());
  return { w, task };
}

void test('optional task times preserve old date-only data and round trip file/backup/native formats', () => {
  const old = createWorkspace();
  const day = addTask(
    old,
    { title: '旧待办', plannedDate: '2026-09-21' },
    uid(),
  );
  assert.equal(Object.hasOwn(day, 'plannedAt'), false);
  assert.equal(old.manifest.requiredFeatures.includes('task-times-v1'), false);
  const { w } = fixture({
    deadlineDate: '2026-09-22',
    deadlineAt: instant('2026-09-22T10:00:00.000Z'),
  });
  assert.deepEqual(fromFiles(toFiles(w)), w);
  const s = { ...initialState(), workspace: w };
  assert.deepEqual(parseBackup(backup(s)).workspace, w);
  const native = encodeDesktopState(s, null);
  assert.deepEqual(
    decodeDesktopState(
      { ...native, version: 'v1', path: '/synthetic' },
      initialState,
    ).workspace,
    w,
  );
  const invalid = clone(w);
  invalid.manifest.requiredFeatures = invalid.manifest.requiredFeatures.filter(
    (f) => f !== 'task-times-v1',
  );
  assert.throws(() => validateWorkspace(invalid), /task-times-v1/);
});

void test('travel changes the displayed day, not the instant or the creation zone', () => {
  const { w, task } = fixture({
    plannedAt: instant('2026-09-20T16:30:00.000Z'),
  });
  assert.equal(taskDate(w, task, 'planned', 'Europe/London'), '2026-09-20');
  assert.ok(
    taskList(w, 'today', '2026-09-20', { zone: 'Europe/London' }).some(
      (t) => t.id === task.id,
    ),
  );
  assert.equal(
    taskTimeInput('2026-09-20', '17:30', 'Europe/London', task.plannedAt),
    task.plannedAt,
  );
  const day = addTask(
    w,
    { title: '日期语义', plannedDate: '2026-09-21' },
    uid(),
  );
  assert.equal(taskDate(w, day, 'planned', 'Europe/London'), '2026-09-21');
});

void test('deadline uses its actual instant; passing planned time alone does not make a task overdue', () => {
  const { task } = fixture();
  assert.equal(taskOverdue(task, at + 7200000, zone), false);
  task.deadlineDate = '2026-09-21';
  task.deadlineAt = instant();
  assert.equal(taskOverdue(task, at, zone), false);
  assert.equal(taskOverdue(task, at + 7200000, zone), true);
  task.completedAt = new Date(at).toISOString();
  assert.equal(taskOverdue(task, at + 7200000, zone), false);
});

void test('task reminder reschedules, cancels on completion/deletion, and honors unresolved conflicts', async () => {
  const { w, task } = fixture();
  const ledger = { enabled: true, receipts: {} };
  let submitted, retained;
  const sync = () =>
    scheduleReminders({
      transact: async (fn) => fn(ledger),
      currentItems: () => reminderItems(w, at, zone),
      active: () => true,
      now: () => at,
      zone,
      reconcile: async (items, retain) => {
        submitted = items;
        retained = retain;
        return {
          supported: true,
          authorized: true,
          accepted: items.map((i) => i.key),
        };
      },
    });
  await sync();
  const before = submitted[0].key;
  updateTask(w, task.id, { plannedAt: instant('2026-09-21T08:00:00.000Z') });
  await sync();
  assert.notEqual(submitted[0].key, before);
  assert.equal(ledger.receipts[before].scheduledFor, undefined);
  assert.equal(
    reminderItems(w, at, zone, [{ collection: 'tasks', entityId: task.id }])
      .length,
    0,
  );
  completeTask(w, task.id);
  await sync();
  assert.deepEqual(submitted, []);
  assert.deepEqual(retained, []);
  updateTask(w, task.id, {
    completedAt: null,
    deletedAt: new Date(at).toISOString(),
  });
  await sync();
  assert.deepEqual(submitted, []);
  assert.equal(w.entries.length, 0);
});

void test('date-only custom reminder is allowed; nonexistent or unanchored times are rejected', () => {
  const { w, task } = fixture({
    plannedAt: null,
    reminder: { basis: 'custom', ...instant() },
  });
  assert.equal(reminderItems(w, at, zone)[0].taskId, task.id);
  assert.throws(
    () =>
      updateTask(w, task.id, {
        reminder: { basis: 'planned', minutesBefore: 0 },
      }),
    /具体时刻/,
  );
  assert.throws(
    () => taskTimeInput('2026-03-08', '02:30', 'America/New_York'),
    /不存在|夏令时/,
  );
  assert.throws(
    () =>
      addTask(w, { ...input, plannedAt: { at: input.plannedAt.at } }, uid()),
    /时区/,
  );
});

void test('point layout has zero actual duration and keeps coincident points independently clickable', () => {
  const { w, task } = fixture();
  addTask(w, { ...input, title: '第二件事' }, uid());
  const point = calendarItems(w, at, false).find((i) => i.id === task.id);
  assert.equal(point.start, point.end);
  const midnight = Date.parse('2026-09-20T16:00:00Z');
  const laid = layoutDay(
    calendarItems(w, at, false),
    midnight,
    midnight + 86400000,
  );
  assert.equal(laid.length, 2);
  assert.equal(laid[0].lanes, 2);
  assert.notEqual(laid[0].lane, laid[1].lane);
  assert.equal(w.entries.length, 0);
});

void test('arranging a point transfers its reminder to a single block and keeps the task and actual records', () => {
  const { w, task } = fixture();
  const id = task.id;
  const reminderKey = reminderItems(w, at, zone)[0].key;
  const p = arrangeTask(w, id, block, uid());
  assert.equal(reminderItems(w, at, zone)[0].key, reminderKey);
  const current = w.tasks[0];
  assert.equal(current.id, id);
  assert.equal(current.plannedAt, null);
  assert.equal(current.reminder, null);
  assert.equal(p.taskId, id);
  assert.equal(p.reminder.minutesBefore, 0);
  assert.equal(
    calendarItems(w, at, false).filter((i) => i.kind === 'task').length,
    0,
  );
  assert.equal(reminderItems(w, at, zone).length, 1);
  updatePlan(w, p.id, {
    schedule: {
      ...p.schedule,
      start: '2026-09-21T09:00:00.000Z',
      end: '2026-09-21T10:00:00.000Z',
    },
  });
  assert.equal(taskInstant(w, current).at, '2026-09-21T09:00:00.000Z');
  assert.throws(() => arrangeTask(w, id, block, uid()), /已安排时段/);
  completeTask(w, id);
  assert.equal(reminderItems(w, at, zone).length, 0);
  assert.equal(w.entries.length, 0);
  assert.deepEqual(fromFiles(toFiles(w)), w);
});

void test('repeated tasks retain point time and reminder through DST and after arranging a block', () => {
  const { w, task } = fixture({
    repeat: { frequency: 'daily', until: null },
    timeZone: zone,
  });
  arrangeTask(w, task.id, block, uid());
  completeTask(w, task.id, '2026-09-21T08:30:00Z');
  const next = w.tasks[1];
  assert.equal(next.plannedAt.at, '2026-09-22T07:00:00.000Z');
  assert.equal(next.scheduledPlanId, null);
  assert.deepEqual(next.reminder, { basis: 'planned', minutesBefore: 0 });
  const n = fixture({
    plannedDate: '2026-03-07',
    plannedAt: instant('2026-03-07T07:30:00Z', 'America/New_York'),
    repeat: { frequency: 'daily', until: null },
    timeZone: 'America/New_York',
  });
  completeTask(n.w, n.task.id, '2026-03-07T12:00:00Z');
  assert.equal(n.w.tasks[1].plannedDate, '2026-03-09');
  assert.equal(
    localInput(n.w.tasks[1].plannedAt.at, 'America/New_York'),
    '2026-03-09T02:30',
  );
});

void test('concurrent timing edits preserve conflict candidates instead of mixing date/reminder anchors', () => {
  const { w, task } = fixture();
  const l = clone(w),
    r = clone(w);
  updateTask(l, task.id, { plannedDate: '2026-09-22' });
  updateTask(r, task.id, { reminder: { basis: 'planned', minutesBefore: 30 } });
  const merged = mergeWorkspaces(w, l, r);
  assert.equal(merged.conflicts.length, 1);
  assert.equal(merged.conflicts[0].collection, 'tasks');
  assert.equal(merged.conflicts[0].local.plannedDate, '2026-09-22');
  assert.equal(merged.conflicts[0].remote.reminder.minutesBefore, 30);
});

void test('two offline conversions share one stable block identity; a competing point remains the visible candidate', () => {
  const { w, task } = fixture();
  const l = clone(w),
    r = clone(w);
  const a = arrangeTask(l, task.id, block, uid());
  const b = arrangeTask(r, task.id, { ...block, title: '另一端安排' }, uid());
  assert.equal(a.id, b.id);
  const both = mergeWorkspaces(w, l, r);
  assert.equal(both.workspace.plans.length, 1);
  assert.ok(both.conflicts.some((c) => c.collection === 'plans'));
  const point = clone(w);
  updateTask(point, task.id, { plannedDate: '2026-09-22' });
  const competing = mergeWorkspaces(w, point, r);
  assert.ok(competing.conflicts.some((c) => c.collection === 'tasks'));
  assert.equal(
    expandedPlans(competing.workspace, '2026-09-21', '2026-09-23', zone).filter(
      (p) => !p.deletedAt,
    ).length,
    0,
  );
});

void test('same task and same reminder instant does not enqueue a duplicate task/block notification', () => {
  const { w, task } = fixture({ reminder: { basis: 'custom', ...instant() } });
  addPlan(
    w,
    {
      ...block,
      taskId: task.id,
      reminder: { minutesBefore: 0, timeZone: zone },
    },
    uid(),
  );
  assert.equal(reminderItems(w, at, zone).length, 1);
});

void test('cancelled blocks allow a fresh point and abandoned candidates cannot reappear in the calendar', () => {
  const { w, task } = fixture();
  const p = arrangeTask(w, task.id, block, uid());
  updatePlan(w, p.id, { deletedAt: new Date(at).toISOString() });
  const next = updateTask(w, task.id, { plannedAt: instant() });
  assert.equal(next.scheduledPlanId, null);
  assert.equal(expandedPlans(w, '2026-09-21', '2026-09-22', zone).length, 0);
  assert.equal(
    calendarItems(w, at, false).filter((i) => i.kind === 'plan').length,
    0,
  );
  arrangeTask(w, task.id, block, uid());
  assert.equal(w.plans.length, 1);
  validateWorkspace(w);
});

void test('repeating timed tasks advance beyond a moved block and skip nonexistent custom reminder/deadline times', () => {
  const { w, task } = fixture({
    repeat: { frequency: 'daily', until: null },
    timeZone: zone,
  });
  arrangeTask(
    w,
    task.id,
    {
      ...block,
      schedule: {
        ...block.schedule,
        start: '2026-09-25T07:00:00Z',
        end: '2026-09-25T08:00:00Z',
      },
    },
    uid(),
  );
  completeTask(w, task.id, '2026-09-21T08:30:00Z');
  assert.equal(w.tasks[1].plannedDate, '2026-09-26');
  for (const field of ['custom', 'deadline']) {
    const times = instant('2026-03-07T07:30:00Z', 'America/New_York');
    const n = fixture({
      plannedDate: '2026-03-07',
      plannedAt: null,
      repeat: { frequency: 'daily', until: null },
      timeZone: 'America/New_York',
      ...(field === 'custom'
        ? { reminder: { basis: 'custom', ...times } }
        : {
            deadlineDate: '2026-03-07',
            deadlineAt: times,
            reminder: { basis: 'deadline', minutesBefore: 0 },
          }),
    });
    completeTask(n.w, n.task.id, '2026-03-07T12:00:00Z');
    assert.equal(n.w.tasks[1].plannedDate, '2026-03-09');
    validateWorkspace(n.w);
  }
});

void test('failed task commands leave tags and the entire recurring pair unchanged', async () => {
  const { setActionEngine } = await import('../../lib/action-engine.ts');
  const { exchange } = await import('../../scripts/test-core.mjs');
  const { w, task } = fixture({
    repeat: { frequency: 'daily', until: null },
    timeZone: zone,
  });
  const before = clone(w);
  const calls = [];
  const previous = setActionEngine((raw) => {
    const { op } = JSON.parse(raw);
    calls.push(op);
    return op === 'taskCompletion' ? exchange(raw) : null;
  });
  try {
    assert.throws(() => completeTask(w, task.id, '2026-09-21T08:00:00Z'), {
      code: 'storage.journal',
    });
    assert.throws(
      () => addTask(w, { title: 'Synthetic', tags: ['uncommitted'] }, uid()),
      { code: 'storage.journal' },
    );
    assert.deepEqual(calls, ['taskCompletion', 'catalogEdit', 'catalogCreate']);
    assert.deepEqual(w, before);
  } finally {
    setActionEngine(previous);
  }
});

void test('a rejected task link cannot leave a slot, tag or required feature behind', async () => {
  const { setActionEngine } = await import('../../lib/action-engine.ts');
  const { exchange } = await import('../../scripts/test-core.mjs');
  const { w, task } = fixture();
  const before = clone(w),
    calls = [];
  const previous = setActionEngine((raw) => {
    const { op } = JSON.parse(raw);
    calls.push(op);
    return op === 'catalogEdit' ? null : exchange(raw);
  });
  try {
    assert.throws(
      () => arrangeTask(w, task.id, { ...block, tags: ['candidate'] }, uid()),
      { code: 'storage.journal' },
    );
    assert.deepEqual(calls, ['planSlot', 'catalogCreate', 'catalogEdit']);
    assert.deepEqual(w, before);
  } finally {
    setActionEngine(previous);
  }
});
