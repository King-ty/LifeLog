import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createWorkspace,
  addEntry,
  clone,
  uid,
  toFiles,
  fromFiles,
} from '../../lib/core.ts';
import {
  readState,
  readRecordingView,
  transact,
  initialState,
  mutateWorkspace,
  remoteKey,
} from '../../lib/browser-store.ts';
import { syncGithub, readRemote } from '../fixtures/approved-sync.mjs';
import { githubRemoteFromKey } from '../../lib/github-connection.ts';
import {
  githubRemote,
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { prepareGiteeUpload } from '../../lib/gitee.ts';
import { fileChangePlan } from '../../lib/github-upload.ts';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { onLine: true, locks: { request: async (_n, _o, fn) => fn({}) } },
});
const remote = {
  provider: 'gitee',
  owner: 'qa_owner',
  repo: 'data',
  branch: 'qa/同步',
};
const makeEntry = (w, description) =>
  addEntry(
    w,
    {
      startedAt: '2026-10-01T09:00:00Z',
      endedAt: '2026-10-01T09:15:00Z',
      timeZone: 'UTC',
      description,
      tags: [],
    },
    uid(),
  );
const sha = (v) => createHash('sha1').update(v).digest('hex');
function server(workspace) {
  const history = new Map(),
    blobs = new Map();
  let head,
    serial = 0;
  const commit = (files, message) => {
    const previous = history.get(head),
      last = { ...previous?.last };
    const id = sha(String(++serial));
    for (const path of new Set([
      ...Object.keys(files),
      ...Object.keys(previous?.files || {}),
    ]))
      if (files[path] !== previous?.files[path]) last[path] = id;
    history.set(id, {
      files: clone(files),
      last,
      parents: head ? [{ sha: head }] : [],
      message,
    });
    head = id;
    return id;
  };
  commit(workspace ? toFiles(workspace) : {}, 'initial');
  const api = {
    posts: 0,
    treeReads: 0,
    beforePost: null,
    loseResponse: false,
    commit,
    workspace: () => fromFiles(history.get(head).files),
    head: () => head,
    fetch: async (url, init = {}) => {
      const u = new URL(url);
      assert.equal(u.origin, 'https://gitee.com');
      assert.equal(u.searchParams.has('access_token'), false);
      assert.equal(
        init.headers.get('Authorization'),
        'Bearer synthetic-gitee-only',
      );
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      const root = '/api/v5/repos/qa_owner/data';
      const path = u.pathname.slice(root.length);
      const respond = (value, status = 200) =>
        new Response(JSON.stringify(value), { status });
      if (path.startsWith('/branches/')) {
        assert.equal(decodeURIComponent(path.slice(10)), remote.branch);
        return respond({ commit: { sha: head } });
      }
      if (path.startsWith('/commits/')) {
        const id = path.slice(9),
          c = history.get(id);
        assert.ok(c);
        return respond({
          sha: id,
          commit: { message: c.message, tree: { sha: id } },
          parents: c.parents,
        });
      }
      if (path === '/commits' && !init.method) {
        assert.ok(u.searchParams.get('sha'));
        return respond([
          {
            sha: history.get(u.searchParams.get('sha')).last[
              u.searchParams.get('path')
            ],
          },
        ]);
      }
      if (path.startsWith('/git/trees/')) {
        api.treeReads++;
        const c = history.get(path.slice(11));
        assert.ok(c);
        return respond({
          tree: Object.entries(c.files).map(([path, text]) => {
            const id = sha(`blob ${Buffer.byteLength(text)}\0${text}`);
            blobs.set(id, text);
            return {
              path,
              sha: id,
              type: 'blob',
              size: Buffer.byteLength(text),
            };
          }),
        });
      }
      if (path.startsWith('/git/blobs/'))
        return respond({
          encoding: 'base64',
          content: Buffer.from(blobs.get(path.slice(11))).toString('base64'),
        });
      if (path === '/commits' && init.method === 'POST') {
        api.posts++;
        if (api.beforePost) {
          const fn = api.beforePost;
          api.beforePost = null;
          fn();
        }
        const body = JSON.parse(init.body),
          c = history.get(head),
          files = clone(c.files);
        assert.equal(body.branch, remote.branch);
        // Simulates the documented atomic file preconditions: reject the whole
        // commit before changing any file when one path is stale.
        for (const a of body.actions) {
          if (
            a.action === 'create'
              ? a.path in files
              : a.last_commit_id !== c.last[a.path]
          )
            return respond({}, 409);
        }
        for (const a of body.actions) {
          if (a.action === 'delete') delete files[a.path];
          else files[a.path] = a.content;
        }
        const id = commit(files, body.message);
        if (api.loseResponse) {
          api.loseResponse = false;
          throw new TypeError('lost response');
        }
        return respond({ sha: id }, 201);
      }
      throw new Error('Unexpected Gitee request ' + path);
    },
  };
  return api;
}
async function reset(w, extra = {}) {
  await transact((s) => {
    for (const k of Object.keys(s)) delete s[k];
    Object.assign(s, initialState(), { workspace: clone(w), remote }, extra);
  });
}
void test('Gitee identity and desktop round-trip isolate providers and preserve SSH URLs', () => {
  assert.deepEqual(githubRemoteFromKey(remoteKey(remote)), remote);
  assert.equal(
    githubRemoteFromKey(remoteKey({ ...remote, provider: 'github' })),
    null,
  );
  assert.notEqual(
    remoteKey(remote),
    remoteKey({ ...remote, provider: 'github' }),
  );
  const url = 'git@gitee.com:qa_owner/data.git';
  assert.deepEqual(githubRemote({ url, branch: remote.branch }), remote);
  const state = {
    ...initialState(),
    remote,
    linkedRemoteKey: remoteKey(remote),
  };
  const encoded = encodeDesktopState(state, {
    remote: { url, branch: remote.branch },
  });
  assert.equal(encoded.meta.remote.url, url);
  assert.deepEqual(
    decodeDesktopState({ ...encoded, version: 'v', path: '' }, initialState)
      .remote,
    remote,
  );
});
void test('Gitee publishes compatible JSON atomically and recovers a lost response without duplicates', async () => {
  const w = createWorkspace();
  makeEntry(w, '首次');
  const api = server(null);
  globalThis.fetch = api.fetch;
  await reset(w);
  api.loseResponse = true;
  await assert.rejects(syncGithub('synthetic-gitee-only'));
  assert.ok((await readState()).flight);
  await syncGithub('synthetic-gitee-only');
  assert.equal(api.posts, 1);
  assert.equal((await readState()).flight, null);
  assert.deepEqual(
    toFiles(api.workspace()),
    toFiles((await readState()).workspace),
  );
  await mutateWorkspace((ws) => {
    ws.entries[0].description = '修改';
  });
  await syncGithub('synthetic-gitee-only');
  assert.equal(api.workspace().entries[0].description, '修改');
});
void test('Gitee resumes a long receipt check on the next automatic attempt without another POST', async () => {
  const w = createWorkspace();
  makeEntry(w, 'sent');
  const api = server(null);
  globalThis.fetch = api.fetch;
  await reset(w, { autoSync: true });
  api.loseResponse = true;
  await assert.rejects(syncGithub('synthetic-gitee-only'));
  const pending = (await readState()).flight;
  assert.ok(pending);
  const peer = api.workspace();
  makeEntry(peer, 'peer');
  const files = toFiles(peer);
  for (let n = 0; n < 101; n++) api.commit(files, 'another device');
  const retry = async () => {
    await transact((s) => {
      s.nextAutoAttemptAt = 0;
    });
    return syncGithub('synthetic-gitee-only', { automatic: true });
  };
  await assert.rejects(
    retry(),
    (e) => e.code === 'sync.publishUncertain' && e.kind === 'retry',
  );
  assert.deepEqual((await readState()).flight, pending);
  await retry();
  const saved = await readState();
  assert.equal(api.posts, 1);
  assert.equal(saved.flight, null);
  assert.deepEqual(toFiles(saved.workspace), files);
});
void test('Gitee retries stale changed files, preserves both conflict candidates and unrelated concurrent additions', async () => {
  const w = createWorkspace();
  makeEntry(w, '原文');
  const api = server(w);
  globalThis.fetch = api.fetch;
  await reset(w, { baseline: clone(w), baselineHead: api.head() });
  await mutateWorkspace((ws) => {
    ws.entries[0].description = '本机';
  });
  api.beforePost = () => {
    const other = api.workspace();
    other.entries[0].description = '远端';
    api.commit(toFiles(other), 'other');
  };
  await assert.rejects(syncGithub('synthetic-gitee-only'), /冲突/);
  assert.equal(api.workspace().entries[0].description, '远端');
  assert.equal((await readState()).conflicts.length, 1);
  const clean = api.workspace();
  await reset(clean, { baseline: clone(clean), baselineHead: api.head() });
  await mutateWorkspace((ws) => {
    ws.entries[0].description = '再次本机';
  });
  api.beforePost = () => {
    const other = api.workspace();
    makeEntry(other, '另一设备新增');
    api.commit(toFiles(other), 'unrelated');
  };
  await syncGithub('synthetic-gitee-only');
  assert.equal((await readState()).workspace.entries.length, 2);
  assert.deepEqual(
    toFiles((await readState()).baseline),
    toFiles(api.workspace()),
  );
});
void test('Gitee oversized writes stop before persisting a flight; reads never use GraphQL', async () => {
  const w = createWorkspace();
  for (let i = 0; i < 1002; i++) {
    const item = makeEntry(w, String(i));
    item.startedAt = new Date(Date.UTC(2020, 0, i + 1, 10)).toISOString();
    item.endedAt = new Date(Date.UTC(2020, 0, i + 1, 11)).toISOString();
  }
  assert.throws(
    () => prepareGiteeUpload(remote, 'qa', fileChangePlan(null, w)),
    /Gitee/,
  );
  const api = server(w);
  globalThis.fetch = api.fetch;
  const received = await readRemote(remote, 'synthetic-gitee-only');
  assert.equal(received.workspace.entries.length, 1002);
  const empty = server(null);
  globalThis.fetch = empty.fetch;
  for (const target of [1002, 1050]) {
    while (w.entries.length < target) makeEntry(w, 'more');
    await reset(w);
    await assert.rejects(syncGithub('synthetic-gitee-only'), /Gitee/);
    assert.equal((await readState()).flight, null);
    assert.equal((await readState()).initialUpload, undefined);
    assert.equal(empty.posts, 0);
  }
});

