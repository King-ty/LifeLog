import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  addEntry,
  updateEntry,
  clone,
  validateWorkspace,
  mergeWorkspaces,
  toFiles,
  fromFiles,
  report,
  dateKey,
  workspaceFingerprint,
  uid,
  csv,
} from '../../lib/core.ts';
import {
  addTask,
  updateTask,
  recordTask,
  taskList,
  taskStats,
} from '../../lib/tasks.ts';
import { joinWorkspace } from '../../lib/join-workspace.ts';
import {
  initialState,
  backup,
  parseBackup,
  applyConflict,
} from '../../lib/browser-store.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
} from '../../lib/desktop-state.ts';
const slot = {
  startedAt: '2025-01-01T09:00:00Z',
  endedAt: '2025-01-01T09:40:00Z',
  timeZone: 'UTC',
};
void test('old workspaces migrate without enabling tasks; task files, feature gate, backup and desktop roundtrip retain associations', () => {
  const legacy = createWorkspace();
  delete legacy.tasks;
  const normalized = validateWorkspace(clone(legacy));
  assert.deepEqual(normalized.tasks, []);
  assert.equal(workspaceFingerprint(legacy), workspaceFingerprint(normalized));
  assert.ok(!normalized.manifest.requiredFeatures.includes('tasks-v1'));
  const t = addTask(normalized, { title: '设计', estimateMinutes: 90 }, uid());
  recordTask(normalized, t.id, slot, uid());
  const files = toFiles(normalized);
  assert.ok(files['tasks/' + t.id + '.json']);
  assert.deepEqual(fromFiles(files), normalized);
  const state = { ...initialState(), workspace: normalized };
  assert.deepEqual(parseBackup(backup(state)).workspace, normalized);
  const encoded = encodeDesktopState(state, null);
  const decoded = decodeDesktopState(
    { ...encoded, version: 'v1', path: '/synthetic' },
    initialState,
  );
  assert.deepEqual(decoded.workspace, normalized);
  const ungated = clone(normalized);
  ungated.manifest.requiredFeatures = ['entries-v1', 'taxonomy-v1'];
  assert.throws(() => validateWorkspace(ungated), /能力声明/);
  const future = clone(normalized);
  future.manifest.requiredFeatures.push('future-task-rules-v2');
  assert.throws(() => validateWorkspace(future), /升级客户端/);
  const missing = clone(normalized);
  missing.tasks = [];
  assert.throws(() => validateWorkspace(missing), /不存在的任务/);
});
void test('multiple sessions accumulate, task edits/completion/deletion never rewrite actual records, free recording remains available', () => {
  const w = createWorkspace(),
    device = uid();
  const t = addTask(
    w,
    {
      title: '文档',
      estimateMinutes: 90,
      plannedDate: '2025-01-01',
      categoryId: w.categories[0].id,
      tags: ['设计'],
    },
    device,
  );
  const first = recordTask(w, t.id, slot, device);
  assert.equal(first.description, '文档');
  assert.equal(first.categoryId, t.categoryId);
  assert.deepEqual(first.tagIds, t.tagIds);
  recordTask(
    w,
    t.id,
    {
      ...slot,
      startedAt: '2025-01-02T09:00:00Z',
      endedAt: '2025-01-02T09:35:00Z',
    },
    device,
  );
  const before = clone(w.entries);
  updateTask(w, t.id, {
    title: '改名',
    plannedDate: '2030-01-01',
    estimateMinutes: 100,
    completedAt: '2025-01-03T00:00:00Z',
    deletedAt: '2025-01-04T00:00:00Z',
  });
  assert.deepEqual(w.entries, before);
  assert.equal(taskStats(w, t.id).actualMs, 75 * 60000);
  assert.equal(
    report(w, '2025-01-01', '2025-01-01', 'UTC').tasks[0].totalMs,
    40 * 60000,
  );
  assert.throws(() => recordTask(w, t.id, slot, device), /已删除/);
  updateTask(w, t.id, { deletedAt: null });
  assert.throws(
    () => recordTask(w, t.id, { ...slot, endedAt: null }, device),
    /重新打开/,
  );
  updateTask(w, t.id, { completedAt: null });
  const running = recordTask(w, t.id, { ...slot, endedAt: null }, device);
  updateTask(w, t.id, { completedAt: new Date().toISOString() });
  assert.equal(w.entries.find((e) => e.id === running.id).endedAt, null);
  assert.equal(taskStats(w, t.id).actualMs, 75 * 60000);
  assert.equal(taskStats(w, t.id, Date.now(), [first.id]).actualMs, 35 * 60000);
  updateEntry(w, first.id, { taskId: null });
  assert.equal(taskStats(w, t.id).actualMs, 35 * 60000);
  assert.equal(addEntry(w, slot, uid()).taskId, null);
  assert.ok(csv(w).includes('任务ID'));
});
void test('today includes overdue plans and deadlines, dates remain calendar dates when traveling, validation rejects impossible values', () => {
  const w = createWorkspace(),
    d = uid();
  const overdue = addTask(w, { title: '往日', plannedDate: '2025-01-01' }, d);
  const due = addTask(w, { title: '到期', deadlineDate: '2025-01-02' }, d);
  const future = addTask(w, { title: '未来', plannedDate: '2025-01-03' }, d);
  const inbox = addTask(w, { title: '灵感' }, d);
  assert.deepEqual(
    new Set(taskList(w, 'today', '2025-01-02').map((t) => t.id)),
    new Set([overdue.id, due.id]),
  );
  assert.ok(taskList(w, 'inbox', '2025-01-02').some((t) => t.id === inbox.id));
  const instant = '2025-01-02T17:00:00Z';
  assert.ok(
    taskList(w, 'today', dateKey(instant, 'Asia/Shanghai')).some(
      (t) => t.id === future.id,
    ),
  );
  assert.ok(
    !taskList(w, 'today', dateKey(instant, 'America/Los_Angeles')).some(
      (t) => t.id === future.id,
    ),
  );
  assert.equal(future.plannedDate, '2025-01-03');
  for (const patch of [
    { plannedDate: '2025-02-30' },
    { deadlineDate: 'invalid' },
    { estimateMinutes: -1 },
    { estimateMinutes: 1.5 },
    { title: ' ' },
  ])
    assert.throws(() => updateTask(w, future.id, patch));
});
void test('task merge combines independent changes but keeps same-field conflicts and deletion conflicts recoverable', () => {
  const base = createWorkspace(),
    t = addTask(base, { title: '原始' }, uid());
  const local = clone(base),
    remote = clone(base);
  updateTask(local, t.id, { notes: '本地说明' });
  updateTask(remote, t.id, { plannedDate: '2025-01-03' });
  const combined = mergeWorkspaces(base, local, remote);
  assert.equal(combined.conflicts.length, 0);
  assert.equal(combined.workspace.tasks[0].notes, '本地说明');
  assert.equal(combined.workspace.tasks[0].plannedDate, '2025-01-03');
  updateTask(local, t.id, { title: '本地' });
  updateTask(remote, t.id, { title: '远端' });
  const conflict = mergeWorkspaces(base, local, remote);
  assert.equal(conflict.conflicts[0].collection, 'tasks');
  const state = {
    ...initialState(),
    workspace: conflict.workspace,
    conflicts: conflict.conflicts,
  };
  const restored = parseBackup(backup(state));
  assert.equal(restored.recovery.conflicts[0].remote.title, '远端');
  applyConflict(state, state.conflicts[0].id, 'remote');
  assert.equal(state.workspace.tasks[0].title, '远端');
  updateTask(local, t.id, { deletedAt: new Date().toISOString() });
  assert.equal(mergeWorkspaces(base, local, remote).conflicts.length, 1);
  remote.tasks = [];
  assert.throws(() => mergeWorkspaces(base, local, remote), /手工移除/);
});
void test('first-device joining remaps task taxonomy and retains both task IDs, links and required features', () => {
  const local = createWorkspace(),
    remote = createWorkspace();
  const l = addTask(
    local,
    {
      title: '相同标题',
      categoryId: local.categories[0].id,
      tags: ['相同标签'],
    },
    uid(),
  );
  addTask(
    remote,
    {
      title: '相同标题',
      categoryId: remote.categories[0].id,
      tags: ['相同标签'],
    },
    uid(),
  );
  recordTask(local, l.id, slot, uid());
  const joined = joinWorkspace(local, remote).workspace;
  assert.equal(joined.tasks.length, 2);
  const task = joined.tasks.find((t) => t.id === l.id);
  assert.equal(task.categoryId, remote.categories[0].id);
  assert.deepEqual(task.tagIds, remote.tasks[0].tagIds);
  assert.equal(joined.entries[0].taskId, l.id);
  assert.ok(joined.manifest.requiredFeatures.includes('tasks-v1'));
  const legacy = createWorkspace();
  delete legacy.tasks;
  assert.equal(joinWorkspace(local, legacy).workspace.tasks.length, 1);
});
