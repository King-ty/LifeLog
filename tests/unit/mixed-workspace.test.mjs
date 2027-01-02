import test from 'node:test';
import assert from 'node:assert/strict';
import { mixedWorkspace } from '../../scripts/fixtures/mixed-workspace.mjs';
import {
  clone,
  validateWorkspace,
  validateEntry,
  validateTask,
  validatePlan,
  validateProjectBudget,
  report,
  rangeBounds,
  workspaceFingerprint,
  toFiles,
  fromFiles,
} from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import { localBackup } from '../../lib/local-backup.ts';
import { restoreBackupState } from '../../lib/browser-store.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { organizeEntries, undoEntryEdit } from '../../lib/entry-organizer.ts';
void test('indexed full validation and individual validators still reject every missing reference after mutation', () => {
  const source = mixedWorkspace(1000);
  validateWorkspace(source);
  const cases = [
    [
      (w) => (w.entries[1].taskId = 'missing-task'),
      (w) => validateEntry(w.entries[1], w),
    ],
    [
      (w) => (w.entries[1].planId = 'missing-plan'),
      (w) => validateEntry(w.entries[1], w),
    ],
    [
      (w) => (w.entries[1].categoryId = 'missing-category'),
      (w) => validateEntry(w.entries[1], w),
    ],
    [
      (w) => (w.entries[1].tagIds = ['missing-tag']),
      (w) => validateEntry(w.entries[1], w),
    ],
    [
      (w) => (w.entries[1].projectId = 'missing-project'),
      (w) => validateEntry(w.entries[1], w),
    ],
    [
      (w) => (w.tasks[1].nextTaskId = 'missing-task'),
      (w) => validateTask(w.tasks[1], w),
    ],
    [
      (w) => (w.tasks[1].projectId = 'missing-project'),
      (w) => validateTask(w.tasks[1], w),
    ],
    [
      (w) => (w.plans[1].taskId = 'missing-task'),
      (w) => validatePlan(w.plans[1], w),
    ],
    [
      (w) =>
        (w.plans[1].occurrence = {
          seriesId: 'missing-series',
          date: '2026-08-31',
        }),
      (w) => validatePlan(w.plans[1], w),
    ],
    [
      (w) => (w.projectBudgets[1].projectId = 'missing-project'),
      (w) => validateProjectBudget(w.projectBudgets[1], w),
    ],
  ];
  for (const [change, individual] of cases) {
    const w = clone(source);
    validateWorkspace(w);
    change(w);
    assert.throws(() => validateWorkspace(w));
    assert.throws(() => individual(w));
  }
  const w = clone(source);
  validateWorkspace(w);
  w.tasks.pop();
  assert.throws(() => validateWorkspace(w), /不存在/);
});
void test('one-pass task totals equal interval-clipped sums across zones, filters, tombstones and conflicts', () => {
  const w = mixedWorkspace(1000);
  for (const zone of ['Asia/Shanghai', 'America/New_York']) {
    const from = '2025-11-01',
      to = '2026-08-31',
      excludedIds = w.entries.slice(1, 20).map((e) => e.id);
    const result = report(w, from, to, zone, {
      excludedIds,
      tagId: w.tags[1].id,
    });
    const bounds = rangeBounds(from, to, zone);
    const expected = w.tasks
      .map((t) => ({
        ...t,
        totalMs: result.entries
          .filter((e) => e.taskId === t.id)
          .reduce(
            (n, e) =>
              n +
              Math.min(bounds.end, Date.parse(e.endedAt)) -
              Math.max(bounds.start, Date.parse(e.startedAt)),
            0,
          ),
      }))
      .filter((t) => t.totalMs > 0)
      .sort((a, b) => b.totalMs - a.totalMs)
      .map((t) => [t.id, t.totalMs]);
    assert.deepEqual(
      result.tasks.map((t) => [t.id, t.totalMs]),
      expected,
    );
  }
});
void test('10k upgrade, portable roundtrip and protected restore preserve running timers, undo, unknown metadata and deletions', async () => {
  const w = mixedWorkspace(10000),
    s = { ...initialState(), workspace: w, deviceId: 'bench-device-0001' };
  const before = workspaceFingerprint(w),
    running = clone(w.entries.at(-1));
  s.remote = {
    provider: 'github',
    owner: 'synthetic',
    repo: 'upgrade',
    branch: 'qa',
  };
  s.autoSync = false;
  const snapshot = encodeDesktopState(s, {
    futureDeviceSetting: { retained: true },
    rememberToken: true,
  });
  let loaded = decodeDesktopState(
    { ...snapshot, version: 'old-client-snapshot', path: '/synthetic' },
    initialState,
  );
  assert.deepEqual(
    loaded.workspace.entries.find((e) => e.id === running.id),
    running,
  );
  assert.equal(workspaceFingerprint(fromFiles(toFiles(w))), before);
  const e = loaded.workspace.entries[1];
  await organizeEntries(loaded.workspace, loaded, {
    kind: 'split',
    ids: [e.id],
    at: new Date(
      (Date.parse(e.startedAt) + Date.parse(e.endedAt)) / 2,
    ).toISOString(),
    timeZone: 'UTC',
  });
  const upgraded = encodeDesktopState(loaded, snapshot.meta);
  assert.equal(upgraded.meta.rememberToken, true);
  assert.deepEqual(upgraded.meta.futureDeviceSetting, { retained: true });
  loaded = decodeDesktopState(
    { ...upgraded, version: 'upgraded', path: '/synthetic' },
    initialState,
  );
  await undoEntryEdit(loaded.workspace, loaded);
  assert.deepEqual(
    loaded.workspace.entries.find((e) => e.id === running.id),
    running,
  );
  const backup = localBackup(w, s),
    protection = localBackup(loaded.workspace, loaded);
  restoreBackupState(loaded, backup);
  assert.equal(workspaceFingerprint(loaded.workspace), before);
  assert.equal(loaded.remote, null);
  restoreBackupState(loaded, protection);
  assert.equal(
    workspaceFingerprint(loaded.workspace),
    workspaceFingerprint(protection.workspace),
  );
  const unknown = clone(snapshot);
  unknown.files['manifest.json'] = JSON.stringify({
    ...w.manifest,
    requiredFeatures: [
      ...w.manifest.requiredFeatures,
      'future-required-feature',
    ],
  });
  assert.throws(
    () =>
      decodeDesktopState(
        { ...unknown, version: 'unknown', path: '/synthetic' },
        initialState,
      ),
    /升级客户端/,
  );
  assert.equal(workspaceFingerprint(w), before);
});