void test('Gitee preflight limits the actual UTF-8 request including file guards and branch metadata', () => {
  const prepare = (content) =>
    prepareGiteeUpload(remote, 'qa', {
      changes: [
        { path: 'notes/qa.json', mode: '100644', type: 'blob', content },
      ],
      existing: new Set(['notes/qa.json']),
    });
  const overhead = Buffer.byteLength(JSON.stringify(prepare('')));
  const content = 'x'.repeat(8 * 1024 * 1024 - overhead);
  assert.equal(
    Buffer.byteLength(JSON.stringify(prepare(content))),
    8 * 1024 * 1024,
  );
  assert.throws(() => prepare(content + '界'), /Gitee/);
  assert.equal(prepare('text').actions[0].action, 'update');
});

void test('Gitee rejects an oversized incremental API batch before recording a pending publication', async () => {
  const w = createWorkspace();
  makeEntry(w, 'base');
  const api = server(w);
  globalThis.fetch = api.fetch;
  await reset(w, {
    baseline: clone(w),
    baselineHead: api.head(),
    autoSync: false,
    linkedWorkspaceId: w.manifest.workspaceId,
    linkedRemoteKey: remoteKey(remote),
    approvedTarget: { key: remoteKey(remote), visibility: 'unknown' },
    lastSyncedAt: new Date(Date.now() - 90000).toISOString(),
  });
  await mutateWorkspace(
    (local) => {
      for (let i = 0; i < 1001; i++) {
        const entry = makeEntry(local, String(i));
        entry.startedAt = new Date(Date.UTC(2011, 0, i + 1, 10)).toISOString();
        entry.endedAt = new Date(Date.UTC(2011, 0, i + 1, 11)).toISOString();
      }
    },
    { recording: await readRecordingView(), scope: { running: true } },
  );
  await assert.rejects(syncGithub('synthetic-gitee-only'), /Gitee/);
  const state = await readState();
  assert.equal(state.flight, null);
  assert.equal(state.workspace.entries.length, 1002);
  assert.equal(api.posts, 0);
  assert.equal(api.treeReads, 0);
});

