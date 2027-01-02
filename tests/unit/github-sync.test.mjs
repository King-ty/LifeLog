import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { installWebLocks, config, server } from '../fixtures/github-server.mjs';
import {
  createWorkspace,
  addEntry,
  clone,
  uid,
  toFiles,
  fromFiles,
  canonical,
} from '../../lib/core.ts';
import {
  initialState,
  readState,
  transact,
  mutateWorkspace,
  backup,
  workspaceDirty,
  restoreBackupState,
  remoteKey,
} from '../../lib/browser-store.ts';
import {
  syncGithub,
  adoptRemote,
  readRemote,
} from '../fixtures/approved-sync.mjs';
import { getPlatform } from '../../lib/platform/index.ts';
import { CACHE_BYTES, blobOid } from '../../lib/github-snapshot.ts';
import { organizeEntries } from '../../lib/entry-organizer.ts';
import { applyConflict } from '../../lib/browser-store.ts';

installWebLocks();
const entry = (w, text = '本机记录') =>
  addEntry(
    w,
    {
      startedAt: '2025-01-01T09:00:00Z',
      endedAt: '2025-01-01T10:00:00Z',
      timeZone: 'UTC',
      description: text,
      categoryId: w.categories[0].id,
      tags: ['阅读'],
    },
    uid(),
  );
