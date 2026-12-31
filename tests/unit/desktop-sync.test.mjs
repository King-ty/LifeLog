import { gitObjects } from '../fixtures/git-objects.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clone,
  createWorkspace,
  addEntry,
  toFiles,
  fromFiles,
  uid,
} from '../../lib/core.ts';
import {
  readState,
  mutateWorkspace,
  workspaceDirty,
  initialState,
  restoreBackupState,
} from '../../lib/browser-store.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
} from '../../lib/desktop-state.ts';
import { syncGithub, adoptRemote } from '../fixtures/approved-sync.mjs';
import { createNativeTransfer } from '../fixtures/native-transfer.mjs';

const config = {
  provider: 'github',
  owner: 'example',
  repo: 'data',
  branch: 'main',
};
const entry = (workspace, text, device = uid()) =>
  addEntry(
    workspace,
    {
      startedAt: '2025-01-01T09:00:00Z',
      endedAt: '2025-01-01T10:00:00Z',
      timeZone: 'UTC',
      description: text,
    },
    device,
  );

async function native(run, initial) {
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedFetch = globalThis.fetch;
  const state = initial || { ...initialState(), remote: config };
  let disk = encodeDesktopState(state, null),
    revision = 0;
  const host = {
    held: null,
    releaseCount: 0,
    commitCount: 0,
    beforeCommit: null,
    // Rust serde_json returns object keys in sorted order, including the
    // cached baseline metadata. Keep this boundary faithful to native IPC.
    snapshot: () =>
      JSON.parse(
        JSON.stringify(
          { ...disk, version: String(revision), path: '/synthetic' },
          (_key, value) =>
            value && typeof value === 'object' && !Array.isArray(value)
              ? Object.fromEntries(
                  Object.keys(value)
                    .sort()
                    .map((key) => [key, value[key]]),
                )
              : value,
        ),
      ),
    raw(files) {
      disk = { files, meta: null };
      revision++;
    },
    external(fn) {
      const current = decodeDesktopState(host.snapshot(), initialState);
      fn(current);
      disk = encodeDesktopState(current, disk.meta);
      revision++;
    },
  };
  const transfer = createNativeTransfer({
    read: () => ({ files: disk.files, meta: disk.meta }),
    writeMeta: (meta) => {
      disk = { files: disk.files, meta };
      revision++;
    },
    replace: (files, meta) => {
      disk = clone({ files, meta });
      revision++;
      host.commitCount++;
    },
    beforeCommit: async () => {
      if (!host.beforeCommit) return;
      const before = host.beforeCommit;
      host.beforeCommit = null;
      await before();
    },
  });
  globalThis.window = new EventTarget();
  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      if (command === 'workspace_transfer') return transfer(args.step);
      if (command === 'workspace_catalog') return null;
      if (command === 'workspace_read') return host.snapshot();
      if (command === 'workspace_commit') {
        if (host.beforeCommit) {
          const before = host.beforeCommit;
          host.beforeCommit = null;
          await before();
        }
        if (args.expected !== String(revision)) return null;
        disk = clone({ files: args.files, meta: args.meta });
        revision++;
        host.commitCount++;
        return host.snapshot();
      }
      if (command === 'sync_acquire') {
        if (host.held) throw new Error('Already held by CLI');
        host.held = uid();
        return host.held;
      }
      if (command === 'sync_release') {
        assert.equal(args.token, host.held);
        host.held = null;
        host.releaseCount++;
        return;
      }
      throw new Error('Unexpected native command ' + command);
    },
  };
  try {
    await run(host);
  } finally {
    globalThis.fetch = savedFetch;
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else delete globalThis.window;
  }
}

function remoteServer(workspace) {
  let head = 'h0';
  const objects = gitObjects();
  const history = new Map([
    [head, { files: toFiles(workspace), message: 'initial', parent: null }],
  ]);
  const api = {
    commits: 0,
    requests: 0,
    beforeRef: null,
    afterCommit: null,
    current: () => fromFiles(history.get(head).files),
  };
  const response = (value) =>
    new Response(JSON.stringify(value), {
      headers: { 'content-type': 'application/json' },
    });
  globalThis.fetch = async (url, init) => {
    api.requests++;
    const path = new URL(url).pathname;
    if (path.endsWith('/git/ref/heads/main')) {
      if (api.beforeRef) {
        const before = api.beforeRef;
        api.beforeRef = null;
        await before();
      }
      return response({ object: { sha: head } });
    }
    if (path.includes('/git/commits/')) {
      const oid = path.split('/').at(-1),
        commit = history.get(oid);
      return response({
        tree: { sha: oid },
        message: commit.message,
        parents: commit.parent ? [{ sha: commit.parent }] : [],
      });
    }
    if (path.includes('/git/trees/')) {
      const oid = path.split('/').at(-1);
      return response({ tree: objects.tree(history.get(oid).files) });
    }
    if (path.includes('/git/blobs/'))
      return response(objects.blob(path.split('/').at(-1)));
    assert.equal(path, '/graphql');
    const input = JSON.parse(init.body).variables.input;
    assert.equal(input.expectedHeadOid, head);
    const files = clone(history.get(head).files);
    for (const file of input.fileChanges.additions)
      files[file.path] = Buffer.from(file.contents, 'base64').toString();
    for (const file of input.fileChanges.deletions) delete files[file.path];
    const parent = head;
    head = 'h' + ++api.commits;
    history.set(head, { files, message: input.message.body, parent });
    if (api.afterCommit) {
      const after = api.afterCommit;
      api.afterCommit = null;
      await after();
    }
    return response({
      data: { createCommitOnBranch: { commit: { oid: head } } },
    });
  };
  return api;
}

