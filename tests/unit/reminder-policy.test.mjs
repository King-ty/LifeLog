import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, uid } from '../../lib/core.ts';
import { addPlan, recordPlan, setPlanOutcome } from '../../lib/plans.ts';
import {
  allowsNotification,
  reminderChannel,
} from '../../lib/reminder-policy.ts';
import { reviewReminders } from '../../lib/review-reminders.ts';
import {
  claimNotifications,
  ownsNotification,
  reminderItems,
  settleNotifications,
} from '../../lib/reminders.ts';
import {
  scheduleReminders,
  scheduledCandidates,
} from '../../lib/reminder-scheduler.ts';

const now = Date.parse('2026-09-21T01:00:00Z'),
  zone = 'Asia/Shanghai';
const row = (basis) => ({
  key: basis,
  title: '测试',
  basis,
  due: now,
  startsAt: now,
  planId: '',
  habitId: basis === 'goal' || basis === 'limit' ? 'goal' : '',
  taskId: basis === 'schedule' ? 'linked' : '',
});
const list = [
  'schedule',
  'planned',
  'custom',
  'deadline',
  'habit',
  'goal',
  'limit',
  'review',
].map(row);
const ledger = (channels) => ({ enabled: true, receipts: {}, channels });

void test('legacy defaults preserve reminders except new review alerts, with device-specific master and channel gates', () => {
  const old = ledger();
  assert.deepEqual(list.map(reminderChannel), [
    'schedule',
    'task',
    'task',
    'task',
    'habit',
    'goal',
    'goal',
    'review',
  ]);
  assert.deepEqual(
    list.filter((item) => allowsNotification(old, item)),
    list.slice(0, -1),
  );
  const a = ledger({ schedule: false, task: true, goal: false, habit: false });
  const b = ledger({ review: true, goal: true, task: false });
  const first = claimNotifications(list, a, now),
    second = claimNotifications(list, b, now);
  assert.deepEqual(
    first.map((i) => i.basis),
    ['planned', 'custom', 'deadline'],
  );
  assert.deepEqual(
    second.map((i) => i.basis),
    ['schedule', 'habit', 'goal', 'limit', 'review'],
  );
  assert.equal(
    allowsNotification(b, { ...list[1], sharedSchedule: true }),
    true,
  );
  a.channels.task = false;
  assert.equal(ownsNotification(first[0], a, now), false);
  settleNotifications(first, a, now, 'cancelled');
  assert.equal(claimNotifications(list, a, now).length, 0);
  a.channels.task = true;
  b.channels.task = true;
  settleNotifications(second, b, now, 'delivered');
  for (const device of [a, b]) {
    const due = claimNotifications(list, device, now);
    assert.equal(due.length, 3);
    settleNotifications(due, device, now, 'delivered');
    assert.equal(claimNotifications(list, device, now).length, 0);
    device.enabled = false;
    assert.deepEqual(scheduledCandidates(list, device, now - 1, zone), []);
  }
});

void test('disabling a channel drops future requests and retained banners without resetting another channel', async () => {
  const state = ledger({ review: true }),
    runs = [];
  const before = row('schedule');
  const items = [
    { ...before, key: 'future', due: now + 60000 },
    { ...row('goal'), due: now + 60000 },
    before,
  ];
  state.receipts.schedule = { scheduledFor: now };
  const update = () =>
    scheduleReminders({
      transact: async (fn) => fn(state),
      currentItems: () => items,
      active: () => true,
      zone,
      now: () => now,
      reconcile: async (queue, retain) => {
        const accepted = queue.map((q) => q.key);
        runs.push([accepted, retain.map((q) => q.key)]);
        return { supported: true, authorized: true, accepted };
      },
    });
  await update();
  state.channels.schedule = false;
  await update();
  assert.deepEqual(runs, [
    [['future', 'goal'], ['schedule']],
    [['goal'], []],
  ]);
  assert.equal(state.receipts.future.scheduledFor, undefined);
  state.channels.schedule = true;
  await update();
  assert.equal(state.receipts.future.scheduledFor, now + 60000);
});

void test('opt-in review notifies at the end, opens the correct day and retires on sync', () => {
  const w = createWorkspace(),
    device = uid();
  const start = '2026-09-21T00:00:00Z',
    end = '2026-09-21T01:00:00Z';
  const p = addPlan(
    w,
    { title: '回顾', schedule: { kind: 'timed', start, end, timeZone: zone } },
    device,
  );
  assert.deepEqual(reminderItems(w, now, zone), []);
  const [review] = reminderItems(w, now, zone, [], zone, true);
  assert.equal(review.due, now);
  assert.equal(review.reviewDate, '2026-09-21');
  assert.deepEqual(
    reviewReminders(w, now, zone, [
      { collection: 'entries', remote: { planId: p.id } },
    ]),
    [],
  );
  recordPlan(
    w,
    p.id,
    { startedAt: start, endedAt: end, timeZone: zone },
    device,
  );
  assert.deepEqual(reviewReminders(w, now, zone, []), []);
  const all = addPlan(
    w,
    {
      title: '整天',
      schedule: {
        kind: 'all-day',
        startDate: '2026-09-21',
        endDate: '2026-09-22',
      },
    },
    device,
  );
  const [next] = reviewReminders(w, now, zone, []);
  assert.equal(next.due, Date.parse('2026-09-21T16:00:00Z'));
  assert.equal(next.reviewDate, '2026-09-21');
  setPlanOutcome(w, all.id, 'skipped');
  assert.deepEqual(reviewReminders(w, now, zone, []), []);
});