// Exercise provider file/batch thresholds with different physical days.
function daily(w, text) {
  const d = w.entries.length + 1;
  const e = entry(w, text);
  e.startedAt = new Date(Date.UTC(2006, 0, d, 9)).toISOString();
  e.endedAt = new Date(Date.UTC(2006, 0, d, 10)).toISOString();
  return e;
}
async function reset(workspace = createWorkspace(), extra = {}) {
  await transact((s) => {
    for (const k of Object.keys(s)) delete s[k];
    Object.assign(s, initialState(), { workspace, remote: config }, extra);
  });
}
void test('one edit in 1000 entries downloads one blob and integrates without an empty commit', async (t) => {
  const w = createWorkspace();
  for (let i = 0; i < 1000; i++) daily(w, `synthetic record ${i}`);
  const api = server(w);
  await reset(clone(w));
  await syncGithub('test-token');
  const coldBlobs = api.blobs,
    coldRequests = api.requests;
  assert.equal(coldBlobs, Object.keys(toFiles(w)).length);
  // A first download checks the live ref a second time before admitting
  // its full tree. Foundation and history are separate batches.
  const coreCount = Object.keys(toFiles(w)).filter(
    (path) => !path.startsWith('entries/'),
  ).length;
  assert.equal(
    coldRequests,
    5 + Math.ceil(coreCount / 40) + Math.ceil((coldBlobs - coreCount) / 40),
  );
  api.blobs = api.requests = 0;
  const remote = clone(w);
  remote.entries[500].description = 'changed on another device';
  api.advance(remote);
  await syncGithub('test-token');
  const state = await readState();
  assert.deepEqual(toFiles(state.workspace), toFiles(remote));
  assert.equal(state.baselineHead, api.head());
  assert.equal(workspaceDirty(state), false);
  assert.equal(api.commits, 0);
  assert.equal(api.blobs, 1);
  assert.equal(api.requests, 4); // live ref + commit + full tree + changed blob
  t.diagnostic(
    `1000 entries: cold ${coldBlobs} blobs / ${coldRequests} requests; one edit ${api.blobs} blob / ${api.requests} requests`,
  );
});
void test('incremental reads follow the current tree for additions, tombstones, moves and removed files', async () => {
  const w = createWorkspace();
  daily(w, 'keep');
  daily(w, 'soft delete');
  const api = server(w);
  await readRemote(config, 'test-token');
  const remote = clone(w);
  remote.entries[1].deletedAt = '2026-09-17T10:00:00Z';
  daily(remote, 'new record');
  api.advance(remote);
  api.blobs = 0;
  assert.deepEqual(
    (await readRemote(config, 'test-token')).workspace,
    fromFiles(toFiles(remote)),
  );
  assert.equal(api.blobs, 2);
  const moved = clone(remote);
  moved.entries[0].startedAt = '2020-01-18T09:00:00Z';
  moved.entries[0].endedAt = '2020-01-18T10:00:00Z';
  moved.entries.splice(1, 1);
  const files = toFiles(moved);
  api.advanceFiles(files);
  api.blobs = 0;
  const snapshot = (await readRemote(config, 'test-token')).workspace;
  assert.deepEqual(snapshot, fromFiles(files));
  assert.equal(snapshot.entries.length, 2);
  assert.equal(api.blobs, 1);
  // Ordinary sync still rejects manual removal instead of silently reviving it.
  await reset(clone(remote), { baseline: clone(remote), baselineHead: 'h1' });
  await assert.rejects(syncGithub('test-token'), /手工移除/);
  assert.equal(api.commits, 0);
});
void test('raw cached JSON is reparsed and never aliases a caller-mutated workspace', async () => {
  const w = createWorkspace();
  entry(w, 'original');
  w.entries[0].extensions = { futureField: { values: ['保留', 3] } };
  const api = server(w);
  const first = await readRemote(config, 'test-token');
  first.workspace.entries[0].description = 'local unsaved edit';
  first.workspace.entries[0].extensions.futureField.values.push('local');
  api.advance(w); // HEAD changes, file bytes do not.
  api.blobs = 0;
  assert.deepEqual(
    (await readRemote(config, 'test-token')).workspace,
    fromFiles(toFiles(w)),
  );
  assert.equal(api.blobs, 0);
});
void test('truncated, invalid and interrupted snapshots do not poison the last complete cache', async () => {
  const w = createWorkspace();
  entry(w, 'old');
  const api = server(w);
  await readRemote(config, 'test-token');
  const changed = clone(w);
  changed.entries[0].description = 'new';
  api.advance(changed);
  api.truncated = true;
  api.blobs = 0;
  await assert.rejects(readRemote(config, 'test-token'), /读取不完整/);
  assert.equal(api.blobs, 0);
  api.truncated = false;
  api.beforeBlob = () => {
    throw new TypeError('simulated offline');
  };
  await assert.rejects(readRemote(config, 'test-token'), /网络/);
  api.beforeBlob = null;
  const broken = toFiles(changed);
  const manifest = JSON.parse(broken['manifest.json']);
  manifest.schemaVersion = 999;
  broken['manifest.json'] = JSON.stringify(manifest);
  api.advanceFiles(broken);
  await assert.rejects(readRemote(config, 'test-token'), /数据格式/);
  api.advance(w);
  api.blobs = 0;
  assert.deepEqual(
    (await readRemote(config, 'test-token')).workspace,
    fromFiles(toFiles(w)),
  );
  assert.equal(api.blobs, 0);
  api.advance(changed);
  api.blobs = 0;
  assert.deepEqual(
    (await readRemote(config, 'test-token')).workspace,
    fromFiles(toFiles(changed)),
  );
  assert.equal(api.blobs, 1); // Failed snapshots did not seed their new content.
});
void test('cached blobs do not bypass authentication or revocation during a cached tree read', async () => {
  const w = createWorkspace(),
    api = server(w);
  await readRemote(config, 'test-token');
  api.status = 401;
  api.blobs = 0;
  await assert.rejects(readRemote(config, 'revoked-token'), /令牌/);
  assert.equal(api.blobs, 0);
  api.status = 200;
  api.advance(w);
  let valid = true;
  api.beforeTree = () => {
    valid = false;
  };
  await assert.rejects(
    readRemote(config, {
      token: 'test-token',
      check: async () => {
        if (!valid) throw new Error('credential revoked');
      },
    }),
    /credential revoked/,
  );
  assert.equal(api.blobs, 0);
  const controller = new AbortController();
  api.beforeTree = () => controller.abort();
  await assert.rejects(
    readRemote(config, {
      token: 'test-token',
      signal: controller.signal,
      check: async () => {},
    }),
    /令牌|连接/,
  );
});
void test('snapshot cache is isolated by repository and branch', async () => {
  const w = createWorkspace(),
    api = server(w);
  const size = Object.keys(toFiles(w)).length;
  await readRemote(config, 'test-token');
  for (const target of [
    { ...config, repo: 'other-repository' },
    { ...config, repo: 'other-repository', branch: 'qa/isolated' },
    config,
  ]) {
    api.blobs = 0;
    await readRemote(target, 'test-token');
    assert.equal(api.blobs, size);
  }
});
void test('large JSON exceeds the memory cache budget but still reads correctly on each changed head', async () => {
  const w = createWorkspace();
  entry(w, 'x'.repeat(CACHE_BYTES / 2 + 1));
  const api = server(w);
  await readRemote(config, 'test-token');
  api.advance(w);
  api.blobs = 0;
  assert.deepEqual(
    (await readRemote(config, 'test-token')).workspace,
    fromFiles(toFiles(w)),
  );
  assert.equal(api.blobs, 1);
});
void test('cached branch refs cannot hide an initialization or another device edit', async () => {
  const local = createWorkspace();
  entry(local, 'initial local entry');
  const api = server(null);
  api.cacheRefs = true;
  await reset(local);
  await syncGithub('test-token');
  await syncGithub('test-token');
  assert.equal(api.commits, 1);
  const remote = clone(api.current());
  entry(remote, 'another device entry');
  api.advance(remote);
  await syncGithub('test-token');
  const saved = await readState();
  assert.equal(saved.workspace.entries.length, 2);
  assert.equal(saved.baselineHead, api.head());
  assert.equal(workspaceDirty(saved), false);
  assert.equal(api.commits, 1);
});
void test('a new device joins a selected repository and retains its own entries without manual backup', async () => {
  const remote = createWorkspace(),
    local = createWorkspace();
  entry(remote, '远端');
  const localEntry = entry(local);
  const api = server(remote);
  await reset(local);
  await syncGithub('test-token');
  const s = await readState();
  assert.equal(s.workspace.manifest.workspaceId, remote.manifest.workspaceId);
  assert.equal(s.workspace.entries.length, 2);
  assert.equal(s.workspace.categories.length, 4);
  assert.equal(s.workspace.tags.length, 1);
  assert.ok(s.workspace.entries.find((e) => e.id === localEntry.id));
  assert.equal(s.joinBackups?.length || 0, 0);
  assert.equal(await getPlatform().syncCache.read(), null);
  const inventory = await getPlatform().syncCache.versions();
  assert.ok(inventory && !inventory.body.includes('远端'));
  assert.equal(api.current().entries.length, 2);
  assert.equal(workspaceDirty(s), false);
  await syncGithub('test-token');
  assert.equal((await readState()).joinBackups?.length || 0, 0);
  assert.equal(api.commits, 1);
  assert.ok(!JSON.stringify(backup(s)).includes('test-token'));
});
void test('new device changes made during remote fetch and commit are retained and sent in the next batch', async () => {
  const remote = createWorkspace(),
    api = server(remote);
  await reset();
  api.beforeRef = async () => {
    api.beforeRef = null;
    await mutateWorkspace((w) => entry(w, '读取期间'));
  };
  api.beforeCommit = async () => {
    api.beforeCommit = null;
    await mutateWorkspace((w) => entry(w, '提交期间'));
  };
  await syncGithub('test-token');
  assert.equal((await readState()).workspace.entries.length, 2);
  assert.equal(workspaceDirty(await readState()), true);
  await syncGithub('test-token');
  assert.equal(api.current().entries.length, 2);
  assert.equal(workspaceDirty(await readState()), false);
});
void test('colliding records and remote tombstones are preserved as conflicts without a push', async () => {
  const remote = createWorkspace();
  entry(remote);
  const local = clone(remote);
  local.manifest.workspaceId = uid();
  remote.entries[0].deletedAt = '2025-02-01T00:00:00Z';
  const api = server(remote);
  await reset(local);
  await assert.rejects(syncGithub('test-token'), /冲突/);
  const s = await readState();
  assert.equal(s.conflicts.length, 1);
  assert.ok(s.conflicts[0].remote.deletedAt);
  assert.equal(api.commits, 0);
  assert.equal(s.joinBackups?.length || 0, 0);
});
void test('an established repository identity cannot be silently replaced', async () => {
  const local = createWorkspace(),
    remote = createWorkspace(),
    api = server(remote);
  await reset(local, {
    baseline: clone(local),
    linkedWorkspaceId: local.manifest.workspaceId,
  });
  await assert.rejects(syncGithub('test-token'), /工作区发生变化/);
  assert.equal(canonical((await readState()).workspace), canonical(local));
  assert.equal(api.commits, 0);
  await syncGithub('test-token', { forceJoin: true });
  assert.equal(
    (await readState()).workspace.manifest.workspaceId,
    remote.manifest.workspaceId,
  );
});
void test('a changed connection while fetching cannot receive the old join result', async () => {
  const remote = createWorkspace(),
    local = createWorkspace(),
    api = server(remote);
  await reset(local);
  api.beforeRef = async () => {
    api.beforeRef = null;
    await transact((s) => {
      s.remote = { ...config, repo: 'another' };
      s.connectionRevision = 1;
    });
  };
  await assert.rejects(syncGithub('test-token'), /连接在同步期间变化/);
  assert.equal(
    (await readState()).workspace.manifest.workspaceId,
    local.manifest.workspaceId,
  );
  assert.equal(api.commits, 0);
});
void test('an accepted commit followed by a timeout is confirmed before retrying', async () => {
  const w = createWorkspace();
  entry(w);
  const api = server(null);
  await reset(w);
  api.afterCommit = async () => {
    api.afterCommit = null;
    throw new TypeError('simulated connection loss');
  };
  await assert.rejects(syncGithub('test-token'), /待确认/);
  assert.ok((await readState()).flight);
  assert.equal(api.commits, 1);
  await syncGithub('test-token');
  assert.equal(api.commits, 1);
  assert.equal((await readState()).flight, null);
  assert.equal(workspaceDirty(await readState()), false);
});
void test('lost acknowledgements resume across long histories without publishing twice', async () => {
  const w = createWorkspace();
  entry(w, 'sent');
  const api = server(null);
  await reset(w);
  api.afterCommit = async () => {
    api.afterCommit = null;
    throw new TypeError('response lost');
  };
  await assert.rejects(syncGithub('test-token'), /待确认/);
  const batch = (await readState()).flight;
  assert.ok(batch);
  const peer = api.current();
  entry(peer, 'peer');
  api.advance(peer);
  for (let i = 1; i < 100; i++) api.advanceFiles(api.files());
  await mutateWorkspace((workspace) => {
    entry(workspace, 'offline');
  });
  const blobs = api.blobs;
  await assert.rejects(
    syncGithub('test-token'),
    (e) => e.code === 'sync.publishUncertain' && e.kind === 'retry',
  );
  const waiting = await readState();
  assert.deepEqual(waiting.flight, batch);
  assert.ok(!waiting.autoBlocked);
  assert.equal(api.commits, 1);
  assert.equal(api.blobs, blobs);
  api.advanceFiles(api.files());
  await syncGithub('test-token');
  const saved = await readState();
  assert.equal(saved.flight, null);
  assert.equal(api.commits, 2);
  assert.equal(workspaceDirty(saved), false);
  for (const copy of [saved.workspace, api.current()])
    assert.deepEqual(copy.entries.map((e) => e.description).sort(), [
      'offline',
      'peer',
      'sent',
    ]);
});
void test('unchanged heads reuse the baseline and automatic tab wakeups do not repeat full sync', async () => {
  const w = createWorkspace(),
    api = server(w);
  await reset(clone(w), { baseline: clone(w), baselineHead: api.head() });
  await syncGithub('test-token');
  assert.equal(api.blobs, 0);
  const reads = api.reads;
  const requestedAt = Date.parse((await readState()).lastSyncedAt);
  await syncGithub('test-token', { automatic: true, requestedAt });
  assert.equal(api.reads, reads);
  await syncGithub('test-token', {
    automatic: true,
    requestedAt: requestedAt + 1,
  });
  assert.equal(api.reads, reads + 1);
});
void test('authentication pauses automatic retries; rate limits keep a shared retry deadline', async () => {
  const api = server(null);
  await reset();
  api.status = 401;
  await assert.rejects(syncGithub('bad'), /令牌/);
  assert.ok((await readState()).autoBlocked);
  api.status = 200;
  await assert.rejects(syncGithub('bad', { automatic: true }), /令牌/);
  await reset();
  api.status = 429;
  await assert.rejects(syncGithub('test-token'), /限流/);
  const s = await readState();
  assert.ok(s.nextAutoAttemptAt >= Date.now() + 59000);
  assert.equal(s.autoBlocked, undefined);
});
void test('simultaneous tab sync calls serialize through the Web Lock', async () => {
  const api = server(null);
  await reset();
  let release;
  const gate = new Promise((r) => (release = r));
  api.beforeRef = () => gate;
  const first = syncGithub('test-token');
  await new Promise((r) => setTimeout(r, 20));
  await assert.rejects(syncGithub('test-token'), /另一标签页/);
  release();
  await first;
  assert.equal(api.commits, 1);
});
void test('clearing credentials stops subsequent requests and preserves an uncommitted workspace', async () => {
  const local = createWorkspace(),
    remote = createWorkspace(),
    api = server(remote);
  await reset(local);
  let valid = true;
  api.beforeRef = async () => {
    valid = false;
  };
  await assert.rejects(
    syncGithub('test-token', { credentialValid: () => valid }),
    /变化|清除/,
  );
  assert.equal(api.reads, 1);
  assert.equal(api.blobs, 0);
  assert.equal(api.commits, 0);
  assert.equal(
    (await readState()).workspace.manifest.workspaceId,
    local.manifest.workspaceId,
  );
  assert.ok(!(await readState()).autoBlocked);
});
void test('connection changes before lock acquisition cannot reuse a token for the old target', async () => {
  const api = server(null);
  await reset();
  const request = navigator.locks.request.bind(navigator.locks);
  navigator.locks.request = async (name, options, fn) => {
    await transact((s) => {
      s.remote = { ...config, repo: 'other' };
      s.connectionRevision = 1;
    });
    return request(name, options, fn);
  };
  try {
    await assert.rejects(
      syncGithub('old-token', {
        expectedRemoteKey: remoteKey(config),
        expectedConnectionRevision: 0,
      }),
      /连接已变化/,
    );
    assert.equal(api.reads, 0);
    assert.equal(api.commits, 0);
  } finally {
    navigator.locks.request = request;
  }
});
void test('full backup restores join snapshots and established repository identity', async () => {
  const original = createWorkspace();
  entry(original);
  server(createWorkspace());
  await reset(original);
  await syncGithub('test-token');
  // Existing pre-upgrade snapshots remain portable and are never synthesized by a join.
  const established = await readState();
  assert.equal(!!established.joinBackups?.length, false);
  established.joinBackups = [
    {
      id: uid(),
      workspace: original,
      baseline: null,
      targetWorkspaceId: established.workspace.manifest.workspaceId,
      createdAt: new Date().toISOString(),
    },
  ];
  const saved = backup(established);
  await reset();
  await transact((s) => restoreBackupState(s, saved));
  const s = await readState();
  assert.equal(s.remote, null);
  assert.deepEqual(s.joinBackups[0].workspace, original);
  assert.ok(s.linkedWorkspaceId);
  assert.ok(s.linkedRemoteKey);
  assert.ok(!JSON.stringify(backup(s)).includes('test-token'));
  server(createWorkspace());
  await transact((s) => {
    s.remote = config;
  });
  await assert.rejects(syncGithub('test-token'), /工作区发生变化/);
});
void test('two new devices racing to initialize the repository join after a rejected commit', async () => {
  const local = createWorkspace(),
    other = createWorkspace();
  entry(local, 'first device');
  entry(other, 'second device');
  const api = server(null);
  await reset(local);
  api.beforeCommit = () => {
    api.beforeCommit = null;
    api.advance(other);
  };
  await syncGithub('test-token');
  const s = await readState();
  assert.equal(s.workspace.manifest.workspaceId, other.manifest.workspaceId);
  assert.equal(api.current().entries.length, 2);
  assert.equal(s.joinBackups?.length || 0, 0);
  assert.equal(api.commits, 1);
  assert.equal(workspaceDirty(s), false);
});
void test('explicit remote replacement also stops after credentials are cleared', async () => {
  const local = createWorkspace(),
    remote = createWorkspace(),
    api = server(remote);
  await reset(local);
  let valid = true,
    backedUp = false;
  api.beforeRef = () => {
    valid = false;
  };
  await assert.rejects(
    adoptRemote(
      'test-token',
      () => {
        backedUp = true;
      },
      { credentialValid: () => valid },
    ),
    /令牌/,
  );
  assert.equal(backedUp, true);
  assert.equal(api.blobs, 0);
  assert.equal(
    (await readState()).workspace.manifest.workspaceId,
    local.manifest.workspaceId,
  );
  assert.equal((await readState()).syncOwner, null);
});