void test('Gitee incremental updates retain unrelated concurrent changes under the file-level guard', async () => {
  const w = createWorkspace();
  makeEntry(w, 'base');
  const api = server(w);
  globalThis.fetch = api.fetch;
  await reset(w, {
    baseline: clone(w),
    baselineHead: api.head(),
    autoSync: false,
    linkedWorkspaceId: w.manifest.workspaceId,
    linkedRemoteKey: remoteKey(remote),
    approvedTarget: { key: remoteKey(remote), visibility: 'unknown' },
    lastSyncedAt: new Date(Date.now() - 90000).toISOString(),
  });
  const id = w.entries[0].id;
  const change = async (description) =>
    mutateWorkspace(
      (local) => {
        local.entries.find((e) => e.id === id).description = description;
      },
      { recording: await readRecordingView(), scope: { ids: [id] } },
    );
  await change('local edit');
  await syncGithub('synthetic-gitee-only');
  assert.equal(api.posts, 1);
  assert.equal(api.treeReads, 0);
  assert.equal(api.workspace().entries[0].description, 'local edit');
  await change('next edit');
  api.beforePost = () => {
    const peer = api.workspace();
    const added = makeEntry(peer, 'peer edit');
    added.startedAt = '2014-04-07T07:00:00Z';
    added.endedAt = '2014-04-07T07:10:00Z';
    api.commit(toFiles(peer), 'peer');
  };
  await syncGithub('synthetic-gitee-only');
  const final = await readState();
  assert.equal(api.posts, 2);
  assert.ok(api.treeReads > 0);
  assert.deepEqual(toFiles(final.baseline), toFiles(api.workspace()));
  assert.deepEqual(toFiles(final.workspace), toFiles(api.workspace()));
  assert.deepEqual(final.workspace.entries.map((e) => e.description).sort(), [
    'next edit',
    'peer edit',
  ]);
});

