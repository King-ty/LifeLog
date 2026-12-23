import test from 'node:test';
import assert from 'node:assert/strict';
import {
  consumeReminderActions,
  applyReminderReceipt,
  completeReminderTask,
} from '../../lib/reminder-actions.ts';
import { reminderItems } from '../../lib/reminders.ts';
import {
  scheduledCandidates,
  scheduleReminders,
} from '../../lib/reminder-scheduler.ts';
import { initialState } from '../../lib/browser-store.ts';
import { addTask, updateTask } from '../../lib/tasks.ts';

const at = Date.now();
const action = {
  id: 'action',
  kind: 'dismiss',
  key: 'reminder',
  workspaceId: 'workspace',
  due: at,
  at,
};
function fixture(actions = [action]) {
  const ledger = { enabled: true, receipts: {} };
  const ack = [];
  const completed = [];
  const options = {
    read: async () => actions,
    acknowledge: async (ids) => ack.push(...ids),
    workspaceId: 'workspace',
    currentItems: () => [{ key: 'reminder' }],
    complete: async (a) => {
      completed.push(a);
      return true;
    },
    transact: async (fn) => fn(ledger),
    active: () => true,
  };
  return { ledger, ack, completed, options };
}
void test('Got it updates only the device receipt; native snooze survives re-open without a runtime duplicate', async () => {
  const f = fixture();
  await consumeReminderActions(f.options);
  assert.deepEqual(f.ack, ['action']);
  assert.equal(f.completed.length, 0);
  assert.equal(f.ledger.receipts.reminder.dismissed, true);
  const snooze = {
    ...action,
    id: 'snooze',
    kind: 'snooze',
    scheduled: true,
    snoozedUntil: at + 600000,
  };
  applyReminderReceipt(f.ledger, snooze);
  assert.equal(f.ledger.receipts.reminder.dismissed, undefined);
  assert.equal(f.ledger.receipts.reminder.scheduledFor, at + 600000);
  assert.equal(
    scheduledCandidates(
      [{ key: 'reminder', title: 'a', startsAt: at, due: at }],
      f.ledger,
      at + 1,
      'UTC',
    )[0].due,
    at + 600000,
  );
});
void test('task and receipt commits precede acknowledgement; a disk failure preserves retry', async () => {
  const f = fixture([{ ...action, kind: 'complete', taskId: 'task' }]);
  let writes = 0;
  f.options.transact = async (fn) => {
    if (++writes === 2) throw Error('disk full');
    return fn(f.ledger);
  };
  await assert.rejects(consumeReminderActions(f.options), /disk full/);
  assert.equal(f.completed.length, 1);
  assert.deepEqual(f.ack, []);
});
void test('workspace switches and obsolete reminder actions cannot edit the current workspace', async () => {
  const f = fixture([
    { ...action, kind: 'complete', workspaceId: 'other' },
    { ...action, id: 'old', key: 'old' },
  ]);
  await consumeReminderActions(f.options);
  assert.deepEqual(f.ack, ['action', 'old']);
  assert.equal(f.completed.length, 0);
  assert.deepEqual(f.ledger.receipts, {});
});
void test('an action racing reconciliation does not revoke an existing OS handoff', async () => {
  const ledger = {
    enabled: true,
    receipts: { reminder: { scheduledFor: at + 60000 } },
  };
  await scheduleReminders({
    transact: async (fn) => fn(ledger),
    currentItems: () => [
      { key: 'reminder', due: at + 60000, startsAt: at + 60000 },
    ],
    active: () => true,
    now: () => at,
    zone: 'UTC',
    reconcile: async () => ({
      supported: true,
      authorized: true,
      pendingActions: true,
    }),
  });
  assert.equal(ledger.receipts.reminder.scheduledFor, at + 60000);
});
void test('completion uses the current task, is idempotent, and rejects cancelled, conflicted or foreign reminders', () => {
  const state = initialState();
  const task = addTask(
    state.workspace,
    {
      title: 'Synthetic task',
      plannedDate: new Date(at).toISOString().slice(0, 10),
      plannedAt: { at: new Date(at).toISOString(), timeZone: 'UTC' },
      reminder: { basis: 'planned', minutesBefore: 0 },
    },
    state.deviceId,
  );
  const reminder = reminderItems(state.workspace, at, 'UTC').find(
    (r) => r.taskId === task.id,
  );
  assert.ok(reminder);
  const event = {
    ...action,
    kind: 'complete',
    at: Date.now(),
    key: reminder.key,
    taskId: task.id,
    workspaceId: state.workspace.manifest.workspaceId,
  };
  assert.equal(
    completeReminderTask(state, { ...event, workspaceId: 'wrong' }, 'UTC'),
    false,
  );
  state.conflicts = [{ collection: 'tasks', entityId: task.id }];
  assert.equal(completeReminderTask(state, event, 'UTC'), false);
  state.conflicts = [];
  assert.equal(completeReminderTask(state, event, 'UTC'), true);
  const saved = JSON.stringify(state.workspace);
  assert.equal(completeReminderTask(state, event, 'UTC'), true);
  assert.equal(JSON.stringify(state.workspace), saved);
  updateTask(state.workspace, task.id, { completedAt: null, reminder: null });
  assert.equal(completeReminderTask(state, event, 'UTC'), false);
});

void test('a newer in-app decision wins over a delayed native action, and failed snooze enqueue is retryable', async () => {
  const f = fixture([{ ...action, kind: 'complete', taskId: 'task' }]);
  f.ledger.receipts.reminder = {
    handledAt: action.at + 1,
    snoozedUntil: at + 600000,
  };
  await consumeReminderActions(f.options);
  assert.equal(f.completed.length, 0);
  assert.equal(f.ledger.receipts.reminder.dismissed, undefined);
  const ledger = { enabled: true, receipts: {} };
  applyReminderReceipt(ledger, {
    ...action,
    kind: 'snooze',
    snoozedUntil: at + 600000,
    scheduled: false,
  });
  assert.equal(ledger.receipts.reminder.scheduledFor, undefined);
});
