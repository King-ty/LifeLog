import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clone,
  uid,
  duration,
  report,
  updateEntry,
  toFiles,
  fromFiles,
} from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import { applyQuickAction } from '../../lib/quick-actions.ts';
import { undoEntryEdit } from '../../lib/entry-organizer.ts';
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
void test('parallel timers across devices, stale explicit targets, rollback and undo stay scoped', () => {
  const s = initialState(),
    a = begin(s),
    b = begin(s, 'Music');
  const other = clone(s);
  other.deviceId = uid();
  const c = begin(other, 'Train'),
    d = begin(other, 'Podcast');
  const w = other.workspace;
  assert.equal(w.entries.filter((e) => !e.endedAt).length, 4);
  const initial = clone(w);
  assert.throws(() => begin(other, 'Rejected', 1, a.id), {
    code: 'timer.short',
  });
  assert.deepEqual(w, initial);
  const op = begin(other, 'Work', 75, a.id);
  const after = clone(w);
  assert.equal(applyQuickAction(w, other, op).changed, false);
  assert.throws(() => begin(other, 'Stale', 76, a.id), { code: 'timer.stale' });
  assert.deepEqual(w, after);
  assert.equal(w.entries.find((e) => e.id === a.id).endedAt, iso(75));
  stop(other, c.id, 92);
  undoEntryEdit(w, other);
  assert.deepEqual(
    new Set(
      w.entries.filter((e) => !e.deletedAt && !e.endedAt).map((e) => e.id),
    ),
    new Set([a.id, b.id, d.id]),
  );
  assert.ok(w.entries.find((e) => e.id === op.id).deletedAt);
  const second = begin(other, 'Meet', 109, b.id);
  updateEntry(w, second.id, { description: 'Changed on another device' });
  assert.throws(() => undoEntryEdit(w, other), {
    code: 'entryEdit.undoChanged',
  });
  assert.equal(
    w.entries.find((e) => e.id === second.id).description,
    'Changed on another device',
  );
});
