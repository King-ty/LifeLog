import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  validateWorkspace,
  toFiles,
  fromFiles,
  mergeWorkspaces,
  workspaceFingerprint,
  clone,
  uid,
  dateKey,
  systemZone,
} from '../../lib/core.ts';
import { addNote, updateNote, listNotes, notesText } from '../../lib/notes.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';
import {
  backup,
  parseBackup,
  initialState,
  applyConflict,
} from '../../lib/browser-store.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { demoWorkspace } from '../../lib/demo.ts';
import { taskList, taskStats } from '../../lib/tasks.ts';

void test('notes preserve plain text, dates, portable files, complete backup and desktop storage', () => {
  const legacy = createWorkspace();
  delete legacy.notes;
  const w = validateWorkspace(clone(legacy));
  assert.deepEqual(w.notes, []);
  assert.equal(workspaceFingerprint(w), workspaceFingerprint(legacy));
  assert.ok(!w.manifest.requiredFeatures.includes('daily-notes-v1'));
  const text = '  想法：\n# 只是一段文字\n<script>无须执行</script>\n\n';
  const note = addNote(w, '2026-09-15', text, uid());
  assert.equal(note.text, text);
  assert.equal(w.manifest.requiredFeatures.includes('daily-notes-v1'), true);
  const files = toFiles(w);
  assert.ok(files['notes/' + note.id + '.json']);
  assert.deepEqual(fromFiles(files), w);
  const state = { ...initialState(), workspace: w };
  assert.deepEqual(parseBackup(backup(state)).workspace, w);
  const encoded = encodeDesktopState(state, null);
  assert.deepEqual(
    decodeDesktopState(
      { ...encoded, version: 'v1', path: '/synthetic' },
      initialState,
    ).workspace,
    w,
  );
  assert.equal(notesText([note]), '2026-09-15\n' + text + '\n');
  assert.throws(() => addNote(w, '2026-02-30', '文字', uid()), /格式无效/);
  assert.throws(() => addNote(w, '2026-09-15', '\n  ', uid()), /格式无效/);
  const ungated = clone(w);
  ungated.manifest.requiredFeatures = ['entries-v1', 'taxonomy-v1'];
  assert.throws(() => validateWorkspace(ungated), /能力声明/);
});

void test('same-day additions from different devices merge by ID; concurrent text changes retain both candidates', () => {
  const base = createWorkspace();
  const original = addNote(base, '2026-09-15', '原文', uid());
  const local = clone(base),
    remote = clone(base);
  addNote(local, '2026-09-15', '同样的文字', uid());
  addNote(remote, '2026-09-15', '同样的文字', uid());
  const merged = mergeWorkspaces(base, local, remote);
  assert.equal(merged.workspace.notes.length, 3);
  assert.equal(merged.conflicts.length, 0);
  updateNote(local, original.id, { text: '设备 A 修改' });
  updateNote(remote, original.id, { text: '设备 B 修改' });
  const conflict = mergeWorkspaces(base, local, remote);
  assert.equal(conflict.conflicts[0].collection, 'notes');
  const state = {
    ...initialState(),
    workspace: conflict.workspace,
    conflicts: conflict.conflicts,
  };
  const saved = parseBackup(backup(state));
  assert.equal(saved.recovery.conflicts[0].local.text, '设备 A 修改');
  assert.equal(saved.recovery.conflicts[0].remote.text, '设备 B 修改');
  applyConflict(state, state.conflicts[0].id, 'remote');
  assert.equal(
    state.workspace.notes.find((n) => n.id === original.id).text,
    '设备 B 修改',
  );
  updateNote(local, original.id, { deletedAt: new Date().toISOString() });
  assert.equal(mergeWorkspaces(base, local, remote).conflicts.length, 1);
  remote.notes = [];
  assert.throws(() => mergeWorkspaces(base, local, remote), /手工移除/);
});

void test('notes join fresh workspaces, support search and soft deletion, and keep assigned dates when traveling', () => {
  const a = createWorkspace(),
    b = createWorkspace();
  const note = addNote(a, '2026-09-15', 'Reading 随手记\n保留换行', uid());
  addNote(b, '2026-09-14', '另一条', uid());
  const w = joinWorkspace(a, b).workspace;
  assert.equal(w.notes.length, 2);
  assert.equal(listNotes(w, { search: 'READING' })[0].id, note.id);
  assert.equal(listNotes(w, { date: '2026-09-15' }).length, 1);
  w.preferences.fixedTimeZone = 'America/Los_Angeles';
  assert.equal(w.notes.find((n) => n.id === note.id).date, '2026-09-15');
  updateNote(w, note.id, { deletedAt: new Date().toISOString() });
  assert.equal(listNotes(w).length, 1);
  assert.equal(listNotes(w, { deleted: true })[0].id, note.id);
  updateNote(w, note.id, { deletedAt: null, date: '2026-09-13' });
  assert.equal(listNotes(w).at(-1).id, note.id);
});

void test('demo contains scheduled, completed and inbox tasks with real linked effort, plus daily notes', () => {
  const w = demoWorkspace();
  validateWorkspace(w);
  const today = dateKey(Date.now(), systemZone());
  for (const view of ['today', 'upcoming', 'inbox', 'completed'])
    assert.ok(taskList(w, view, today).length > 0, view);
  assert.ok(w.tasks.some((t) => taskStats(w, t.id).sessions >= 2));
  assert.ok(listNotes(w, { date: today }).length >= 2);
  assert.ok(listNotes(w).some((n) => n.date < today));
  const other = demoWorkspace();
  assert.notEqual(other.manifest.workspaceId, w.manifest.workspaceId);
  assert.deepEqual(createWorkspace().notes, []);
});

void test('daily note commands keep unrestricted body text off the bridge and commit only accepted metadata', async () => {
  const { setActionEngine } = await import('../../lib/action-engine.ts');
  const { exchange } = await import('../../scripts/test-core.mjs');
  const w = createWorkspace(),
    text = 'synthetic body'.repeat(90000),
    device = uid();
  let refuse = false;
  const calls = [];
  const previous = setActionEngine((raw) => {
    assert.ok(raw.length < 1024);
    const cmd = JSON.parse(raw);
    calls.push(cmd.op);
    assert.equal(raw.includes('synthetic body'), false);
    return refuse ? null : exchange(raw);
  });
  try {
    const row = addNote(w, '2026-06-30', text, device);
    assert.equal(row.text, text);
    const changed = updateNote(w, row.id, { date: '2026-07-01' });
    assert.equal(changed.text, text);
    assert.equal(changed.createdAt, row.createdAt);
    assert.equal(changed.createdOnDeviceId, device);
    assert.deepEqual(calls, ['catalogCreate', 'catalogEdit']);
    const before = clone(w);
    refuse = true;
    assert.throws(
      () => updateNote(w, row.id, { deletedAt: new Date().toISOString() }),
      { code: 'storage.journal' },
    );
    assert.throws(() => addNote(w, '2026-07-01', 'synthetic body', device), {
      code: 'storage.journal',
    });
    assert.deepEqual(w, before);
  } finally {
    setActionEngine(previous);
  }
});
