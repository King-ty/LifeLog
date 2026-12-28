import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, addEntry, uid, clone } from '../../lib/core.ts';
import { addPlan, setPlanOutcome, recordPlan } from '../../lib/plans.ts';
import {
  checkPendingPlan,
  linkCandidates,
  pendingPlans,
} from '../../lib/pending-plans.ts';

const day = '2026-09-21',
  start = day + 'T01:00:00Z',
  end = day + 'T02:00:00Z',
  now = Date.parse(end);
const zone = 'Asia/Shanghai';
function fixture() {
  const w = createWorkspace();
  const p = addPlan(
    w,
    { title: '活动', schedule: { kind: 'timed', start, end, timeZone: zone } },
    uid(),
  );
  const pending = (props = {}) =>
    pendingPlans(
      props.w || w,
      day,
      day,
      zone,
      props.now ?? now,
      props.conflicts || [],
    );
  return { w, p, pending };
}
void test('do not claim missing effort on a partial or conflicted view, or before the end', () => {
  const { w, p, pending } = fixture();
  assert.deepEqual(pending(), [p]);
  assert.deepEqual(pending({ now: now - 1 }), []);
  assert.deepEqual(
    pending({ w: { ...w, entryWindow: { from: 0, total: 5 } } }),
    [],
  );
  assert.deepEqual(
    pending({ conflicts: [{ collection: 'plans', entityId: p.id }] }),
    [],
  );
  assert.deepEqual(
    pending({
      conflicts: [{ collection: 'entries', remote: { planId: p.id } }],
    }),
    [],
  );
  const all = addPlan(
    w,
    {
      title: '整天',
      schedule: { kind: 'all-day', startDate: day, endDate: '2026-09-22' },
    },
    uid(),
  );
  assert.deepEqual(pending({ now: Date.parse(day + 'T15:59:59Z') }), [p]);
  assert.deepEqual(
    new Set(pending({ now: Date.parse(day + 'T16:00:00Z') })),
    new Set([p, all]),
  );
});
void test('a link or outcome arriving from another device withdraws the candidate and blocks a stale action', () => {
  const { w, p, pending } = fixture();
  for (const change of [
    (ws) =>
      recordPlan(
        ws,
        p.id,
        { startedAt: start, endedAt: null, timeZone: zone },
        uid(),
      ),
    (ws) => setPlanOutcome(ws, p.id, 'completed'),
    (ws) => setPlanOutcome(ws, p.id, 'skipped'),
  ]) {
    const ws = clone(w);
    change(ws);
    assert.deepEqual(pending({ w: ws }), []);
    assert.throws(() => checkPendingPlan(ws, p, zone, [], now));
  }
});
void test('review offers unlinked finished records with overlap first and explicit cross-day search', () => {
  const { w, p } = fixture();
  const add = (description, startedAt, endedAt) =>
    addEntry(w, { description, startedAt, endedAt, timeZone: zone }, uid());
  const earlier = add('一', start, end);
  const later = add('二', end, day + 'T03:00:00Z');
  const other = add('另一天', '2026-09-19T01:00:00Z', '2026-09-19T02:00:00Z');
  add('计时', end, null);
  recordPlan(
    w,
    p.id,
    { startedAt: start, endedAt: end, timeZone: zone },
    uid(),
  );
  const candidates = (text = '', conflicts = []) =>
    linkCandidates(w, p, day, zone, conflicts, text);
  assert.deepEqual(candidates(), [earlier, later]);
  assert.deepEqual(candidates('另一天'), [other]);
  assert.deepEqual(
    candidates('', [{ collection: 'entries', entityId: earlier.id }]),
    [later],
  );
});
