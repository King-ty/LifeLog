import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  clone,
  localInput,
  uid,
  validateWorkspace,
  toFiles,
  fromFiles,
  mergeWorkspaces,
  workspaceFingerprint,
} from '../../lib/core.ts';
import { addPlan, recordPlan, planList, planStats } from '../../lib/plans.ts';
import {
  createSeries,
  occurrence,
  editOccurrence,
  getPlan,
  materializePlan,
  recurringInstant,
  expandedPlans,
} from '../../lib/recurrence.ts';
import { planReview, reviewCsv } from '../../lib/plan-review.ts';
import {
  reminderItems,
  pendingReminders,
  groupPendingReminders,
  claimNotifications,
  settleNotifications,
} from '../../lib/reminders.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';
const timed = (start = '2026-09-14T01:00:00Z', timeZone = 'Asia/Shanghai') => ({
  kind: 'timed',
  start,
  end: new Date(Date.parse(start) + 3600000).toISOString(),
  timeZone,
});
function fixture(frequency = 'daily', schedule = timed()) {
  const w = createWorkspace(),
    p = addPlan(
      w,
      {
        title: '读书',
        schedule,
        reminder: { minutesBefore: 10, timeZone: 'Asia/Shanghai' },
        categoryId: w.categories[0].id,
      },
      uid(),
    );
  const s = createSeries(w, p, { frequency, until: null });
  w.plans = [];
  return { w, s };
}
void test('recurrences keep creation-zone wall time, preserve identity across zones and handle DST gaps/folds', () => {
  const { w, s } = fixture();
  const p = occurrence(s, '2026-09-16');
  assert.equal(
    localInput(p.schedule.start, 'Asia/Shanghai'),
    '2026-09-16T09:00',
  );
  assert.equal(
    localInput(p.schedule.start, 'Europe/London'),
    '2026-09-16T02:00',
  );
  assert.equal(
    planList(w, { from: '2026-09-16', to: '2026-09-16' }, 'Europe/London')[0]
      .id,
    p.id,
  );
  assert.equal(recurringInstant('2026-03-08T02:30', 'America/New_York'), null);
  assert.equal(
    recurringInstant('2026-11-01T01:30', 'America/New_York'),
    '2026-11-01T05:30:00.000Z',
  );
  const ny = fixture(
    'daily',
    timed('2026-03-07T14:00:00Z', 'America/New_York'),
  ).s;
  assert.equal(
    occurrence(ny, '2026-03-08').schedule.start,
    '2026-03-08T13:00:00.000Z',
  );
  const gap = fixture(
    'daily',
    timed('2026-03-07T07:30:00Z', 'America/New_York'),
  ).s;
  assert.equal(occurrence(gap, '2026-03-08'), undefined);
});
void test('weekdays, weekly, month-end, until and all-day rules are bounded and predictable', () => {
  assert.equal(occurrence(fixture('weekdays').s, '2026-09-19'), undefined);
  assert.equal(occurrence(fixture('weekly').s, '2026-09-15'), undefined);
  const { w, s } = fixture('monthly', timed('2026-01-31T01:00:00Z'));
  assert.deepEqual(
    planList(w, { from: '2026-02-01', to: '2026-03-31' }, 'UTC').map(
      (p) => p.occurrence.date,
    ),
    ['2026-03-31'],
  );
  s.recurrence.until = '2026-03-30';
  assert.equal(occurrence(s, '2026-03-31'), undefined);
  const allday = fixture('weekly', {
    kind: 'all-day',
    startDate: '2026-09-14',
    endDate: '2026-09-16',
  }).s;
  assert.equal(occurrence(allday, '2026-09-21').schedule.endDate, '2026-09-23');
  assert.throws(() => expandedPlans(w, '2000-01-01', '2050-01-01'), /十年/);
});
void test('single edits and cancellations override only one occurrence and actual records survive series changes', () => {
  const { w, s } = fixture(),
    p = occurrence(s, '2026-09-15');
  const e = recordPlan(
    w,
    p.id,
    { startedAt: p.schedule.start, endedAt: p.schedule.end, timeZone: 'UTC' },
    uid(),
  );
  editOccurrence(w, p.id, { title: '单次例外' });
  assert.equal(getPlan(w, p.id).title, '单次例外');
  assert.equal(occurrence(s, '2026-09-16').title, '读书');
  editOccurrence(
    w,
    occurrence(s, '2026-09-16').id,
    { title: '全组新标题' },
    'all',
  );
  assert.equal(getPlan(w, p.id).title, '单次例外');
  assert.equal(planStats(w, p.id).actualMs, 3600000);
  const cancelled = occurrence(s, '2026-09-17');
  editOccurrence(w, cancelled.id, { deletedAt: new Date().toISOString() });
  assert.equal(
    planList(w, { from: '2026-09-17', to: '2026-09-17' }, 'UTC').length,
    0,
  );
  editOccurrence(w, cancelled.id, { deletedAt: null });
  assert.equal(
    planList(w, { from: '2026-09-17', to: '2026-09-17' }, 'UTC').length,
    1,
  );
  const before = clone(e);
  editOccurrence(w, p.id, { deletedAt: new Date().toISOString() }, 'all');
  assert.equal(planList(w, { from: '2026-09-14', to: '2026-09-20' }).length, 0);
  assert.deepEqual(w.entries[0], before);
  assert.throws(
    () => editOccurrence(w, p.id, { deletedAt: null }, 'this'),
    /整组/,
  );
  editOccurrence(w, p.id, { deletedAt: null }, 'all');
  assert.equal(planStats(w, p.id).actualMs, 3600000);
  validateWorkspace(w);
});
void test('this-and-future splits preserve past, future exceptions and actual entry IDs', () => {
  const { w, s } = fixture();
  const future = occurrence(s, '2026-09-20');
  const e = recordPlan(
    w,
    future.id,
    {
      startedAt: '2026-09-14T01:00:00Z',
      endedAt: '2026-09-14T02:00:00Z',
      timeZone: 'UTC',
    },
    uid(),
  );
  const selected = occurrence(s, '2026-09-17');
  editOccurrence(
    w,
    selected.id,
    { title: '以后每周', schedule: timed('2026-09-17T02:00:00Z') },
    'future',
    { frequency: 'weekly', until: null },
  );
  assert.equal(s.recurrence.until, '2026-09-16');
  assert.equal(
    planList(w, { from: '2026-09-15', to: '2026-09-15' }, 'UTC')[0].title,
    '读书',
  );
  assert.equal(
    planList(w, { from: '2026-09-17', to: '2026-09-17' }, 'UTC')[0].title,
    '以后每周',
  );
  assert.equal(
    planList(w, { from: '2026-09-18', to: '2026-09-18' }, 'UTC').length,
    0,
  );
  assert.equal(getPlan(w, future.id).id, e.planId);
  assert.notEqual(getPlan(w, future.id).occurrence.seriesId, s.id);
  assert.equal(
    planList(w, { from: '2026-09-20', to: '2026-09-20' }, 'UTC').length,
    1,
  );
  validateWorkspace(w);
});
void test('portable series roundtrip, new-device taxonomy joins, and atomic sync conflicts', () => {
  const { w, s } = fixture();
  materializePlan(w, occurrence(s, '2026-09-15').id);
  assert.deepEqual(fromFiles(toFiles(w)), w);
  assert.ok(toFiles(w)['plan-series/' + s.id + '.json']);
  const legacy = createWorkspace();
  delete legacy.planSeries;
  assert.equal(
    workspaceFingerprint(validateWorkspace(clone(legacy))),
    workspaceFingerprint(legacy),
  );
  const invalid = clone(w);
  invalid.manifest.requiredFeatures = invalid.manifest.requiredFeatures.filter(
    (f) => f !== 'recurring-plans-v1',
  );
  assert.throws(() => validateWorkspace(invalid), /能力声明/);
  const a = clone(w),
    b = clone(w);
  a.planSeries[0].recurrence.frequency = 'weekly';
  b.planSeries[0].recurrence.frequency = 'monthly';
  assert.equal(mergeWorkspaces(w, a, b).conflicts[0].collection, 'planSeries');
  const joined = joinWorkspace(w, createWorkspace());
  validateWorkspace(joined.workspace);
  assert.equal(
    joined.workspace.planSeries[0].categoryId,
    joined.workspace.categories[0].id,
  );
});
void test('review counts concrete occurrences, excludes future missing and cancelled events, and preserves all-day semantics', () => {
  const { w, s } = fixture();
  const p = occurrence(s, '2026-09-15');
  recordPlan(
    w,
    p.id,
    {
      startedAt: p.schedule.start,
      endedAt: new Date(
        Date.parse(p.schedule.start) + 90 * 60000,
      ).toISOString(),
      timeZone: 'UTC',
    },
    uid(),
  );
  const r = planReview(
    w,
    '2026-09-14',
    '2026-09-20',
    'Asia/Shanghai',
    Date.parse('2026-09-16T12:00Z'),
  );
  assert.equal(r.total.count, 7);
  assert.equal(r.total.over, 1);
  assert.equal(r.total.missing, 2);
  assert.equal(r.total.actualMs, 90 * 60000);
  assert.equal(
    r.rows.find((row) => row.plan.occurrence.date === '2026-09-20').status,
    '尚未开始',
  );
  assert.match(reviewCsv(r), /超出计划/);
  editOccurrence(w, p.id, { deletedAt: new Date().toISOString() });
  assert.equal(
    planReview(w, '2026-09-14', '2026-09-20', 'Asia/Shanghai').total.actualMs,
    0,
  );
  assert.equal(w.entries.length, 1);
});
void test('reminders are deduplicated, snoozable, dismissible, respect all-day timezone and cancelled series', () => {
  const { w, s: _s } = fixture();
  const now = Date.parse('2026-09-16T01:00:00Z');
  const items = reminderItems(w, now, 'Europe/London'),
    ledger = { enabled: true, receipts: {} };
  const first = claimNotifications(items, ledger, now);
  assert.equal(first.length, 3);
  assert.equal(claimNotifications(items, ledger, now).length, 0);
  settleNotifications(first, ledger, now, 'delivered');
  const item = first.at(-1);
  ledger.receipts[item.key].snoozedUntil = now + 600000;
  assert.equal(pendingReminders(items, ledger, now).length, 2);
  assert.equal(claimNotifications(items, ledger, now + 600000).length, 1);
  ledger.receipts[item.key].dismissed = true;
  assert.ok(
    !pendingReminders(items, ledger, now + 600000).some(
      (r) => r.key === item.key,
    ),
  );
  editOccurrence(
    w,
    item.planId,
    { deletedAt: new Date().toISOString() },
    'all',
  );
  assert.equal(reminderItems(w, now, 'UTC').length, 0);
  const day = addPlan(
    w,
    {
      title: '全天',
      schedule: {
        kind: 'all-day',
        startDate: '2026-09-16',
        endDate: '2026-09-17',
      },
      reminder: { minutesBefore: 0, timeZone: 'Asia/Shanghai' },
    },
    uid(),
  );
  assert.equal(
    reminderItems(w, now, 'Europe/London').find((i) => i.planId === day.id).due,
    now,
  );
});

