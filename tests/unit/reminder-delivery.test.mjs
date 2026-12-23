import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { reminderTransaction } from '../../lib/reminder-store.ts';
import { deliverReminders } from '../../lib/reminder-delivery.ts';
import {
  claimNotifications,
  settleNotifications,
  DELIVERY_LEASE_MS,
  DELIVERY_RETRY_MS,
} from '../../lib/reminders.ts';

const item = {
  key: 'one:100',
  planId: 'one',
  title: '提醒测试',
  due: 100,
  startsAt: 100,
};
async function setup() {
  const key = crypto.randomUUID();
  const transact = async (fn) => (await reminderTransaction(key, fn)).result;
  await transact((l) => {
    l.enabled = true;
  });
  let now = 200,
    active = true,
    items = [item],
    sent = 0;
  const options = {
    transact,
    now: () => now,
    active: () => active,
    currentItems: () => items,
    send: async () => {
      sent++;
    },
  };
  return {
    options,
    transact,
    read: () => transact((l) => structuredClone(l)),
    time: (value) => {
      now = value;
    },
    disable: () => {
      active = false;
    },
    remove: () => {
      items = [];
    },
    count: () => sent,
  };
}

void test('two tabs deliver once, persist success after send, and reopening does not resend', async () => {
  const t = await setup();
  let unblock;
  const gate = new Promise((r) => {
    unblock = r;
  });
  let entered;
  const started = new Promise((r) => {
    entered = r;
  });
  const one = deliverReminders({
    ...t.options,
    send: async () => {
      entered();
      await gate;
    },
  });
  await started;
  const state = await t.read();
  assert.ok(state.receipts[item.key].delivery);
  assert.equal(state.receipts[item.key].notifiedFor, undefined);
  await deliverReminders(t.options);
  assert.equal(t.count(), 0);
  unblock();
  await one;
  assert.equal((await t.read()).receipts[item.key].notifiedFor, 100);
  await deliverReminders(t.options);
  assert.equal(t.count(), 0);
});

void test('failed notification remains enabled, retries after backoff and then settles', async () => {
  const t = await setup();
  await assert.rejects(
    deliverReminders({
      ...t.options,
      send: async () => {
        throw new Error('system rejected');
      },
    }),
    /system rejected/,
  );
  assert.equal((await t.read()).enabled, true);
  assert.equal((await t.read()).receipts[item.key].notifiedFor, undefined);
  await deliverReminders(t.options);
  assert.equal(t.count(), 0);
  t.time(200 + DELIVERY_RETRY_MS);
  await deliverReminders(t.options);
  assert.equal(t.count(), 1);
  assert.equal((await t.read()).receipts[item.key].notifiedFor, 100);
});

void test('renderer termination after claim recovers on expiry; stale acknowledgement cannot consume newer claim', async () => {
  const t = await setup();
  const first = await t.transact((l) => claimNotifications([item], l, 200));
  await deliverReminders(t.options);
  assert.equal(t.count(), 0);
  t.time(200 + DELIVERY_LEASE_MS);
  const next = await t.transact((l) =>
    claimNotifications([item], l, 200 + DELIVERY_LEASE_MS),
  );
  assert.equal(next.length, 1);
  await t.transact((l) =>
    settleNotifications(first, l, 200 + DELIVERY_LEASE_MS, 'delivered'),
  );
  assert.equal((await t.read()).receipts[item.key].notifiedFor, undefined);
  await t.transact((l) =>
    settleNotifications(next, l, 200 + DELIVERY_LEASE_MS, 'cancelled'),
  );
  await deliverReminders(t.options);
  assert.equal(t.count(), 1);
});

void test('workspace switch, cancelled plan and disabled notifications release claims before sending', async () => {
  for (const mutation of ['switch', 'cancel', 'disable']) {
    const t = await setup();
    let count = 0;
    const transact = async (fn) => {
      const value = await t.transact(fn);
      if (++count === 1) {
        if (mutation === 'switch') t.disable();
        if (mutation === 'cancel') t.remove();
        if (mutation === 'disable')
          await t.transact((l) => {
            l.enabled = false;
          });
      }
      return value;
    };
    await deliverReminders({ ...t.options, transact });
    assert.equal(t.count(), 0);
    assert.equal((await t.read()).receipts[item.key].delivery, undefined);
    assert.equal((await t.read()).receipts[item.key].notifiedFor, undefined);
  }
});

void test('snoozing during a send keeps the later delivery pending; waking sends missed items in one batch', async () => {
  const t = await setup();
  await deliverReminders({
    ...t.options,
    send: async () => {
      await t.transact((l) => {
        l.receipts[item.key].snoozedUntil = 1000;
      });
    },
  });
  t.time(500);
  await deliverReminders(t.options);
  assert.equal(t.count(), 0);
  t.time(1000);
  await deliverReminders(t.options);
  assert.equal(t.count(), 1);
  assert.equal((await t.read()).receipts[item.key].notifiedFor, 1000);
  const late = [
    { ...item, key: 'two', due: 2000 },
    { ...item, key: 'three', due: 2500 },
  ];
  t.time(5000);
  let batches = 0;
  await deliverReminders({
    ...t.options,
    currentItems: () => late,
    send: async (items) => {
      batches++;
      assert.equal(items.length, 2);
    },
  });
  assert.equal(batches, 1);
});
