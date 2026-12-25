import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  createWorkspace,
  updateEntry,
  validateWorkspace,
} from '../../lib/core.ts';
import {
  applyRunningDraft,
  createRunningDraft,
  discardRunningEntry,
  reconcileRunningDraft,
  stopRunningEntry,
} from '../../lib/running-draft.ts';

const device = 'device-draft-1';

function runningWorkspace() {
  const w = createWorkspace();
  const entry = addEntry(
    w,
    {
      startedAt: '2026-09-01T09:00:00.000Z',
      endedAt: null,
      timeZone: 'UTC',
      source: 'timer',
    },
    device,
  );
  return { w, entry };
}

const fields = {
  text: '写周报',
  categoryId: 'none',
  projectId: 'none',
  tags: '专注, 工作',
};

void test('running draft applies text, tags and keeps the workspace valid', () => {
  const { w, entry } = runningWorkspace();
  const draft = createRunningDraft(entry, fields, 1);
  const saved = applyRunningDraft(w, draft);
  assert.equal(saved.description, '写周报');
  assert.equal(saved.categoryId, null);
  assert.equal(saved.tagIds.length, 2);
  const byName = (a, b) => String(a).localeCompare(String(b));
  assert.deepEqual(
    saved.tagIds
      .map((id) => w.tags.find((t) => t.id === id)?.name)
      .sort(byName),
    ['专注', '工作'].sort(byName),
  );
  validateWorkspace(w);
});

void test('running draft refuses to overwrite an entry that already ended elsewhere', () => {
  const { w, entry } = runningWorkspace();
  const draft = createRunningDraft(entry, fields, 1);
  updateEntry(w, entry.id, {
    endedAt: '2026-09-01T09:30:00.000Z',
    endTimeZone: 'UTC',
  });
  assert.throws(() => applyRunningDraft(w, draft), /已在其他位置结束/);
  assert.equal(w.entries.find((e) => e.id === entry.id)?.description, '');
});

void test('running draft refuses to overwrite a concurrent edit', () => {
  const { w, entry } = runningWorkspace();
  const draft = createRunningDraft(entry, fields, 1);
  updateEntry(w, entry.id, { description: '另一台设备改的内容' });
  assert.throws(() => applyRunningDraft(w, draft), /已在其他位置修改/);
  assert.equal(
    w.entries.find((e) => e.id === entry.id)?.description,
    '另一台设备改的内容',
  );
});

void test('discarding a short running entry tombstones it and refuses an ended one', () => {
  const { w, entry } = runningWorkspace();
  const deletedAt = '2026-09-01T09:00:30.000Z';
  const discarded = discardRunningEntry(w, entry.id, deletedAt);
  assert.equal(discarded.deletedAt, deletedAt);
  validateWorkspace(w);

  const second = runningWorkspace();
  updateEntry(second.w, second.entry.id, {
    endedAt: '2026-09-01T09:10:00.000Z',
    endTimeZone: 'UTC',
  });
  assert.throws(
    () => discardRunningEntry(second.w, second.entry.id, deletedAt),
    /已在其他位置结束或删除/,
  );
});

void test('stopping a timer commits the pending draft together with the end time', () => {
  const { w, entry } = runningWorkspace();
  const categoryId = w.categories[0].id;
  const draft = createRunningDraft(entry, { ...fields, categoryId }, 1);
  const stopped = stopRunningEntry(w, entry.id, {
    endedAt: '2026-09-01T10:00:00.000Z',
    endTimeZone: 'Asia/Shanghai',
    draft,
  });
  assert.equal(stopped.endedAt, '2026-09-01T10:00:00.000Z');
  assert.equal(stopped.endTimeZone, 'Asia/Shanghai');
  assert.equal(stopped.description, '写周报');
  assert.equal(stopped.categoryId, categoryId);
  assert.equal(stopped.tagIds.length, 2);
  validateWorkspace(w);
});

void test('stopping rejects a stale draft and ignores a draft for another entry', () => {
  const stale = runningWorkspace();
  const staleDraft = createRunningDraft(stale.entry, fields, 1);
  updateEntry(stale.w, stale.entry.id, { description: '远端改动' });
  assert.throws(
    () =>
      stopRunningEntry(stale.w, stale.entry.id, {
        endedAt: '2026-09-01T10:00:00.000Z',
        endTimeZone: 'UTC',
        draft: staleDraft,
      }),
    /已在其他位置修改/,
  );
  assert.equal(
    stale.w.entries.find((e) => e.id === stale.entry.id)?.endedAt,
    null,
  );

  const other = runningWorkspace();
  const foreignDraft = createRunningDraft(
    { ...other.entry, id: 'someone-else' },
    fields,
    1,
  );
  const stopped = stopRunningEntry(other.w, other.entry.id, {
    endedAt: '2026-09-01T10:00:00.000Z',
    endTimeZone: 'UTC',
    draft: foreignDraft,
  });
  assert.equal(stopped.endedAt, '2026-09-01T10:00:00.000Z');
  assert.equal(stopped.description, '');
});

void test('reconciling after a save clears a finished draft and advances the baseline of a newer one', () => {
  const { w, entry } = runningWorkspace();
  const savedDraft = createRunningDraft(entry, fields, 1);
  const savedEntry = applyRunningDraft(w, savedDraft);

  assert.equal(reconcileRunningDraft(savedDraft, savedDraft, savedEntry), null);
  assert.equal(reconcileRunningDraft(null, savedDraft, savedEntry), null);

  const newer = createRunningDraft(entry, { ...fields, text: '继续写' }, 2);
  const advanced = reconcileRunningDraft(newer, savedDraft, savedEntry);
  assert.equal(advanced?.version, 2);
  assert.equal(advanced?.text, '继续写');
  assert.equal(advanced?.expected.description, '写周报');

  // A draft whose baseline already moved on must not silently adopt the saved
  // entry; keeping the old baseline makes the next save fail loudly instead.
  const rebased = createRunningDraft(
    savedEntry,
    { ...fields, text: '继续写' },
    3,
  );
  const kept = reconcileRunningDraft(rebased, savedDraft, {
    ...savedEntry,
    description: '远端改动',
  });
  assert.equal(kept?.expected.description, '写周报');
});
