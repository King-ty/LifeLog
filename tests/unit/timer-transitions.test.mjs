import test from 'node:test';
import assert from 'node:assert/strict';
import {
  uid,
  duration,
  report,
  updateEntry,
  toFiles,
  fromFiles,
} from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import { applyQuickAction } from '../../lib/quick-actions.ts';

const start = Date.parse('2026-03-02T10:15:37.247Z');
const iso = (seconds) => new Date(start + seconds * 1000).toISOString();
function begin(s, description = 'Commute', at = 0, source, choice) {
  const action = {
    kind: source ? 'switch' : 'start',
    id: uid(),
    workspaceId: s.workspace.manifest.workspaceId,
    stopId: source,
    shortChoice: choice,
    input: { timeZone: 'UTC', description, startedAt: iso(at), endedAt: null },
  };
  applyQuickAction(s.workspace, s, action);
  return action;
}
function stop(s, id, elapsed, choice) {
  const action = {
    kind: 'stop',
    id: uid(),
    workspaceId: s.workspace.manifest.workspaceId,
    entryId: id,
    timeZone: 'UTC',
    at: iso(elapsed),
    shortChoice: choice,
  };
  applyQuickAction(s.workspace, s, action);
}
void test('time rounding uses raw totals, serialized timer and text-only edits preserve exact milliseconds', () => {
  const s = initialState();
  for (const [secs, mins] of [
    [65, 1],
    [89, 1],
    [90, 2],
    [119, 2],
  ])
    assert.equal(duration(secs * 1000), mins + ' 分钟');
  for (const start of [0, 89]) {
    const op = begin(s, 'Read', start);
    stop(s, op.id, start + 89);
    updateEntry(s.workspace, op.id, { description: 'Read and revise' });
  }
  const w = fromFiles(toFiles(s.workspace));
  assert.equal(w.entries.find((e) => e.startedAt === iso(0)).endedAt, iso(89));
  const total = report(w, '2026-03-02', '2026-03-02', 'UTC').totalMs;
  assert.equal(total, 178000);
  assert.equal(duration(total), '3 分钟');
});
