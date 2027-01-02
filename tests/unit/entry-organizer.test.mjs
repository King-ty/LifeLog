import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  uid,
  clone,
  canonical,
  validateWorkspace,
  mergeWorkspaces,
  toFiles,
  fromFiles,
} from '../../lib/core.ts';
import {
  repeatEntry,
  organizeEntries,
  undoEntryEdit,
  entryEditPreview,
} from '../../lib/entry-organizer.ts';
import { initialState } from '../../lib/local-state.ts';
import { applyConflict, backup, parseBackup } from '../../lib/browser-store.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { addProject } from '../../lib/projects.ts';
import { addTask } from '../../lib/tasks.ts';
const live = (w) => w.entries.filter((e) => !e.deletedAt);
const total = (w) =>
  live(w).reduce(
    (n, e) => n + Date.parse(e.endedAt) - Date.parse(e.startedAt),
    0,
  );
function fixture() {
  const s = initialState(),
    w = s.workspace;
  const e = addEntry(
    w,
    {
      startedAt: '2025-01-01T23:00Z',
      endedAt: '2025-01-02T01:00Z',
      timeZone: 'UTC',
      description: 'Deep work',
      categoryId: w.categories[0].id,
      tags: ['reading'],
    },
    s.deviceId,
  );
  return { s, w, e };
}
const split = (w, s, id, at = '2025-01-02T00:00Z') =>
  organizeEntries(w, s, { kind: 'split', ids: [id], at, timeZone: 'UTC' });