void test('native transaction retries against CLI changes and preserves both writes', async () => {
  await native(async (host) => {
    host.beforeCommit = () =>
      host.external((s) => {
        entry(s.workspace, 'CLI change', s.deviceId);
        s.revision++;
        s.localRevision++;
      });
    await mutateWorkspace((workspace, s) =>
      entry(workspace, 'desktop change', s.deviceId),
    );
    const result = await readState();
    assert.deepEqual(
      result.workspace.entries.map((e) => e.description).sort(),
      ['CLI change', 'desktop change'],
    );
    assert.equal(result.localRevision, 2);
    assert.equal(result.revision, 2);
    assert.equal(host.commitCount, 1);
  });
});

void test('native read initializes a raw portable repository once and shares its device identity afterward', async () => {
  await native(async (host) => {
    const workspace = createWorkspace();
    entry(workspace, 'Git history');
    host.raw(toFiles(workspace));
    const [first, second] = await Promise.all([readState(), readState()]);
    assert.equal(first.deviceId, second.deviceId);
    assert.deepEqual(toFiles(first.workspace), toFiles(workspace));
    assert.equal((await readState()).deviceId, first.deviceId);
    assert.ok(host.snapshot().meta);
  });
});

void test('native baseline serialization cannot generate empty remote commits', async () => {
  const workspace = createWorkspace();
  entry(workspace, 'unchanged shared entry');
  await native(
    async () => {
      const api = remoteServer(workspace);
      for (let i = 0; i < 3; i++) await syncGithub('synthetic-token');
      assert.equal(api.commits, 0);
      assert.equal(workspaceDirty(await readState()), false);
    },
    { ...initialState(), workspace: clone(workspace), remote: config },
  );
});

void test('desktop sync respects a CLI lease without releasing it or making network requests', async () => {
  await native(async (host) => {
    const api = remoteServer(createWorkspace());
    host.held = 'CLI-token';
    await assert.rejects(syncGithub('synthetic-token'), /CLI 正在同步/);
    assert.equal(host.held, 'CLI-token');
    assert.equal(host.releaseCount, 0);
    assert.equal(api.requests, 0);
  });
});

void test('native sync keeps a lost-response flight and confirms it before sending later CLI edits', async () => {
  const workspace = createWorkspace();
  const state = {
    ...initialState(),
    workspace: clone(workspace),
    remote: config,
  };
  entry(state.workspace, 'desktop entry', state.deviceId);
  await native(async (host) => {
    const api = remoteServer(workspace);
    api.afterCommit = () => {
      host.external((s) => {
        entry(s.workspace, 'later CLI entry', s.deviceId);
        s.revision++;
        s.localRevision++;
      });
      throw new Error('Response lost after acceptance');
    };
    await assert.rejects(syncGithub('synthetic-token'), /提交结果待确认/);
    assert.ok((await readState()).flight);
    assert.equal(host.held, null);
    await syncGithub('synthetic-token');
    const current = await readState();
    assert.equal(current.flight, null);
    assert.equal(workspaceDirty(current), false);
    assert.equal(api.commits, 2);
    assert.deepEqual(
      api
        .current()
        .entries.map((e) => e.description)
        .sort(),
      ['desktop entry', 'later CLI entry'],
    );
    assert.equal(host.releaseCount, 2);
  }, state);
});

void test('a CLI connection change during native sync cannot receive stale results or stale failure state', async () => {
  await native(async (host) => {
    const api = remoteServer(createWorkspace());
    api.beforeRef = () =>
      host.external((s) => {
        s.remote = { ...config, repo: 'other-repository' };
        s.connectionRevision = (s.connectionRevision || 0) + 1;
        s.revision++;
      });
    await assert.rejects(syncGithub('synthetic-token'), /变化/);
    const state = await readState();
    assert.equal(state.remote.repo, 'other-repository');
    assert.equal(state.autoBlocked || null, null);
    assert.equal(state.baseline, null);
    assert.equal(state.syncOwner, null);
    assert.equal(host.held, null);
    assert.equal(api.commits, 0);
  });
});

void test('remote replacement stops when CLI changes data during its backup and restore disconnects unsupported remotes', async () => {
  await native(async (host) => {
    const api = remoteServer(createWorkspace());
    await assert.rejects(
      adoptRemote('synthetic-token', async () => {
        host.external((s) => {
          entry(s.workspace, 'CLI edit during backup', s.deviceId);
          s.revision++;
          s.localRevision++;
        });
      }),
      /本机数据或连接发生变化/,
    );
    assert.equal(
      (await readState()).workspace.entries[0].description,
      'CLI edit during backup',
    );
    assert.equal(api.requests, 0);
    assert.equal(host.held, null);
    const value = host.snapshot();
    value.meta.remote = { url: 'git@gitee.com:owner/data.git', branch: 'main' };
    const unsupported = decodeDesktopState(value, initialState);
    const backupWorkspace = clone(unsupported.workspace);
    restoreBackupState(unsupported, backupWorkspace);
    assert.equal(encodeDesktopState(unsupported, value.meta).meta.remote, null);
  });
});