void test('GitHub transport synchronizes tasks and their entries, then reads remote task edits', async () => {
  const { addTask, updateTask, recordTask } =
    await import('../../lib/tasks.ts');
  const local = createWorkspace();
  const task = addTask(
    local,
    { title: '端到端任务', plannedDate: '2025-01-01', estimateMinutes: 90 },
    uid(),
  );
  recordTask(
    local,
    task.id,
    {
      startedAt: '2025-01-01T09:00:00Z',
      endedAt: '2025-01-01T10:00:00Z',
      timeZone: 'UTC',
    },
    uid(),
  );
  const api = server(createWorkspace());
  await reset(local);
  await syncGithub('synthetic-test-token');
  assert.equal(api.current().tasks[0].title, '端到端任务');
  assert.equal(api.current().entries[0].taskId, task.id);
  const next = clone(api.current());
  updateTask(next, task.id, {
    notes: '来自另一设备',
    completedAt: new Date().toISOString(),
  });
  api.advance(next);
  await syncGithub('synthetic-test-token');
  assert.equal((await readState()).workspace.tasks[0].notes, '来自另一设备');
  assert.equal(workspaceDirty(await readState()), false);
});

void test('GitHub transport keeps notes from fresh devices and reads updates and tombstones', async () => {
  const { addNote, updateNote } = await import('../../lib/notes.ts');
  const local = createWorkspace(),
    remote = createWorkspace();
  const a = addNote(local, '2026-09-15', '本机文字\n第二行', uid());
  const b = addNote(remote, '2026-09-15', '远端文字', uid());
  const api = server(remote);
  await reset(local);
  await syncGithub('synthetic-note-test-token');
  assert.equal(api.current().notes.length, 2);
  assert.equal(
    api.current().notes.find((n) => n.id === a.id).text,
    '本机文字\n第二行',
  );
  const next = clone(api.current());
  updateNote(next, a.id, { text: '已更新' });
  updateNote(next, b.id, { deletedAt: new Date().toISOString() });
  api.advance(next);
  await syncGithub('synthetic-note-test-token');
  const saved = await readState();
  assert.equal(saved.workspace.notes.find((n) => n.id === a.id).text, '已更新');
  assert.ok(saved.workspace.notes.find((n) => n.id === b.id).deletedAt);
  assert.equal(workspaceDirty(saved), false);
});

