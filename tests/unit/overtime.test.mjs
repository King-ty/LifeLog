import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  createWorkspace,
  clone,
  updateEntry,
  uid,
} from '../../lib/core.ts';
import {
  claimNotifications,
  settleNotifications,
} from '../../lib/reminders.ts';
import { scheduledCandidates } from '../../lib/reminder-scheduler.ts';
import {
  defaultOvertime,
  overtimeItems,
  validMinutes,
  overtimeTarget,
} from '../../lib/overtime.ts';

function fixture() {
  const w = createWorkspace();
  const start = '2026-06-01T00:00:00Z';
  const entry = (i) =>
    addEntry(
      w,
      {
        description: '同名',
        startedAt: start,
        endedAt: null,
        timeZone: 'UTC',
        categoryId: w.categories[i].id,
        source: 'timer',
      },
      uid(),
    );
  const a = entry(0),
    b = entry(1);
  const settings = { minutes: 45, categories: { [a.categoryId]: 10 } };
  const now = Date.parse(start);
  return { w, a, b, settings, now };
}
void test('overtime defaults off, per-category threshold works to the second and produces no writes', () => {
  const { w, settings, a, b, now } = fixture();
  const original = clone(w);
  const alerts = overtimeItems(w, [], settings, now);
  const ledger = { enabled: true, receipts: {} };
  assert.deepEqual(scheduledCandidates(alerts, ledger, now, 'UTC'), []);
  ledger.channels = { overtime: true };
  assert.deepEqual(
    scheduledCandidates(alerts, ledger, now, 'UTC').map((item) => item.due),
    [now + 600000, now + 2700000],
  );
  assert.equal(claimNotifications(alerts, ledger, now + 599999).length, 0);
  const claimed = claimNotifications(alerts, ledger, now + 600000);
  assert.deepEqual(
    claimed.map((r) => r.entryId),
    [a.id],
  );
  settleNotifications(claimed, ledger, now + 600001, 'delivered');
  assert.deepEqual(
    claimNotifications(alerts, ledger, now + 2700000).map((r) => r.entryId),
    [b.id],
  );
  assert.deepEqual(original, w);
  assert.equal(
    overtimeItems(w, [], defaultOvertime, now)[0].due,
    now + 120 * 60000,
  );
  for (const invalid of [0, -1, 1.1, Infinity, NaN, Number.MAX_SAFE_INTEGER])
    assert.equal(validMinutes(invalid), false);
});
void test('notification for a stopped, deleted, moved or conflicted timer cannot target a parallel entry', () => {
  const { w, a, b, now, settings } = fixture();
  const [alert] = overtimeItems(w, [], settings, now);
  assert.equal(overtimeTarget(w, [], alert).id, a.id);
  const conflicts = [{ collection: 'entries', entityId: a.id }];
  assert.throws(() => overtimeTarget(w, conflicts, alert));
  assert.deepEqual(
    overtimeItems(w, conflicts, settings, now).map((r) => r.entryId),
    [b.id],
  );
  for (const change of [
    { endedAt: '2026-06-01T01:00:00Z', endTimeZone: 'UTC' },
    { deletedAt: '2026-06-01T01:00:00Z' },
    { startedAt: '2026-06-01T00:02:00Z' },
  ]) {
    const other = clone(w);
    updateEntry(other, a.id, change);
    assert.throws(() => overtimeTarget(other, [], alert));
    assert.ok(
      !overtimeItems(other, [], settings, now).some((r) => r.key === alert.key),
    );
    assert.equal(other.entries.find((e) => e.id === b.id).endedAt, null);
  }
  updateEntry(w, a.id, { description: '改了名称' });
  assert.equal(overtimeItems(w, [], settings, now)[0].key, alert.key);
});
