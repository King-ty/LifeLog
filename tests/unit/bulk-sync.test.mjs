import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { installWebLocks, config, server } from '../fixtures/github-server.mjs';
import { syncGithub } from '../fixtures/approved-sync.mjs';
import { addEntry, clone, workspaceFingerprint } from '../../lib/core.ts';
import { readState, transact, initialState } from '../../lib/browser-store.ts';
import { webBulk } from '../../lib/platform/web-bulk.ts';
import { mergeInitial } from '../../lib/bulk-merge.ts';

installWebLocks();

function origin(count) {
  const { workspace: w } = initialState();
  const proto = addEntry(
    w,
    {
      startedAt: '2020-01-01T01:00:00Z',
      endedAt: '2020-01-01T01:12:00Z',
      description: 'initial',
      timeZone: 'UTC',
    },
    'fixture',
  );
  const now = Date.now();
  w.entries = Array.from({ length: count }, (_, i) => {
    const t = now - (count - i) * 8640000;
    return {
      ...proto,
      id: 'test-entry-' + i,
      description: 'synthetic ' + i,
      startedAt: new Date(t).toISOString(),
      endedAt: i === count - 1 ? null : new Date(t + 60000).toISOString(),
      deletedAt: i === 5 ? new Date(now).toISOString() : null,
    };
  });
  return w;
}
async function reset(workspace) {
  await transact((s) => {
    for (const key of Object.keys(s)) delete s[key];
    Object.assign(
      s,
      initialState(),
      { remote: config },
      workspace ? { workspace } : null,
    );
  });
}

void test('a large first sync publishes a view, installs all days and verifies the sparse common base', async () => {
  const w = origin(1700);
  const api = server(w);
  await reset();
  const reports = [];
  const saved = await syncGithub('test-token', {
    onDownload: (s) => reports.push(s),
  });
  assert.ok(reports.some((s) => s.ready && s.downloaded < s.total));
  assert.equal(saved.workspace.entryWindow.total, 1700);
  assert.ok(saved.workspace.entries.length < 1700);
  const local = await readState();
  assert.equal(local.syncOwner, null);
  assert.equal(local.historyRemaining, undefined);
  assert.equal(local.baselineHead, api.head());
  assert.equal(workspaceFingerprint(local.baseline), workspaceFingerprint(w));
  assert.equal(workspaceFingerprint(local.workspace), workspaceFingerprint(w));
});

void test('paged three-way merge keeps edits, deletion markers, running timers, ID moves and conflicts', async () => {
  const common = origin(160);
  const local = clone(common);
  const remote = clone(common);
  local.entries[14].description = 'mine';
  local.entries[14].startedAt = '2020-04-01T00:30:00.000Z';
  local.entries[14].endedAt = '2020-04-01T00:43:00.000Z';
  local.entries[7].description = 'local';
  remote.entries[7].description = 'competing';
  remote.entries[44].description = 'remote';
  await reset(local);
  await transact((s) => {
    s.baseline = common;
    s.linkedWorkspaceId = common.manifest.workspaceId;
    s.baselineHead = 'h0';
    s.dirty = true;
  });
  const session = await webBulk();
  try {
    const source = await session.current();
    const target = session.table();
    await target.append(remote.entries.map((e, i) => [i, e]));
    const catalog = { ...remote, entries: [] };
    await target.validate(catalog);
    const merged = await mergeInitial(session, source, catalog, target, 'h1');
    await session.commit(source, merged);
    const saved = await readState();
    assert.equal(saved.conflicts.length, 1);
    assert.equal(
      saved.workspace.entries.filter((r) => r.id === 'test-entry-14').length,
      1,
    );
    assert.equal(
      saved.workspace.entries.find((r) => r.id === 'test-entry-14').startedAt,
      local.entries[14].startedAt,
    );
    assert.equal(saved.conflicts[0].remote.description, 'competing');
    assert.equal(
      saved.workspace.entries.find((r) => r.id === 'test-entry-14').description,
      'mine',
    );
    assert.equal(
      saved.workspace.entries.find((r) => r.id === 'test-entry-44').description,
      'remote',
    );
    assert.equal(
      workspaceFingerprint(saved.baseline),
      workspaceFingerprint(remote),
    );
  } finally {
    await session.dispose();
  }
});

void test('populated first join requires review, merges local rows and preserves upload intent without reading all entries', async (t) => {
  const w = origin(1400);
  const local = clone(w);
  local.entries.push({
    ...local.entries[0],
    id: 'local-only-01',
    description: 'unsent',
  });
  const api = server(w);
  await reset(local);
  const all = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'getAll',
  ).value;
  const guarded = t.mock.method(
    IDBObjectStore.prototype,
    'getAll',
    function (...args) {
      if (this.name === 'entries') assert.ok(args[1] > 0);
      return all.apply(this, args);
    },
  );
  let prompts = 0;
  await assert.rejects(
    syncGithub('synthetic', {
      review: async (prompt) => {
        assert.equal(prompt.kind, 'merge');
        prompts++;
        throw Error('declined');
      },
    }),
    /declined/,
  );
  assert.equal(api.publications, 0);
  const result = await syncGithub('synthetic', {
    review: async (prompt) => {
      assert.equal(prompt.kind, 'merge');
      prompts++;
    },
  });
  assert.equal(prompts, 2);
  assert.equal(result.workspace.entryWindow.total, 1401);
  if (result.dirty) await syncGithub('synthetic', { automatic: true });
  guarded.mock.restore();
  const saved = await readState();
  assert.equal(saved.workspace.entries.length, 1401);
  assert.equal(saved.baseline.entries.length, 1401);
  assert.equal(saved.dirty, false);
  assert.equal(api.commits, 1);
  assert.equal(
    api.current().entries.find((e) => e.id === 'local-only-01').description,
    'unsent',
  );
});

void test('the final branch comparison retries a paged first import if the repository advances', async () => {
  const w = origin(1800);
  const api = server(w);
  await reset();
  const updated = clone(w);
  updated.entries[17].description = 'changed during import';
  api.beforeRef = async () => {
    if (api.reads === 2) api.advance(updated);
  };
  await syncGithub('synthetic');
  const result = await readState();
  assert.equal(result.baselineHead, api.head());
  assert.equal(
    result.workspace.entries.find((e) => e.id === 'test-entry-17').description,
    'changed during import',
  );
  assert.equal(api.publications, 0);
  assert.equal(result.historyRemaining, undefined);
});