void test('GitHub transport joins plan files, linked actual entries and remote rescheduling', async () => {
  const { addPlan, updatePlan, recordPlan } =
    await import('../../lib/plans.ts');
  const local = createWorkspace(),
    remote = createWorkspace();
  const p = addPlan(
    local,
    {
      title: '预约',
      schedule: {
        kind: 'timed',
        start: '2027-01-01T09:00:00Z',
        end: '2027-01-01T10:00:00Z',
        timeZone: 'UTC',
      },
    },
    uid(),
  );
  const e = recordPlan(
    local,
    p.id,
    {
      startedAt: '2026-01-01T09:00:00Z',
      endedAt: '2026-01-01T09:20:00Z',
      timeZone: 'UTC',
    },
    uid(),
  );
  const api = server(remote);
  await reset(local);
  await syncGithub('synthetic-plan-test-token');
  assert.equal(api.current().plans[0].id, p.id);
  assert.equal(api.current().entries.find((x) => x.id === e.id).planId, p.id);
  const next = clone(api.current());
  updatePlan(next, p.id, {
    schedule: {
      kind: 'all-day',
      startDate: '2027-01-02',
      endDate: '2027-01-03',
    },
  });
  api.advance(next);
  await syncGithub('synthetic-plan-test-token');
  assert.equal((await readState()).workspace.plans[0].schedule.kind, 'all-day');
  const cancelled = clone(api.current());
  updatePlan(cancelled, p.id, { deletedAt: new Date().toISOString() });
  api.advance(cancelled);
  await syncGithub('synthetic-plan-test-token');
  const saved = await readState();
  assert.ok(saved.workspace.plans[0].deletedAt);
  assert.equal(
    saved.workspace.entries.find((x) => x.id === e.id).endedAt,
    e.endedAt,
  );
  assert.equal(workspaceDirty(saved), false);
});

