import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clone,
  canonical,
  uid,
  addEntry,
  mergeWorkspaces,
} from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import {
  canMergeFields,
  conflictPreview,
  conflictSnapshot,
  mergedCandidate,
  resolveConflict,
  refreshConflictCandidates,
} from '../../lib/conflict-review.ts';
function fixture() {
  const s = initialState();
  const entry = addEntry(
    s.workspace,
    {
      startedAt: '2026-09-20T01:00:00Z',
      endedAt: '2026-09-20T02:00:00Z',
      timeZone: 'UTC',
      description: 'original',
    },
    s.deviceId,
  );
  const base = clone(s.workspace),
    remote = clone(base);
  s.workspace.entries[0].description = 'local';
  remote.entries[0].description = 'remote';
  remote.entries[0].endedAt = '2026-09-20T03:00:00Z';
  const merge = mergeWorkspaces(base, s.workspace, remote);
  s.workspace = merge.workspace;
  s.conflicts = merge.conflicts;
  s.baseline = remote;
  const c = s.conflicts[0];
  return { s, c, expected: conflictSnapshot(s.conflicts, c), entry };
}
void test('field merge retains independent remote edits, previews without mutation and survives next sync', () => {
  const { s, c, expected } = fixture(),
    before = canonical(s);
  const decision = { fields: { description: 'local' } };
  const preview = conflictPreview(s, c.id, decision, expected);
  assert.equal(canonical(s), before);
  assert.equal(preview.entries[0].description, 'local');
  assert.equal(preview.entries[0].endedAt, c.remote.endedAt);
  assert.equal(resolveConflict(s, c.id, decision, expected), true);
  assert.equal(s.conflicts.length, 0);
  const merged = mergeWorkspaces(s.baseline, s.workspace, s.baseline);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.workspace.entries[0].description, 'local');
});
void test('manual note text is explicit, keeps metadata and original candidates until confirm', () => {
  const { s } = fixture();
  s.workspace.entries = [];
  s.conflicts = [];
  const base = {
    schemaVersion: 1,
    id: uid(),
    date: '2026-09-20',
    text: 'original',
    createdAt: '2026-09-20T01:00:00Z',
    updatedAt: '2026-09-20T01:00:00Z',
    createdOnDeviceId: s.deviceId,
    deletedAt: null,
  };
  const c = {
    id: 'notes:' + base.id,
    collection: 'notes',
    entityId: base.id,
    base,
    local: { ...base, text: 'local' },
    remote: { ...base, text: 'remote' },
  };
  s.workspace.manifest.requiredFeatures.push('daily-notes-v1');
  s.workspace.notes.push(clone(c.local));
  s.conflicts.push(c);
  const expected = conflictSnapshot(s.conflicts, c);
  const snapshot = canonical(c);
  const p = conflictPreview(
    s,
    c.id,
    { fields: {}, text: 'local\nremote\n合并' },
    expected,
  );
  assert.equal(p.notes[0].text, 'local\nremote\n合并');
  assert.equal(canonical(c), snapshot);
  resolveConflict(s, c.id, { fields: {}, text: p.notes[0].text }, expected);
  assert.equal(s.workspace.notes[0].id, base.id);
});
void test('stale remote or group member rejects reviewed decision without modifying any state', () => {
  const { s, c, expected } = fixture();
  c.remote.description = 'new remote';
  const before = canonical(s);
  assert.throws(
    () => resolveConflict(s, c.id, 'local', expected),
    /候选已更新/,
  );
  assert.equal(canonical(s), before);
});
void test('local changes refresh candidate and retain previous candidate instead of overwriting', () => {
  const { s, c, expected } = fixture();
  s.workspace.entries[0].description = 'new local';
  assert.equal(resolveConflict(s, c.id, 'remote', expected), false);
  assert.equal(s.workspace.entries[0].description, 'new local');
  assert.equal(s.conflicts[0].previousLocal[0].description, 'local');
  assert.equal(s.conflicts[0].local.description, 'new local');
});
void test('invalid combination cannot leave partial state; deletion conflicts require whole version', () => {
  const { s, c } = fixture();
  c.local.startedAt = '2026-09-20T04:00:00Z';
  s.workspace.entries[0].startedAt = c.local.startedAt;
  c.local.endedAt = '2026-09-20T05:00:00Z';
  s.workspace.entries[0].endedAt = c.local.endedAt;
  const expected = conflictSnapshot(s.conflicts, c),
    before = canonical(s);
  assert.throws(() =>
    resolveConflict(
      s,
      c.id,
      {
        fields: { description: 'local', startedAt: 'local', endedAt: 'remote' },
      },
      expected,
    ),
  );
  assert.equal(canonical(s), before);
  c.remote.deletedAt = '2026-09-20T06:00:00Z';
  assert.equal(canMergeFields(c), false);
  assert.throws(() => mergedCandidate(c, { fields: {} }), /整条/);
});
void test('tag delta merge preserves additions and removals; missing field decisions rejected', () => {
  const { c } = fixture();
  c.base.tagIds = ['a', 'b'];
  c.local.tagIds = ['b', 'l'];
  c.remote.tagIds = ['a', 'b', 'r'];
  assert.deepEqual(
    mergedCandidate(c, { fields: { description: 'remote' } }).tagIds,
    ['b', 'l', 'r'],
  );
  assert.throws(() => mergedCandidate(c, { fields: {} }), /请选择/);
  c.groupId = 'group';
  assert.equal(canMergeFields(c), false);
});

void test('reopening a stale review refreshes candidates without accepting or losing prior local text', () => {
  const { s, c } = fixture();
  s.workspace.entries[0].description = 'external edit';
  refreshConflictCandidates(s, c.id);
  assert.equal(c.local.description, 'external edit');
  assert.equal(c.previousLocal[0].description, 'local');
  assert.equal(s.conflicts.length, 1);
  const expected = conflictSnapshot(s.conflicts, c);
  assert.equal(resolveConflict(s, c.id, 'remote', expected), true);
  assert.equal(s.workspace.entries[0].description, 'remote');
});