void test('notification claims serialize across two tabs and snoozes survive reopening', async () => {
  const { indexedDB } = await import('fake-indexeddb');
  globalThis.indexedDB = indexedDB;
  const { reminderTransaction } = await import('../../lib/reminder-store.ts');
  const item = {
    key: 'one',
    planId: 'test-plan',
    title: '测试',
    due: 100,
    startsAt: 100,
  };
  await reminderTransaction('isolated-test', (l) => {
    l.enabled = true;
  });
  const results = await Promise.all(
    [1, 2].map(() =>
      reminderTransaction('isolated-test', (l) =>
        claimNotifications([item], l, 200),
      ),
    ),
  );
  assert.equal(
    results.reduce((s, r) => s + r.result.length, 0),
    1,
  );
  await reminderTransaction('isolated-test', (l) => {
    l.receipts.one.snoozedUntil = 1000;
  });
  assert.equal(
    (
      await reminderTransaction('isolated-test', (l) =>
        claimNotifications([item], l, 500),
      )
    ).result.length,
    0,
  );
  assert.equal(
    (
      await reminderTransaction('isolated-test', (l) =>
        claimNotifications([item], l, 1000),
      )
    ).result.length,
    1,
  );
});

void test('two devices materialize the same occurrence without conflicts and edited data has canonical file roundtrips', () => {
  const { w, s } = fixture(),
    a = clone(w),
    b = clone(w),
    id = occurrence(s, '2026-09-15').id;
  recordPlan(
    a,
    id,
    {
      startedAt: '2026-09-15T01:00:00Z',
      endedAt: '2026-09-15T01:10:00Z',
      timeZone: 'UTC',
    },
    uid(),
  );
  recordPlan(
    b,
    id,
    {
      startedAt: '2026-09-15T01:10:00Z',
      endedAt: '2026-09-15T01:20:00Z',
      timeZone: 'UTC',
    },
    uid(),
  );
  const merged = mergeWorkspaces(w, a, b);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(planStats(merged.workspace, id).actualMs, 20 * 60000);
  editOccurrence(merged.workspace, id, { title: '整组更新' }, 'all');
  const reopened = fromFiles(toFiles(merged.workspace));
  assert.equal(
    workspaceFingerprint(reopened),
    workspaceFingerprint(merged.workspace),
  );
  assert.deepEqual(toFiles(reopened), toFiles(merged.workspace));
  assert.equal(planStats(reopened, id).actualMs, 20 * 60000);
  const ordinary = addPlan(w, { title: '原始', schedule: timed() }, uid());
  editOccurrence(w, ordinary.id, { title: '修改后' });
  assert.deepEqual(fromFiles(toFiles(w)), w);
});