void test('GitHub transport includes projects and weekly budgets, preserves concurrent budget candidates', async () => {
  const { addProject, setProjectBudget } =
    await import('../../lib/projects.ts');
  const { applyConflict } = await import('../../lib/browser-store.ts');
  const w = createWorkspace(),
    device = uid();
  const p = addProject(
    w,
    { name: 'Thesis', defaultWeeklyBudgetMinutes: 480 },
    device,
  );
  const budget = setProjectBudget(w, p.id, '2026-09-14', 360, device);
  const api = server(w);
  await reset(clone(w), { baseline: clone(w), baselineHead: api.head() });
  assert.deepEqual((await readRemote(config, 'test-token')).workspace, w);
  await mutateWorkspace((ws) =>
    setProjectBudget(ws, p.id, '2026-09-14', 240, device),
  );
  const remote = clone(w);
  setProjectBudget(remote, p.id, '2026-09-14', 600, uid());
  api.advance(remote);
  await assert.rejects(syncGithub('test-token'), /修改冲突/);
  const conflicted = await readState();
  assert.equal(conflicted.conflicts.length, 1);
  const c = conflicted.conflicts[0];
  assert.equal(c.collection, 'projectBudgets');
  assert.equal(c.entityId, budget.id);
  assert.equal(c.local.minutes, 240);
  assert.equal(c.remote.minutes, 600);
  await transact((s) => {
    applyConflict(s, c.id, 'local');
  });
  await syncGithub('test-token');
  assert.equal(api.current().projectBudgets[0].minutes, 240);
  assert.equal(api.current().projects[0].defaultWeeklyBudgetMinutes, 480);
});

void test('a 2500-record workspace first joins, batches reads and publishes 250 additions atomically', async (t) => {
  const w = createWorkspace();
  for (let i = 0; i < 2500; i++) daily(w, `history ${i}`);
  const api = server(w);
  await reset(clone(w));
  await syncGithub('test-token');
  assert.equal((await readState()).workspace.entries.length, 2500);
  assert.ok(api.requests < 70);
  await mutateWorkspace((local) => {
    for (let i = 0; i < 250; i++) daily(local, `offline ${i}`);
  });
  const store = getPlatform().workspace;
  const checkpoints = t.mock.method(store, 'saveUploadProgress');
  api.beforeStage = () => {
    assert.equal(
      api.current().entries.length,
      2500,
      'partial tree is never published',
    );
  };
  await syncGithub('test-token');
  assert.equal(api.publications, 1);
  assert.equal(api.stages, 3);
  assert(checkpoints.mock.callCount() >= 3);
  for (const call of checkpoints.mock.calls)
    assert.equal(await call.result, true);
  assert.equal(api.current().entries.length, 2750);
  assert.equal(workspaceDirty(await readState()), false);
  assert.deepEqual(
    toFiles((await readState()).workspace),
    toFiles(api.current()),
  );
  t.diagnostic(
    `2500-record read + 250-addition upload: ${api.requests} HTTP requests, ${api.stages} prepared trees, ${api.publications} atomic publication`,
  );
});

void test('an interrupted staged upload resumes confirmed chunks after restart and preserves new local edits', async () => {
  const w = createWorkspace(),
    api = server(w);
  await reset(clone(w), { baseline: clone(w), baselineHead: api.head() });
  await mutateWorkspace((local) => {
    for (let i = 0; i < 220; i++) daily(local, `offline ${i}`);
  });
  api.beforeStage = () => {
    if (api.stages === 1) throw new TypeError('offline during second chunk');
  };
  await assert.rejects(syncGithub('test-token'), /网络/);
  let saved = await readState();
  assert.equal(saved.flight.upload.next, 100);
  assert.equal(api.current().entries.length, 0);
  assert.equal(api.publications, 0);
  // Round-trip the durable device state, including the upload checkpoint.
  await reset(saved.workspace, JSON.parse(JSON.stringify(saved)));
  await mutateWorkspace((local) =>
    entry(local, 'new edit while upload is paused'),
  );
  api.beforeStage = null;
  await syncGithub('test-token');
  assert.equal(
    api.stages,
    3,
    'the confirmed first chunk was not uploaded again',
  );
  assert.equal(api.current().entries.length, 220);
  saved = await readState();
  assert.equal(saved.workspace.entries.length, 221);
  assert.equal(workspaceDirty(saved), true);
  await syncGithub('test-token');
  assert.equal(api.current().entries.length, 221);
  assert.equal(workspaceDirty(await readState()), false);
});

void test('lost publication response is confirmed from history without a second large commit', async () => {
  const w = createWorkspace(),
    api = server(w);
  await reset(clone(w), { baseline: clone(w), baselineHead: api.head() });
  await mutateWorkspace((local) => {
    for (let i = 0; i < 120; i++) daily(local, `offline ${i}`);
  });
  api.afterCommit = () => {
    api.afterCommit = null;
    throw new TypeError('lost publish response');
  };
  await assert.rejects(syncGithub('test-token'), /待确认/);
  assert.equal(api.publications, 1);
  assert.ok((await readState()).flight.upload.commit);
  await syncGithub('test-token');
  assert.equal(api.publications, 1);
  assert.equal(api.prepared, 1);
  assert.equal((await readState()).flight, null);
  assert.equal(workspaceDirty(await readState()), false);
});

void test('a competing remote write during final publication is merged before retry; unrelated files survive', async () => {
  const w = createWorkspace();
  entry(w, 'remote original');
  const api = server(w);
  api.advanceFiles({ ...toFiles(w), 'README.md': 'Keep this unrelated file' });
  await reset(clone(w), { baseline: clone(w), baselineHead: api.head() });
  await mutateWorkspace((local) => {
    for (let i = 0; i < 120; i++) daily(local, `offline ${i}`);
  });
  api.beforePublish = () => {
    api.beforePublish = null;
    const remote = clone(w);
    remote.entries[0].description = 'another device edited this';
    api.advanceFiles({
      ...toFiles(remote),
      'README.md': 'Keep this unrelated file',
    });
  };
  await syncGithub('test-token');
  assert.equal(api.publications, 1);
  assert.equal(api.current().entries.length, 121);
  assert.equal(
    api.current().entries[0].description,
    'another device edited this',
  );
  assert.equal((await readState()).conflicts.length, 0);
  assert.equal(api.files()['README.md'], 'Keep this unrelated file');
});

void test('same-field edits during staged publication retain conflict candidates and never force a push', async () => {
  const w = createWorkspace();
  entry(w, 'base');
  const api = server(w);
  await reset(clone(w), { baseline: clone(w), baselineHead: api.head() });
  await mutateWorkspace((local) => {
    local.entries[0].description = 'local version';
    for (let i = 0; i < 110; i++) daily(local, `local ${i}`);
  });
  api.beforePublish = () => {
    api.beforePublish = null;
    const remote = clone(w);
    remote.entries[0].description = 'remote version';
    api.advance(remote);
  };
  await assert.rejects(syncGithub('test-token'), /冲突/);
  const saved = await readState();
  assert.equal(api.publications, 0);
  assert.equal(api.current().entries[0].description, 'remote version');
  assert.equal(saved.conflicts.length, 1);
  assert.equal(saved.conflicts[0].local.description, 'local version');
  assert.equal(saved.conflicts[0].remote.description, 'remote version');
});