void test('repeat starts a fresh segment, skips past plans and unavailable links, preserves another device timer', () => {
  const { s, w, e } = fixture();
  const project = addProject(w, { name: 'Paper' }, s.deviceId);
  const task = addTask(
    w,
    { title: 'Draft', projectId: project.id },
    s.deviceId,
  );
  e.taskId = task.id;
  e.projectId = project.id;
  addEntry(
    w,
    { startedAt: '2025-01-01T23:00Z', endedAt: null, timeZone: 'UTC' },
    uid(),
  );
  const first = repeatEntry(
    w,
    e.id,
    s.deviceId,
    'Asia/Shanghai',
    '2025-02-01T00:00Z',
  );
  assert.equal(first.projectId, project.id);
  assert.equal(first.taskId, task.id);
  assert.equal(first.planId, null);
  assert.equal(first.endedAt, null);
  assert.equal(e.endedAt, '2025-01-02T01:00Z');
  assert.deepEqual(first.tagIds, e.tagIds);
  assert.notEqual(repeatEntry(w, e.id, s.deviceId, 'UTC').id, e.id);
  first.endedAt = '2025-02-01T01:00Z';
  first.endTimeZone = 'Asia/Shanghai';
  task.completedAt = project.archivedAt = new Date().toISOString();
  const next = repeatEntry(w, e.id, s.deviceId, 'UTC');
  assert.equal(next.projectId, null);
  assert.equal(next.taskId, null);
  assert.equal(live(w).filter((e) => !e.endedAt).length, 3);
});
void test('split preserves endpoints, total duration, metadata and tombstones; native reopen can undo', async () => {
  const { s, w, e } = fixture();
  const before = clone(e);
  e.extensions.custom = { text: 'kept' };
  const pieces = await split(w, s, e.id);
  assert.equal(pieces.length, 2);
  assert.equal(total(w), 7200000);
  assert.equal(pieces[0].endedAt, pieces[1].startedAt);
  assert.deepEqual(pieces[1].extensions.custom, { text: 'kept' });
  assert.ok(w.entries.find((x) => x.id === e.id).deletedAt);
  const ordered = (workspace) => ({
    ...workspace,
    entries: [...workspace.entries].sort((a, b) => a.id.localeCompare(b.id)),
  });
  assert.deepEqual(ordered(fromFiles(toFiles(w))), ordered(w));
  const encoded = encodeDesktopState(s, null),
    reopened = decodeDesktopState(
      { ...encoded, version: '1', path: '/test' },
      initialState,
    );
  await undoEntryEdit(reopened.workspace, reopened);
  assert.equal(live(reopened.workspace).length, 1);
  assert.equal(live(reopened.workspace)[0].id, before.id);
  assert.equal(total(reopened.workspace), 7200000);
  assert.equal(reopened.workspace.entries.length, 3);
  assert.equal(reopened.entryUndo, null);
});
void test('split rejects endpoints, running records, stale UI and conflicts without mutation', async () => {
  const { s, w, e } = fixture();
  const before = canonical(w);
  for (const at of [e.startedAt, e.endedAt, 'invalid'])
    await assert.rejects(() => split(w, s, e.id, at));
  assert.equal(canonical(w), before);
  await assert.rejects(
    () =>
      organizeEntries(
        w,
        s,
        {
          kind: 'split',
          ids: [e.id],
          at: '2025-01-02T00:00Z',
          timeZone: 'UTC',
        },
        [{ ...e, description: 'stale' }],
      ),
    /已变化/,
  );
  s.conflicts = [{ collection: 'entries', entityId: e.id }];
  await assert.rejects(() => split(w, s, e.id), /冲突/);
  s.conflicts = [];
  e.endedAt = null;
  await assert.rejects(() => split(w, s, e.id), /已结束/);
});
void test('DST split and merge use absolute instants and retain endpoint time zones', async () => {
  const s = initialState(),
    w = s.workspace,
    e = addEntry(
      w,
      {
        startedAt: '2025-03-09T01:30:00-05:00',
        endedAt: '2025-03-09T03:30:00-04:00',
        timeZone: 'America/New_York',
      },
      s.deviceId,
    );
  const parts = await organizeEntries(w, s, {
    kind: 'split',
    ids: [e.id],
    at: '2025-03-09T07:00:00Z',
    timeZone: 'America/New_York',
  });
  const merged = await organizeEntries(w, s, {
    kind: 'merge',
    ids: parts.map((e) => e.id),
  });
  assert.equal(total(w), 3600000);
  assert.equal(merged[0].startedAt, e.startedAt);
  assert.equal(merged[0].endedAt, e.endedAt);
  validateWorkspace(w);
  await undoEntryEdit(w, s);
  assert.equal(live(w).length, 2);
  assert.equal(total(w), 3600000);
});
void test('merge refuses gaps, overlaps and differing links or metadata without silently adding time', async () => {
  const { s, w, e } = fixture();
  const parts = await split(w, s, e.id);
  for (const patch of [
    { startedAt: '2025-01-02T00:01Z' },
    { startedAt: '2025-01-01T23:59Z' },
    { description: 'Other' },
    { categoryId: null },
    { extensions: { custom: 'different' } },
  ]) {
    const copy = clone(w),
      row = copy.entries.find((x) => x.id === parts[1].id);
    Object.assign(row, patch);
    const before = canonical(copy);
    await assert.rejects(() =>
      organizeEntries(copy, s, { kind: 'merge', ids: parts.map((x) => x.id) }),
    );
    assert.equal(canonical(copy), before);
  }
});
void test('bulk category/tag add, remove, replace and undo never change times and guard later edits', async () => {
  const { s, w, e } = fixture();
  await organizeEntries(w, s, {
    kind: 'bulk',
    ids: [e.id],
    categoryId: null,
    tags: { mode: 'add', names: ['focus'] },
  });
  assert.equal(total(w), 7200000);
  assert.equal(live(w)[0].tagIds.length, 2);
  assert.equal(
    w.manifest.requiredFeatures.includes('entry-organization-v1'),
    false,
  );
  const restored = JSON.parse(JSON.stringify(s));
  await undoEntryEdit(restored.workspace, restored);
  assert.equal(live(restored.workspace)[0].categoryId, e.categoryId);
  assert.equal(live(restored.workspace)[0].tagIds.length, 1);
  await organizeEntries(w, s, {
    kind: 'bulk',
    ids: [e.id],
    tags: { mode: 'remove', names: ['reading'] },
  });
  assert.equal(live(w)[0].tagIds.length, 1);
  await organizeEntries(w, s, {
    kind: 'bulk',
    ids: [e.id],
    tags: { mode: 'replace', names: [] },
  });
  assert.equal(live(w)[0].tagIds.length, 0);
  live(w)[0].description = 'Changed after edit';
  await assert.rejects(() => undoEntryEdit(w, s), /已有修改/);
  assert.equal(live(w)[0].description, 'Changed after edit');
});
void test('selection limits and invalid bulk input do not leave partial tag changes', async () => {
  const { s, w, e } = fixture();
  const before = canonical(w);
  for (const req of [
    { kind: 'bulk', ids: [] },
    { kind: 'bulk', ids: [e.id, e.id] },
    { kind: 'bulk', ids: [e.id], tags: { mode: 'bad', names: ['new'] } },
    { kind: 'bulk', ids: [e.id], categoryId: 'missing' },
  ])
    await assert.rejects(() => organizeEntries(w, s, req));
  assert.equal(canonical(w), before);
  await assert.rejects(() =>
    entryEditPreview(w, { kind: 'bulk', ids: [e.id] }),
  );
});
void test('concurrent splits form one persisted conflict group and either choice preserves exactly one timeline', async () => {
  for (const choice of ['local', 'remote']) {
    const { w: base, e } = fixture(),
      local = clone(base),
      remote = clone(base),
      ls = initialState(),
      rs = initialState();
    await split(local, ls, e.id, '2025-01-01T23:30Z');
    await split(remote, rs, e.id, '2025-01-02T00:30Z');
    const merged = mergeWorkspaces(base, local, remote);
    assert.equal(merged.conflicts.length, 5);
    assert.equal(new Set(merged.conflicts.map((c) => c.groupId)).size, 1);
    const s = {
      ...initialState(),
      workspace: merged.workspace,
      conflicts: merged.conflicts,
    };
    const saved = parseBackup(backup(s));
    s.workspace = saved.workspace;
    s.conflicts = saved.recovery.conflicts;
    assert.equal(applyConflict(s, s.conflicts[0].id, choice), true);
    assert.equal(s.conflicts.length, 0);
    assert.equal(live(s.workspace).length, 2);
    assert.equal(total(s.workspace), 7200000);
    const expected = choice === 'local' ? local : remote;
    assert.deepEqual(
      live(s.workspace)
        .map((e) => e.id)
        .sort(),
      live(expected)
        .map((e) => e.id)
        .sort(),
    );
    const again = mergeWorkspaces(remote, s.workspace, remote);
    assert.equal(again.conflicts.length, 0);
    assert.equal(total(again.workspace), 7200000);
  }
});
void test('split versus ordinary edit resolves the whole source/output group', async () => {
  const { w: base, e } = fixture(),
    local = clone(base),
    remote = clone(base);
  await split(local, initialState(), e.id);
  remote.entries[0].description = 'Remote correction';
  const merged = mergeWorkspaces(base, local, remote),
    s = {
      ...initialState(),
      workspace: merged.workspace,
      conflicts: merged.conflicts,
    };
  assert.equal(s.conflicts.length, 3);
  applyConflict(s, s.conflicts[0].id, 'remote');
  assert.equal(live(s.workspace).length, 1);
  assert.equal(live(s.workspace)[0].description, 'Remote correction');
  assert.equal(total(s.workspace), 7200000);
});
void test('undo versus editing a resulting piece is grouped, and changed candidates require another review', async () => {
  const { s, w, e } = fixture();
  await split(w, s, e.id);
  const base = clone(w),
    remote = clone(w);
  live(remote)[0].description = 'New remote text';
  await undoEntryEdit(w, s);
  const merged = mergeWorkspaces(base, w, remote);
  s.workspace = merged.workspace;
  s.conflicts = merged.conflicts;
  assert.equal(s.conflicts.length, 3);
  const c = s.conflicts[0];
  s.workspace.entries.find((e) => e.id === c.entityId).description =
    'New local text';
  assert.equal(applyConflict(s, c.id, 'remote'), false);
  assert.equal(s.conflicts.length, 3);
  assert.equal(applyConflict(s, c.id, 'remote'), true);
  assert.equal(total(s.workspace), 7200000);
  assert.equal(live(s.workspace).length, 2);
});
void test('independent splits merge without conflicts; structural metadata requires the new capability', async () => {
  const { w: base, e } = fixture();
  const other = addEntry(
    base,
    {
      startedAt: '2025-01-03T00:00Z',
      endedAt: '2025-01-03T02:00Z',
      timeZone: 'UTC',
    },
    uid(),
  );
  const local = clone(base),
    remote = clone(base);
  await split(local, initialState(), e.id);
  await split(remote, initialState(), other.id, '2025-01-03T01:00Z');
  const result = mergeWorkspaces(base, local, remote);
  assert.equal(result.conflicts.length, 0);
  assert.equal(total(result.workspace), 14400000);
  assert.equal(live(result.workspace).length, 4);
  result.workspace.manifest.requiredFeatures =
    result.workspace.manifest.requiredFeatures.filter(
      (f) => f !== 'entry-organization-v1',
    );
  assert.throws(() => validateWorkspace(result.workspace), /能力声明/);
});

void test('bulk pages stamp unchanged siblings only if some page changes', async () => {
  const { s, w, e } = fixture();
  const tags = Array.from({ length: 330 }, (_, i) => ({
    id: uid(),
    name: 'tag' + i,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  }));
  w.tags.push(...tags);
  e.tagIds = tags.map((t) => t.id).sort();
  w.entries = Array.from({ length: 100 }, () => ({ ...clone(e), id: uid() }));
  const ids = w.entries.map((row) => row.id);
  const request = {
    kind: 'bulk',
    ids,
    tags: { mode: 'add', names: [tags[0].name] },
  };
  const previous = clone(w.entries);
  await assert.rejects(organizeEntries(w, s, request), {
    code: 'entryEdit.noChange',
  });
  assert.deepEqual(w.entries, previous);
  w.entries.at(-1).tagIds = [];
  await organizeEntries(w, s, request);
  assert.deepEqual(w.entries.at(-1).tagIds, [tags[0].id]);
  assert.equal(new Set(w.entries.map((row) => row.updatedAt)).size, 1);
});