void test('cancelling the first weekday occurrence keeps a recoverable series when its anchor is a weekend', () => {
  const { w, s } = fixture('weekdays', timed('2026-09-12T01:00:00Z'));
  const first = occurrence(s, '2026-09-14');
  editOccurrence(w, first.id, { deletedAt: '2026-09-14T02:00:00Z' }, 'future');
  assert.ok(s.deletedAt);
  editOccurrence(w, first.id, { deletedAt: null }, 'all');
  assert.equal(
    planList(w, { from: '2026-09-14', to: '2026-09-14' }, 'UTC').length,
    1,
  );
});

void test('reminder expansion skips unreminded series but preserves reminder overrides and cancellations', () => {
  const { w, s } = fixture();
  s.reminder = null;
  const extra = clone(s);
  extra.id = uid();
  extra.reminder = { minutesBefore: 10, timeZone: 'Asia/Shanghai' };
  w.planSeries.push(extra);
  const single = materializePlan(w, `${s.id}-on-2026-09-16`);
  w.plans.find((p) => p.id === single.id).reminder = {
    minutesBefore: 5,
    timeZone: 'Asia/Shanghai',
  };
  const cancelled = materializePlan(w, `${extra.id}-on-2026-09-16`);
  w.plans.find((p) => p.id === cancelled.id).reminder = null;
  const now = Date.parse('2026-09-16T00:00Z');
  const items = reminderItems(w, now, 'Europe/London');
  assert.ok(items.some((i) => i.planId === single.id));
  assert.ok(!items.some((i) => i.planId === cancelled.id));
  assert.ok(items.some((i) => i.planId === `${extra.id}-on-2026-09-17`));
  assert.ok(!items.some((i) => i.planId === `${s.id}-on-2026-09-17`));
  s.deletedAt = '2026-09-16T00:00Z';
  assert.ok(
    !reminderItems(w, now, 'Europe/London').some((i) => i.planId === single.id),
  );
});
void test('groupPendingReminders collapses overdue occurrences of one series onto its latest occurrence', () => {
  const { w, s } = fixture('daily', timed('2026-09-14T01:00:00Z'));
  const single = addPlan(
    w,
    {
      title: '单次评审',
      schedule: timed('2026-09-16T03:00:00Z'),
      reminder: { minutesBefore: 10, timeZone: 'Asia/Shanghai' },
      categoryId: w.categories[0].id,
    },
    uid(),
  );
  const now = Date.parse('2026-09-17T01:00:00Z');
  const ledger = { enabled: true, receipts: {} };
  const pending = pendingReminders(
    reminderItems(w, now, 'Asia/Shanghai'),
    ledger,
    now,
  );
  const seriesItems = pending.filter((i) => i.seriesId === s.id);
  assert.equal(seriesItems.length, 4);
  const groups = groupPendingReminders(pending);
  const seriesGroup = groups.find((g) => g.item.seriesId === s.id);
  assert.equal(groups.length, 2);
  assert.equal(seriesGroup.items.length, 4);
  assert.equal(
    seriesGroup.item.due,
    Math.max(...seriesItems.map((i) => i.due)),
  );
  assert.ok(
    groups.some((g) => g.item.planId === single.id && g.items.length === 1),
  );
  for (const item of seriesGroup.items)
    ledger.receipts[item.key] = { dismissed: true };
  const remaining = pendingReminders(
    reminderItems(w, now, 'Asia/Shanghai'),
    ledger,
    now,
  );
  assert.deepEqual(
    remaining.map((i) => i.planId),
    [single.id],
  );
});

void test('a rejected exception edit leaves the parent series and the exception unchanged', async () => {
  const { w, s } = fixture();
  const plan = occurrence(s, '2026-09-16');
  editOccurrence(w, plan.id, { title: 'Stored exception' });
  const before = clone(w);
  const { setActionEngine } = await import('../../lib/action-engine.ts');
  const { exchange } = await import('../../scripts/test-core.mjs');
  let edits = 0;
  const previous = setActionEngine((raw) => {
    if (JSON.parse(raw).op === 'catalogEdit' && ++edits === 2) return null;
    return exchange(raw);
  });
  try {
    assert.throws(
      () => editOccurrence(w, plan.id, { title: 'Candidate change' }, 'all'),
      { code: 'storage.journal' },
    );
    assert.equal(edits, 2);
    assert.deepEqual(w, before);
  } finally {
    setActionEngine(previous);
  }
});