void test('a rejected branch rule retains staged progress and never falls back to an unsafe update', async () => {
  const w = createWorkspace(),
    api = server(w);
  await reset(clone(w), { baseline: clone(w), baselineHead: api.head() });
  await mutateWorkspace((local) => {
    for (let i = 0; i < 101; i++) daily(local, `local ${i}`);
  });
  api.rejectPublish = true;
  await assert.rejects(syncGithub('test-token'), /分支规则/);
  assert.ok((await readState()).flight.upload.commit);
  assert.equal(api.current().entries.length, 0);
  api.rejectPublish = false;
  await syncGithub('test-token');
  assert.equal(api.prepared, 1);
  assert.equal(api.publications, 1);
});

void test('persistent cache survives a fresh module and corrupt cached JSON is downloaded again', async () => {
  const w = createWorkspace();
  entry(w, 'cached text');
  const api = server(w);
  await readRemote(config, 'test-token');
  const changed = clone(w);
  daily(changed, 'changed after restart');
  api.advance(changed);
  const reopened = await import(
    '../../lib/github-snapshot.ts?restart=' + uid()
  );
  const request = async (path, init) =>
    (await fetch('https://api.github.com' + path, init)).json();
  api.blobs = 0;
  await reopened.readSnapshot(config, request, api.head(), async () => {});
  assert.equal(api.blobs, 1, 'only the new record downloads after reopening');
  const cached = await getPlatform().syncCache.read();
  const sha = await blobOid(
    toFiles(w)[Object.keys(toFiles(w)).find((p) => p.startsWith('entries/'))],
  );
  const item = cached.blobs.find(([id]) => id === sha);
  assert.ok(item);
  item[1] = item[1].replace('cached text', 'tampered text');
  await getPlatform().syncCache.write(cached);
  const restarted = await import(
    '../../lib/github-snapshot.ts?restart=' + uid()
  );
  api.blobs = 0;
  const result = await restarted.readSnapshot(
    config,
    request,
    api.head(),
    async () => {},
  );
  assert.equal(api.blobs, 1);
  assert.equal(
    result.entries.find((e) => e.id === w.entries[0].id).description,
    'cached text',
  );
});

void test('unavailable persistent cache does not prevent a complete sync', async () => {
  const saved = globalThis.indexedDB;
  const w = createWorkspace(),
    api = server(w);
  const reopened = await import(
    '../../lib/github-snapshot.ts?noCache=' + uid()
  );
  const request = async (path, init) =>
    (await fetch('https://api.github.com' + path, init)).json();
  try {
    globalThis.indexedDB = {
      open() {
        throw new Error('quota or storage denied');
      },
    };
    assert.deepEqual(
      await reopened.readSnapshot(config, request, api.head(), async () => {}),
      fromFiles(toFiles(w)),
    );
  } finally {
    globalThis.indexedDB = saved;
  }
});

void test('a confirmed empty Git tree supports staged API publication without a tree lookup', async () => {
  const workspace = createWorkspace();
  for (let i = 0; i < 120; i++) daily(workspace, 'first ' + i);
  const api = server(null);
  api.emptyRoot = api.missingTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
  const bases = [];
  api.beforeStage = (input) => bases.push(input.base_tree);
  await reset(workspace);
  await syncGithub('test-token');
  assert.equal(api.publications, 1);
  assert.ok(bases.length > 1);
  assert.equal(bases[0], undefined);
  assert.ok(bases.slice(1).every(Boolean));
  assert.equal(api.current().entries.length, 120);
});

void test('a missing nonempty tree still blocks publication', async () => {
  const api = server(null);
  api.advanceFiles({ 'README.md': 'keep' });
  api.missingTree = api.head();
  await reset();
  await assert.rejects(syncGithub('test-token'), { code: 'sync.notFound' });
  assert.equal(api.publications, 0);
  assert.deepEqual(api.files(), { 'README.md': 'keep' });
});

void test('first publication to an initialized repository supports a large workspace and soft deletions', async () => {
  const w = createWorkspace();
  for (let i = 0; i < 120; i++) daily(w, `first publish ${i}`);
  const api = server(null);
  api.advanceFiles({ 'README.md': 'Existing repository readme' });
  await reset(w);
  await syncGithub('test-token');
  assert.equal(api.current().entries.length, 120);
  assert.equal(api.files()['README.md'], 'Existing repository readme');
  assert.equal(api.publications, 1);
  await mutateWorkspace((local) => {
    for (const e of local.entries)
      e.deletedAt = e.updatedAt = new Date().toISOString();
  });
  await syncGithub('test-token');
  assert.equal(api.publications, 2);
  assert.equal(api.current().entries.filter((e) => !!e.deletedAt).length, 120);
});

void test('losing a prepared-tree response repeats only unconfirmed work and never publishes partial data', async () => {
  const w = createWorkspace(),
    api = server(w);
  await reset(clone(w), { baseline: clone(w), baselineHead: api.head() });
  await mutateWorkspace((local) => {
    for (let i = 0; i < 120; i++) daily(local, `interrupted ${i}`);
  });
  api.afterStage = () => {
    api.afterStage = null;
    throw new TypeError('lost tree response');
  };
  await assert.rejects(syncGithub('test-token'), /网络/);
  assert.equal((await readState()).flight.upload.next, 0);
  assert.equal(api.current().entries.length, 0);
  await syncGithub('test-token');
  assert.equal(api.stages, 3);
  assert.equal(api.publications, 1);
  assert.equal(api.current().entries.length, 120);
});

void test('truncated GraphQL blob values fall back to complete REST content', async () => {
  const w = createWorkspace();
  for (let i = 0; i < 101; i++) daily(w, `fallback ${i}`);
  const api = server(w);
  api.truncateBatch = true;
  await reset(clone(w));
  await syncGithub('test-token');
  assert.deepEqual(toFiles((await readState()).workspace), toFiles(w));
  assert.ok(api.blobs >= 202, 'batch values were fetched again through REST');
});

