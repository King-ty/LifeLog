import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clone,
  uid,
  mergeWorkspaces,
  duration,
  report,
  updateEntry,
  toFiles,
  fromFiles,
  canonical,
} from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import { applyQuickAction } from '../../lib/quick-actions.ts';
import { undoEntryEdit } from '../../lib/entry-organizer.ts';
import { concurrentSwitches } from '../../lib/timer-origin.ts';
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
void test('parallel timers across devices, stale explicit targets, rollback and undo stay scoped', async () => {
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
  await undoEntryEdit(w, other);
  assert.deepEqual(
    new Set(
      w.entries.filter((e) => !e.deletedAt && !e.endedAt).map((e) => e.id),
    ),
    new Set([a.id, b.id, d.id]),
  );
  assert.ok(w.entries.find((e) => e.id === op.id).deletedAt);
  const second = begin(other, 'Meet', 109, b.id);
  updateEntry(w, second.id, { description: 'Changed on another device' });
  await assert.rejects(() => undoEntryEdit(w, other), {
    code: 'entryEdit.undoChanged',
  });
  assert.equal(
    w.entries.find((e) => e.id === second.id).description,
    'Changed on another device',
  );
});
for (const delta of [0, 59, 60, 61])
  void test(
    'duplicate stop from two devices with ' +
      delta +
      's difference is symmetric',
    () => {
      const s = initialState(),
        a = begin(s),
        l = clone(s),
        r = clone(s);
      r.deviceId = uid();
      stop(l, a.id, 300);
      stop(r, a.id, 300 + delta);
      const merge = (x, y) =>
        mergeWorkspaces(s.workspace, x.workspace, y.workspace);
      const forward = merge(l, r),
        backward = merge(r, l);
      for (const result of [forward, backward]) {
        assert.equal(result.conflicts.length, Number(delta > 60));
        if (delta <= 60)
          assert.equal(result.workspace.entries[0].endedAt, iso(300));
      }
      if (delta <= 60)
        assert.equal(
          canonical(forward.workspace),
          canonical(backward.workspace),
        );
      updateEntry(r.workspace, a.id, { endedAt: iso(301) });
      assert.equal(
        merge(l, r).conflicts.length,
        1,
        'manual correction has no duplicate-stop evidence',
      );
    },
  );

void test('stop tolerance never hides a description conflict or deletion, independent edits survive the earlier stop', () => {
  const s = initialState(),
    a = begin(s),
    l = clone(s),
    r = clone(s);
  r.deviceId = uid();
  stop(l, a.id, 301);
  stop(r, a.id, 360);
  const merge = () => mergeWorkspaces(s.workspace, l.workspace, r.workspace);
  updateEntry(r.workspace, a.id, { description: 'extra context' });
  const independent = merge();
  assert.equal(independent.conflicts.length, 0);
  assert.equal(independent.workspace.entries[0].description, 'extra context');
  assert.equal(independent.workspace.entries[0].endedAt, iso(301));
  updateEntry(l.workspace, a.id, { description: 'different context' });
  assert.equal(merge().conflicts.length, 1);
  updateEntry(r.workspace, a.id, { deletedAt: iso(375) });
  assert.equal(merge().conflicts.length, 1);
});

void test('two switches preserve both successors, flag the common source once and merge repeated downloads', () => {
  const s = initialState(),
    a = begin(s),
    l = clone(s),
    r = clone(s);
  r.deviceId = uid();
  const work = begin(l, 'Work', 95, a.id),
    meet = begin(r, 'Meet', 110, a.id);
  const merged = mergeWorkspaces(s.workspace, l.workspace, r.workspace);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.workspace.entries.length, 3);
  const groups = concurrentSwitches(merged.workspace.entries);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].source, a.id);
  assert.deepEqual(
    new Set(groups[0].items.map((e) => e.id)),
    new Set([work.id, meet.id]),
  );
  const again = mergeWorkspaces(r.workspace, merged.workspace, r.workspace);
  assert.equal(again.workspace.entries.length, 3);
  assert.equal(
    concurrentSwitches(again.workspace.entries)[0].key,
    groups[0].key,
  );
  const parallel = clone(s);
  begin(parallel, 'Commute');
  assert.deepEqual(concurrentSwitches(parallel.workspace.entries), []);
});
