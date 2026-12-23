import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scheduleReminders,
  scheduledCandidates,
  serialReminderRunner,
} from '../../lib/reminder-scheduler.ts';
import { claimNotifications, reminderItems } from '../../lib/reminders.ts';
import { createWorkspace, uid } from '../../lib/core.ts';
import { addPlan } from '../../lib/plans.ts';

const at = Date.parse('2026-09-16T08:00:00Z');
const make = (key, due = at + 60000) => ({
  key,
  planId: key,
  title: key,
  due,
  startsAt: due,
});
function fixture(items = [make('one')]) {
  const state = {
    ledger: { enabled: true, receipts: {} },
    items,
    now: at,
    requests: [],
    retained: [],
    enabled: undefined,
  };
  const options = {
    transact: async (fn) => fn(state.ledger),
    currentItems: () => state.items,
    active: () => true,
    now: () => state.now,
    zone: 'Asia/Shanghai',
    reconcile: async (requests, retain, enabled) => {
      state.requests = structuredClone(requests);
      state.retained = structuredClone(retain);
      state.enabled = enabled;
      return {
        supported: true,
        authorized: true,
        accepted: requests.map((r) => r.key),
      };
    },
  };
  return { state, options };
}
void test('OS handoff survives quit/reload/wake without a second runtime notification', async () => {
  const { state, options } = fixture();
  await scheduleReminders(options);
  state.ledger = JSON.parse(JSON.stringify(state.ledger));
  state.now += 120000;
  await scheduleReminders(options);
  assert.deepEqual(
    claimNotifications(state.items, state.ledger, state.now),
    [],
  );
  assert.equal(
    state.retained[0].key,
    'one',
    'wake must not cancel a valid overdue OS handoff',
  );
  assert.equal(
    state.ledger.receipts.one.notifiedFor,
    undefined,
    'acceptance is not proof of display',
  );
});
void test('title edit updates same identity, snooze replaces time, dismiss/cancel/disable removes OS queue', async () => {
  for (const action of ['dismiss', 'cancel', 'disable']) {
    const { state, options } = fixture();
    await scheduleReminders(options);
    state.items[0].title = '修改后的标题';
    await scheduleReminders(options);
    assert.equal(state.requests[0].title, '修改后的标题');
    state.ledger.receipts.one.snoozedUntil = at + 600000;
    await scheduleReminders(options);
    assert.equal(state.requests[0].due, at + 600000);
    if (action === 'dismiss') state.ledger.receipts.one.dismissed = true;
    if (action === 'cancel') state.items = [];
    if (action === 'disable') state.ledger.enabled = false;
    await scheduleReminders(options);
    assert.deepEqual(state.requests, []);
    assert.equal(state.enabled, action !== 'disable');
    assert.equal(state.ledger.receipts.one.scheduledFor, undefined);
  }
});
void test('queue caps nearest 60, partial failures only acknowledge accepted items and retries keep the rest', async () => {
  const items = Array.from({ length: 65 }, (_, n) =>
    make(String(n), at + (65 - n) * 60000),
  );
  const { state, options } = fixture(items);
  const status = await scheduleReminders(options);
  assert.equal(status.queued, 60);
  assert.equal(status.remaining, 5);
  assert.equal(state.requests[0].key, '64');
  assert.equal(state.requests.at(-1).key, '5');
  const partial = await scheduleReminders({
    ...options,
    reconcile: async () => ({
      supported: true,
      authorized: true,
      accepted: ['64'],
      error: 'quota',
    }),
  });
  assert.equal(partial.queued, 1);
  assert.equal(state.ledger.receipts['63'].scheduledFor, undefined);
  await scheduleReminders(options);
  assert.equal(state.ledger.receipts['63'].scheduledFor, at + 120000);
});
void test('permission revoked clears future handoff, reauthorization can queue it again', async () => {
  const { state, options } = fixture();
  await scheduleReminders(options);
  await scheduleReminders({
    ...options,
    reconcile: async () => ({
      supported: true,
      authorized: false,
      accepted: [],
    }),
  });
  assert.equal(state.ledger.receipts.one.scheduledFor, undefined);
  await scheduleReminders(options);
  assert.equal(state.ledger.receipts.one.scheduledFor, at + 60000);
});
void test('queue failure does not consume an unsent reminder; overdue runtime recovery remains possible', async () => {
  const { state, options } = fixture();
  await assert.rejects(
    scheduleReminders({
      ...options,
      reconcile: async () => {
        throw new Error('offline system');
      },
    }),
  );
  assert.deepEqual(state.ledger.receipts, {});
  state.now += 120000;
  assert.equal(
    claimNotifications(state.items, state.ledger, state.now).length,
    1,
  );
});
void test('a plan becoming due during native scheduling stays eligible for runtime delivery', async () => {
  const { state, options } = fixture();
  await scheduleReminders({
    ...options,
    reconcile: async () => {
      state.now += 120000;
      return { supported: true, authorized: true, accepted: [] };
    },
  });
  assert.equal(
    claimNotifications(state.items, state.ledger, state.now).length,
    1,
  );
});
void test('native requests serialize so late schedule response cannot undo a newer cancellation', async () => {
  const { state, options } = fixture();
  const run = serialReminderRunner();
  let unblock, started;
  const gate = new Promise((r) => {
    unblock = r;
  });
  const ready = new Promise((r) => {
    started = r;
  });
  let inFlight = 0;
  const first = run(() =>
    scheduleReminders({
      ...options,
      reconcile: async (...args) => {
        inFlight++;
        started();
        await gate;
        inFlight--;
        return options.reconcile(...args);
      },
    }),
  );
  await ready;
  state.ledger.enabled = false;
  const second = run(() => {
    assert.equal(inFlight, 0);
    return scheduleReminders(options);
  });
  unblock();
  await Promise.all([first, second]);
  assert.deepEqual(state.requests, []);
  assert.equal(state.ledger.receipts.one.scheduledFor, undefined);
  await assert.rejects(
    run(async () => {
      throw new Error('retry');
    }),
  );
  assert.equal(await run(async () => 42), 42);
});
void test('travel only changes display text, not queued instant; seven-day advance reminders include later plans', () => {
  const w = createWorkspace();
  const start = new Date(at + 14 * 86400000).toISOString();
  addPlan(
    w,
    {
      title: '出行',
      schedule: {
        kind: 'timed',
        start,
        end: new Date(Date.parse(start) + 3600000).toISOString(),
        timeZone: 'Asia/Shanghai',
      },
      reminder: { minutesBefore: 10080, timeZone: 'Asia/Shanghai' },
    },
    uid(),
  );
  const items = reminderItems(w, at, 'Asia/Shanghai');
  assert.equal(items.length, 1);
  assert.equal(items[0].due, at + 7 * 86400000);
  const ledger = { enabled: true, receipts: {} };
  const sh = scheduledCandidates(items, ledger, at, 'Asia/Shanghai');
  const london = scheduledCandidates(items, ledger, at, 'Europe/London');
  assert.equal(sh[0].due, london[0].due);
  assert.notEqual(sh[0].body, london[0].body);
});

void test('rapid edits during a slow system callback coalesce into one latest-state follow-up', async () => {
  const run = serialReminderRunner();
  let unblock,
    calls = 0;
  const gate = new Promise((r) => {
    unblock = r;
  });
  const first = run(async () => {
    calls++;
    await gate;
    return -1;
  });
  const updates = Array.from({ length: 100 }, (_, n) =>
    run(async () => {
      calls++;
      return n;
    }),
  );
  unblock();
  assert.equal(await first, -1);
  assert.deepEqual(await Promise.all(updates), Array(100).fill(99));
  assert.equal(calls, 2);
});