void test('HTTP sync persists and resolves an entire concurrent split group without duplicate effort', async () => {
  const w = createWorkspace(),
    original = entry(w, 'shared activity'),
    api = server(w);
  await reset(clone(w), { baseline: clone(w), baselineHead: api.head() });
  await mutateWorkspace((local, s) =>
    organizeEntries(local, s, {
      kind: 'split',
      ids: [original.id],
      at: '2025-01-01T09:20Z',
      timeZone: 'UTC',
    }),
  );
  const remote = clone(w);
  await organizeEntries(
    remote,
    { deviceId: uid() },
    {
      kind: 'split',
      ids: [original.id],
      at: '2025-01-01T09:40Z',
      timeZone: 'UTC',
    },
  );
  api.advance(remote);
  await assert.rejects(syncGithub('test-token'), /冲突/);
  const conflicts = (await readState()).conflicts;
  assert.equal(conflicts.length, 5);
  assert.equal(new Set(conflicts.map((c) => c.groupId)).size, 1);
  await transact((s) => {
    applyConflict(s, conflicts[0].id, 'local');
  });
  await syncGithub('test-token');
  const active = api.current().entries.filter((e) => !e.deletedAt);
  assert.equal(active.length, 2);
  assert.equal(
    active.reduce(
      (n, e) => n + Date.parse(e.endedAt) - Date.parse(e.startedAt),
      0,
    ),
    3600000,
  );
  assert.equal(workspaceDirty(await readState()), false);
});

void test('unchanged confirmed heads need one live ref and no archive load, lease write, blob or commit', async (t) => {
  const w = createWorkspace();
  for (let i = 0; i < 100; i++) daily(w, 'cold ' + i);
  const api = server(w);
  await reset(clone(w), {
    baseline: clone(w),
    baselineHead: api.head(),
  });
  await syncGithub('test-token');
  const platform = getPlatform().workspace;
  const read = t.mock.method(platform, 'read'),
    change = t.mock.method(platform, 'transact');
  api.requests = api.blobs = 0;
  await syncGithub('test-token');
  assert.equal(api.requests, 1);
  assert.equal(api.blobs, 0);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(change.mock.callCount(), 0);
});

function historicFixture() {
  const w = createWorkspace();
  const recent = addEntry(
    w,
    {
      startedAt: new Date(Date.now() - 120000).toISOString(),
      endedAt: new Date(Date.now() - 60000).toISOString(),
      timeZone: 'UTC',
      description: 'verified recent row',
    },
    uid(),
  );
  const running = addEntry(
    w,
    {
      startedAt: '2011-02-01T06:00:00Z',
      endedAt: null,
      timeZone: 'UTC',
      description: 'old active timer',
    },
    uid(),
  );
  for (let i = Object.keys(toFiles(w)).length; i < 100; i++)
    addEntry(
      w,
      {
        startedAt: new Date(Date.UTC(2015, 5, i, 8)).toISOString(),
        endedAt: new Date(Date.UTC(2015, 5, i, 9)).toISOString(),
        timeZone: 'UTC',
        description: 'old row ' + i,
      },
      uid(),
    );
  assert.equal(Object.keys(toFiles(w)).length, 100);
  return { w, recent, running };
}

void test('first download checkpoints 60 of 100 files, accepts a local start before history, and only the other 40 bodies load on restart', async (t) => {
  const { w, recent, running } = historicFixture();
  const api = server(w);
  await reset();
  const key = remoteKey(config);
  const cache = getPlatform().syncCache;
  await cache.finishDownload(key);
  let seen, localId;
  api.beforeBlob = async () => {
    if (api.blobs === 40) {
      const s = await readState();
      seen = s.historyProgress;
      assert.ok(s.workspace.entries.some((e) => e.id === recent.id));
      assert.ok(!s.workspace.entries.some((e) => e.id === running.id));
      assert.equal(s.baselineHead, null);
      assert.throws(() => backup(s), { code: 'storage.incomplete' });
      await mutateWorkspace((work, state) => {
        localId = addEntry(
          work,
          {
            startedAt: new Date(Date.now() - 10000).toISOString(),
            endedAt: null,
            timeZone: 'UTC',
            description: 'record while loading',
          },
          state.deviceId,
        ).id;
      });
    }
    if (api.blobs > 60) throw new TypeError('simulated outage');
  };
  await assert.rejects(syncGithub('test-token'));
  assert.ok(seen?.ready);
  assert.ok(localId);
  const paused = await readState();
  assert.equal(paused.historyRemaining, 40);
  assert.equal(paused.historyProgress.downloaded, 60);
  assert.equal(paused.historyProgress.total, 100);
  assert.deepEqual(
    [paused.historyProgress.oldest, paused.historyProgress.newest],
    ['2011-02', '2015-07'],
  );
  assert.equal((await cache.download(key)).length, 60);
  assert.deepEqual(await cache.download(key + '-other'), []);
  assert.equal(api.commits, 0);
  assert.ok(paused.workspace.entries.some((e) => e.id === localId));
  api.beforeBlob = null;
  api.blobs = 0;
  const restart = await import('../../lib/github.ts?resume=' + uid());
  await restart.syncGithub('test-token', { review: async () => {} });
  const state = await readState();
  assert.equal(api.blobs, 40);
  assert.equal(api.commits, 1);
  assert.equal(state.historyRemaining, undefined);
  assert.equal(state.historyProgress, undefined);
  assert.equal(state.baselineHead, api.head());
  assert.equal(state.workspace.entries.length, w.entries.length + 1);
  assert.equal(state.joinBackups?.length || 0, 0);
  for (const id of [running.id, localId])
    assert.equal(
      api.current().entries.filter((e) => e.id === id && !e.endedAt).length,
      1,
    );
  assert.deepEqual(await cache.download(key), []);
  assert.equal(
    backup(state).workspace.entries.length,
    state.workspace.entries.length,
  );
  t.diagnostic(
    '100 immutable files, 60 verified checkpoints, 40 new reads, two active timer ids',
  );
});

void test('a moving first-download head reuses validated objects, redownloads one revised body and never pushes the previous revision', async () => {
  const { w, recent } = historicFixture(),
    api = server(w);
  await reset();
  const newer = clone(w);
  newer.entries.find((e) => e.id === recent.id).description =
    'revised while downloading';
  api.beforeRef = async () => {
    if (api.reads === 2) api.advance(newer);
  };
  await syncGithub('test-token');
  const state = await readState();
  assert.equal(state.baselineHead, api.head());
  assert.deepEqual(toFiles(state.workspace), toFiles(newer));
  assert.equal(api.commits, 0);
  assert.equal(api.blobs, 101);
  assert.equal(state.historyRemaining, undefined);
});

