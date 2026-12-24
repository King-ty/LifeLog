// Execute the shipped ArkTS scheduler against a persistent OS-service mock.
// This checks recovery and reconciliation, not real notification presentation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(
  new URL(
    '../../harmonyos/entry/src/main/ets/host/Reminders.ets',
    import.meta.url,
  ),
  'utf8',
);
const compiled = ts.transpileModule(
  source.replace(/^import .*;\n/gm, '').replaceAll('export ', ''),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  },
).outputText;
async function fixture(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timeflow-reminders-'));
  const clock = { now: 1800000000000 };
  const calls = {
    enabled: true,
    authorize: 0,
    publishes: [],
    cancelled: [],
    notifications: [],
    failPublish: false,
    failCancel: false,
    loseReply: false,
    failSave: false,
    shortWrites: false,
    invalidId: false,
    dropRegistration: false,
  };
  const osQueue = new Map();
  let next = 1;
  const adapter = {
    OpenMode: {
      CREATE: fs.constants.O_CREAT,
      READ_WRITE: fs.constants.O_RDWR,
      TRUNC: fs.constants.O_TRUNC,
    },
    accessSync: fs.existsSync,
    statSync: fs.statSync,
    readTextSync: (p) => fs.readFileSync(p, 'utf8'),
    openSync: (p, flags) => ({ fd: fs.openSync(p, flags) }),
    closeSync: (f) => fs.closeSync(f.fd),
    writeSync: (fd, data, options) =>
      fs.writeSync(
        fd,
        Buffer.from(data),
        0,
        calls.shortWrites ? Math.min(data.byteLength, 7) : data.byteLength,
        options.offset,
      ),
    fsyncSync: fs.fsyncSync,
    renameSync(a, b) {
      if (calls.failSave) throw new Error('disk full');
      fs.renameSync(a, b);
    },
  };
  const Native = vm.runInNewContext(compiled + '\nReminders;', {
    fs: adapter,
    util: {
      TextEncoder: class {
        encodeInto(text) {
          return new TextEncoder().encode(text);
        }
      },
    },
    Date: class extends Date {
      static now() {
        return clock.now;
      }
    },
    JSON,
    Object,
    Number,
    Set,
    Error,
    console: { warn() {}, info() {} },
    notificationManager: {
      isNotificationEnabled: async () => calls.enabled,
      requestEnableNotification: async () => {
        calls.authorize++;
      },
      publish: async (request) => calls.notifications.push(request),
      SlotType: { SERVICE_INFORMATION: 2, CONTENT_INFORMATION: 3 },
      ContentType: { NOTIFICATION_CONTENT_BASIC_TEXT: 0 },
    },
    wantAgent: {
      getWantAgent: async (value) => value,
      OperationType: { START_ABILITY: 1 },
      WantAgentFlags: { UPDATE_PRESENT_FLAG: 1 },
    },
    reminderAgentManager: {
      ReminderType: { REMINDER_TYPE_TIMER: 0 },
      getAllValidReminders: async () =>
        [...osQueue.values()].map((x) => structuredClone(x)),
      async publishReminder(request) {
        if (calls.failPublish)
          throw Object.assign(new Error('service error'), { code: 1700002 });
        assert.ok(
          osQueue.size < 30,
          'past displayed reminders count towards the OS limit',
        );
        if (calls.invalidId) return -1;
        const reminderId = next++;
        osQueue.set(reminderId, {
          reminderId,
          reminderReq: structuredClone(request),
        });
        calls.publishes.push(request);
        if (calls.loseReply) {
          calls.loseReply = false;
          throw new Error('service accepted then connection lost');
        }
        if (calls.dropRegistration) osQueue.delete(reminderId);
        return reminderId;
      },
      async cancelReminder(id) {
        if (calls.failCancel) throw new Error('service busy');
        calls.cancelled.push(id);
        osQueue.delete(id);
      },
    },
  });
  const reopen = () => new Native({ filesDir: dir });
  const item = (key = 'one', offset = 60000) => ({
    key,
    title: key,
    body: 'TimeFlow · synthetic',
    due: clock.now + offset,
  });
  try {
    await run({ native: reopen(), reopen, calls, clock, osQueue, item, dir });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

void test('Harmony persists intent, accepts OS handoff and does not duplicate on restart or zone display change', () =>
  fixture(async ({ native, reopen, item, calls, clock }) => {
    calls.shortWrites = true;
    const row = item();
    assert.equal((await native.reconcile([row], [])).accepted[0], row.key);
    assert.equal(calls.publishes[0].triggerTimeInSeconds, 60);
    assert.equal(calls.publishes[0].slotType, 2);
    clock.now += 15000;
    assert.equal((await reopen().reconcile([row], [])).accepted[0], row.key);
    assert.equal(calls.publishes.length, 1);
    const changed = { ...row, body: 'TimeFlow · same instant in London' };
    await native.reconcile([changed], []);
    assert.equal(calls.cancelled.length, 1);
    assert.equal(calls.publishes[1].triggerTimeInSeconds, 45);
    assert.equal(
      calls.publishes[1].wantAgent.parameters.timeflowOpenReminders,
      true,
    );
  }));

void test('Harmony recovers a publish whose bridge reply was lost without publishing twice', () =>
  fixture(async ({ native, reopen, calls, item }) => {
    const row = item();
    calls.loseReply = true;
    assert.equal(
      (await native.reconcile([row], [])).error,
      'notification.schedule',
    );
    assert.deepEqual(
      Array.from((await reopen().reconcile([row], [])).accepted),
      ['one'],
    );
    assert.equal(calls.publishes.length, 1);
  }));

void test('Harmony queues nearest 30 and frees displayed reminders before filling capacity', () =>
  fixture(async ({ native, item, calls, clock, osQueue }) => {
    const old = item('past', 1000);
    await native.reconcile([old], []);
    clock.now += 2000;
    const rows = Array.from({ length: 40 }, (_, i) =>
      item('future-' + i, 60000 + i * 1000),
    );
    const result = await native.reconcile([...rows].reverse(), [old]);
    assert.equal(result.error, undefined);
    assert.deepEqual(
      Array.from(result.accepted),
      rows.slice(0, 30).map((r) => r.key),
    );
    assert.equal(osQueue.size, 30);
    assert.equal(calls.cancelled.length, 1);
    await native.reconcile([], []);
    assert.equal(osQueue.size, 0);
  }));

void test('Harmony preserves delivered reminders without replay; dismiss and snooze cancel old requests', () =>
  fixture(async ({ native, item, calls, clock, osQueue }) => {
    const row = item();
    await native.reconcile([row], []);
    clock.now += 61000;
    await native.reconcile([], [row]);
    assert.equal(osQueue.size, 1);
    assert.equal(calls.publishes.length, 1);
    const snooze = { ...row, due: clock.now + 600000 };
    await native.reconcile([snooze], []);
    assert.equal(calls.cancelled.length, 1);
    assert.equal(calls.publishes.at(-1).triggerTimeInSeconds, 600);
    await native.reconcile([], []);
    assert.equal(osQueue.size, 0);
  }));

void test('Harmony permission denial never prompts in background, and disabling still cancels the queue', () =>
  fixture(async ({ native, calls, item, osQueue }) => {
    calls.enabled = false;
    const row = item();
    assert.equal((await native.reconcile([row], [])).authorized, false);
    assert.equal(calls.authorize, 0);
    assert.equal(calls.publishes.length, 0);
    assert.equal((await native.status(true)).authorized, false);
    assert.equal(calls.authorize, 1);
    await assert.rejects(
      native.send('Test', 'Synthetic'),
      /notification.denied/,
    );
    calls.enabled = true;
    await native.reconcile([row], []);
    calls.enabled = false;
    await native.reconcile([], []);
    assert.equal(osQueue.size, 0);
  }));

void test('Harmony failed cancellation keeps ownership and acknowledged unchanged items for retry', () =>
  fixture(async ({ native, reopen, calls, item, osQueue }) => {
    const a = item('a'),
      b = item('b');
    await native.reconcile([a, b], []);
    calls.failCancel = true;
    const updated = { ...a, title: 'changed' };
    const failed = await native.reconcile([updated, b], []);
    assert.equal(failed.error, 'notification.schedule');
    assert.deepEqual(Array.from(failed.accepted), ['b']);
    assert.equal(calls.publishes.length, 2);
    calls.failCancel = false;
    assert.equal((await reopen().reconcile([updated, b], [])).error, undefined);
    assert.equal(osQueue.size, 2);
    assert.equal(calls.publishes.length, 3);
  }));

void test('Harmony disk/publish failures cannot orphan a request and can retry after reopening', () =>
  fixture(async ({ native, reopen, calls, item }) => {
    const row = item();
    calls.failSave = true;
    assert.equal(
      (await native.reconcile([row], [])).error,
      'notification.schedule',
    );
    assert.equal(calls.publishes.length, 0);
    calls.failSave = false;
    calls.failPublish = true;
    assert.equal(
      (await reopen().reconcile([row], [])).error,
      'notification.schedule',
    );
    calls.failPublish = false;
    assert.equal((await reopen().reconcile([row], [])).accepted.length, 1);
    assert.equal(calls.publishes.length, 1);
  }));

void test('Harmony immediate notifications target the reminder center without using the scheduled queue', () =>
  fixture(async ({ native, calls, osQueue }) => {
    await native.send('Synthetic test', 'Synthetic body');
    assert.equal(
      calls.notifications[0].notificationSlotType,
      2,
      'immediate reminders must use SERVICE_INFORMATION, not silent CONTENT_INFORMATION',
    );
    assert.equal(
      calls.notifications[0].wantAgent.wants[0].parameters
        .timeflowOpenReminders,
      true,
    );
    assert.equal(osQueue.size, 0);
    assert.equal(calls.authorize, 0);
  }));

void test('Harmony one-minute test is isolated, survives normal reconciliation and is cancelled when reminders are disabled', () =>
  fixture(async ({ native, reopen, calls, osQueue, item, dir, clock }) => {
    const testResult = await native.testScheduled('Test', 'Synthetic');
    assert.equal(testResult.error, undefined);
    assert.deepEqual(Array.from(testResult.accepted), ['test']);
    assert.equal(calls.publishes[0].triggerTimeInSeconds, 60);
    assert.equal(calls.publishes[0].slotType, 2);
    assert.equal(calls.publishes[0].notificationId, 2000001);
    assert.equal(
      fs.existsSync(path.join(dir, 'timeflow-reminders.json')),
      false,
    );
    await reopen().reconcile([], [], true);
    assert.equal(osQueue.size, 1);
    const row = item('ordinary');
    await native.reconcile([row], [], true);
    await reopen().testScheduled('Replacement', 'Synthetic');
    assert.equal(osQueue.size, 2);
    assert.equal(calls.cancelled.length, 1);
    assert.ok(
      [...osQueue.values()].some((r) => r.reminderReq.title === row.title),
    );
    clock.now += 61000;
    await reopen().reconcile([], [row], false);
    assert.equal(osQueue.size, 0);
    calls.enabled = false;
    assert.equal(
      (await native.testScheduled('Denied', 'Synthetic')).error,
      'notification.denied',
    );
    assert.equal(calls.authorize, 0);
    assert.equal(osQueue.size, 0);
  }));

void test('Harmony keeps room for the independent test within the system reminder limit', () =>
  fixture(async ({ native, item, osQueue }) => {
    await native.testScheduled('Test', 'Synthetic');
    const rows = Array.from({ length: 40 }, (_, i) =>
      item('future-' + i, 120000 + i * 1000),
    );
    const result = await native.reconcile(rows, [], true);
    assert.equal(result.error, undefined);
    assert.equal(result.accepted.length, 29);
    assert.equal(osQueue.size, 30);
    assert.ok(
      [...osQueue.values()].some(
        (r) => r.reminderReq.notificationId === 2000001,
      ),
    );
  }));

void test('Harmony does not acknowledge an invalid system ID and can retry with the same intent', () =>
  fixture(async ({ native, reopen, calls, item, osQueue }) => {
    const row = item();
    calls.invalidId = true;
    const rejected = await native.reconcile([row], []);
    assert.equal(rejected.error, 'notification.unconfirmed');
    assert.equal(rejected.accepted.length, 0);
    assert.equal(osQueue.size, 0);
    calls.invalidId = false;
    assert.equal((await reopen().reconcile([row], [])).accepted[0], row.key);
    assert.equal(osQueue.size, 1);
  }));

void test('Harmony only acknowledges reminders present in the OS readback and preserves numeric failure codes', () =>
  fixture(async ({ native, reopen, calls, item }) => {
    const row = item();
    calls.dropRegistration = true;
    const missing = await native.reconcile([row], []);
    assert.equal(missing.error, 'notification.unconfirmed');
    assert.equal(missing.accepted.length, 0);
    calls.dropRegistration = false;
    calls.failPublish = true;
    const denied = await reopen().reconcile([row], []);
    assert.equal(denied.nativeCode, 1700002);
    assert.equal(denied.accepted.length, 0);
    calls.failPublish = false;
    assert.equal((await reopen().reconcile([row], [])).accepted.length, 1);
  }));