void test('Gitee manual pull applies a remote-only day with no full Web scan', async (t) => {
  const w = createWorkspace();
  makeEntry(w, 'base');
  const api = server(w);
  globalThis.fetch = api.fetch;
  await reset(w, {
    baseline: clone(w),
    baselineHead: api.head(),
    autoSync: false,
    linkedWorkspaceId: w.manifest.workspaceId,
    linkedRemoteKey: remoteKey(remote),
    approvedTarget: { key: remoteKey(remote), visibility: 'unknown' },
    lastSyncedAt: new Date(Date.now() - 90000).toISOString(),
  });
  const peer = clone(w);
  makeEntry(peer, 'second');
  api.commit(toFiles(peer), 'remote-only edit');
  const { IDBObjectStore } = await import('fake-indexeddb');
  const getAll = t.mock.method(IDBObjectStore.prototype, 'getAll');
  const cursor = t.mock.method(IDBObjectStore.prototype, 'openCursor');
  await syncGithub('synthetic-gitee-only');
  for (const mock of [getAll, cursor]) {
    assert.equal(
      mock.mock.calls.some((c) => c.this.name === 'entries'),
      false,
    );
  }
  assert.equal(api.posts, 0);
  assert.deepEqual(toFiles((await readState()).workspace), toFiles(peer));
});