void test('a corrupted resume row is a cache miss and an interrupted first sync cannot switch repositories', async () => {
  const { w } = historicFixture(),
    api = server(w);
  await reset();
  const key = remoteKey(config),
    cache = getPlatform().syncCache;
  api.beforeBlob = async () => {
    if (api.blobs > 60) throw new TypeError('simulated outage');
  };
  await assert.rejects(syncGithub('test-token'));
  const rows = await cache.download(key);
  const cached = rows.find(([, text]) => text.includes('old row'));
  assert.ok(cached);
  await cache.stage(key, [
    [cached[0], cached[1].replace('old row', 'altered')],
  ]);
  const paused = await readState();
  const { saveGithubConnection } =
    await import('../../lib/github-connection.ts');
  await assert.rejects(
    saveGithubConnection(
      { ...config, branch: 'other' },
      'test-token',
      false,
      undefined,
      {
        workspaceId: paused.workspace.manifest.workspaceId,
        connectionRevision: paused.connectionRevision || 0,
      },
    ),
    { code: 'storage.incomplete' },
  );
  api.beforeBlob = null;
  api.blobs = 0;
  await syncGithub('test-token');
  assert.equal(api.blobs, 41);
  assert.deepEqual(toFiles((await readState()).workspace), toFiles(w));
  assert.equal(api.commits, 0);
});

void test('a paged first publish resumes immutable trees and recovers its receipt with later edits intact', async () => {
  const w = createWorkspace();
  for (let i = 0; i < 1105; i++) daily(w, 'row ' + i);
  w.entries[3].deletedAt = new Date().toISOString();
  const api = server(null);
  await reset(w);
  let first = 0;
  api.beforeStage = ({ tree }) => {
    assert.ok(tree.length <= 100);
    assert.ok(Buffer.byteLength(JSON.stringify(tree)) < 530000);
    if (api.stages === 0) first++;
    if (api.stages === 1) throw new TypeError('interrupted before tree');
  };
  await assert.rejects(syncGithub('test-token'));
  assert.equal(api.publications, 0);
  assert.deepEqual(api.files(), {});
  let saved = await readState();
  assert.equal(saved.initialUpload.upload.next, 100);
  assert.equal(saved.initialUpload.publishing, false);
  assert.equal(saved.baseline, null);
  const batch = saved.initialUpload.batchId;
  api.beforeStage = ({ tree }) => {
    assert.ok(tree.every((c) => c.path.startsWith('entries/')));
    if (tree.some((c) => c.path === 'manifest.json')) first++;
  };
  api.afterCommit = async () => {
    api.afterCommit = null;
    await mutateWorkspace((local) => {
      entry(local, 'added during publish');
    });
    throw new TypeError('accepted but response lost');
  };
  await assert.rejects(syncGithub('test-token'));
  assert.equal(api.publications, 1);
  assert.equal(first, 1);
  assert.equal(api.current().entries.length, 1105);
  assert.deepEqual(api.files(), toFiles(w));
  saved = await readState();
  assert.equal(saved.initialUpload.batchId, batch);
  assert.equal(saved.initialUpload.publishing, true);
  assert.equal(saved.baseline, null);
  assert.equal(saved.workspace.entries.length, 1106);
  await syncGithub('test-token');
  saved = await readState();
  assert.equal(api.publications, 1);
  assert.equal(saved.initialUpload, undefined);
  assert.equal(saved.baselineHead, api.head());
  assert.equal(saved.workspace.entries.length, 1106);
  assert.equal(workspaceDirty(saved), true);
  assert.deepEqual(toFiles(saved.baseline), api.files());
  await syncGithub('test-token');
  assert.equal(api.commits, 2);
  assert.equal(api.current().entries.length, 1106);
  assert.equal(workspaceDirty(await readState()), false);
});

void test('editing a local row during first staging invalidates the candidate before the branch update', async () => {
  const w = createWorkspace();
  for (let i = 0; i < 1050; i++) daily(w, 'local ' + i);
  const api = server(null);
  await reset(w);
  api.afterStage = async () => {
    api.afterStage = null;
    await mutateWorkspace((local) => {
      local.entries[1].description = 'changed while preparing';
    });
  };
  await assert.rejects(syncGithub('test-token'));
  assert.equal(api.publications, 0);
  assert.deepEqual(api.files(), {});
  assert.equal((await readState()).baselineHead, null);
  await syncGithub('test-token');
  assert.equal(api.publications, 1);
  assert.ok(
    api
      .current()
      .entries.some((e) => e.description === 'changed while preparing'),
  );
  assert.equal(workspaceDirty(await readState()), false);
});

void test('a branch race during paged first upload preserves the peer and requires a new merge decision', async () => {
  const local = createWorkspace();
  for (let i = 0; i < 1050; i++) daily(local, 'local ' + i);
  const peer = createWorkspace();
  entry(peer, 'other workspace');
  const api = server(null);
  await reset(local);
  let merge = 0;
  api.beforePublish = async () => {
    api.beforePublish = null;
    api.advance(peer);
  };
  await assert.rejects(
    syncGithub('test-token', {
      review: async (prompt) => {
        if (prompt.kind === 'merge') {
          merge++;
          throw new Error('cancelled join');
        }
      },
    }),
  );
  assert.equal(merge, 1);
  assert.deepEqual(api.files(), toFiles(peer));
  assert.equal(api.publications, 0);
  const state = await readState();
  assert.deepEqual(toFiles(state.workspace), toFiles(local));
  assert.equal(state.initialUpload, undefined);
  assert.equal(state.baseline, null);
});

void test('confirmed first publication leaves a local edit made during the branch update pending', async () => {
  const local = createWorkspace();
  for (let i = 0; i < 1040; i++) daily(local, 'before ' + i);
  const api = server(null);
  await reset(local);
  const id = local.entries[1].id;
  api.afterCommit = async () => {
    api.afterCommit = null;
    await mutateWorkspace((w) => {
      w.entries.find((e) => e.id === id).description = 'after capture';
    });
  };
  await syncGithub('test-token');
  const state = await readState();
  assert.equal(state.initialUpload, undefined);
  assert.equal(state.baselineHead, api.head());
  assert.deepEqual(toFiles(state.baseline), api.files());
  assert.equal(workspaceDirty(state), true);
  assert.equal(
    state.workspace.entries.find((e) => e.id === id).description,
    'after capture',
  );
  assert.equal(
    api.current().entries.find((e) => e.id === id).description,
    'before 1',
  );
  await syncGithub('test-token');
  assert.equal(
    api.current().entries.find((e) => e.id === id).description,
    'after capture',
  );
});
