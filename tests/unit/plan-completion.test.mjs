import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, clone, updateEntry, uid } from '../../lib/core.ts';
import { addPlan, recordPlan, setPlanOutcome } from '../../lib/plans.ts';
import {
  savedSegment,
  canCompleteSegment,
  completeSegment,
} from '../../lib/plan-completion.ts';

function fixture() {
  const w = createWorkspace(),
    d = uid(),
    start = '2026-02-02T00:00:00Z',
    end = '2026-02-02T01:00:00Z';
  const plan = addPlan(
    w,
    { title: '整理', schedule: { start, end, kind: 'timed', timeZone: 'UTC' } },
    d,
  );
  const entry = recordPlan(
    w,
    plan.id,
    { startedAt: start, endedAt: end, timeZone: 'UTC' },
    d,
  );
  return { w, entry, plan };
}
void test('no prompt after discard, unlinked timers, open segments, or conflicts', () => {
  const { w, entry } = fixture();
  for (const patch of [
    { deletedAt: entry.endedAt },
    { planId: null },
    { endedAt: null },
  ])
    assert.equal(savedSegment(w, { ...entry, ...patch }, []), null);
  assert.equal(
    savedSegment(w, entry, [{ collection: 'entries', entityId: entry.id }]),
    null,
  );
  assert.equal(
    savedSegment(w, entry, [{ collection: 'plans', entityId: entry.planId }]),
    null,
  );
});

void test('exact planned duration is not completion, and a stale offer cannot override another device', () => {
  const { w, entry, plan } = fixture(),
    original = clone(w);
  const offer = savedSegment(w, entry, []);
  assert.deepEqual(w, original);
  for (const change of [
    (ws) => setPlanOutcome(ws, plan.id, 'skipped'),
    (ws) => updateEntry(ws, entry.id, { planId: null }),
    (ws) => {
      ws.manifest.workspaceId = uid();
    },
  ]) {
    const other = clone(w);
    change(other);
    const updated = clone(other);
    assert.equal(canCompleteSegment(other, offer, []), false);
    assert.throws(() => completeSegment(other, offer, []));
    assert.deepEqual(other, updated);
  }
  completeSegment(w, offer, []);
  assert.equal(w.plans[0].outcome.status, 'completed');
  assert.deepEqual(w.entries, original.entries);
  assert.equal(canCompleteSegment(w, offer, []), false);
});
