import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, clone, updateEntry } from '../../lib/core.ts';
import {
  initialState,
  mutateWorkspace,
  readState,
  transact,
  backup,
  restoreBackupState,
  remoteKey,
  applyConflict,
} from '../../lib/browser-store.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
} from '../../lib/desktop-state.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import { createNativeCredentials } from '../../lib/platform/credentials.ts';
import { saveCredential, readCredential } from '../../lib/github-credential.ts';
import {
  githubRemoteFromKey,
  reconnectRemote,
  saveConnectionCredential,
  saveGithubConnection,
  availableCredential,
} from '../../lib/github-connection.ts';
import { syncGithub } from '../fixtures/approved-sync.mjs';
import { syntheticRepository } from '../fixtures/synthetic-repository.mjs';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    onLine: true,
    locks: { request: async (_key, _options, run) => run({}) },
  },
});
const config = {
  provider: 'github',
  owner: 'synthetic',
  repo: 'restore-qa',
  branch: 'main',
};
const key = remoteKey(config);
const other = { ...config, branch: 'qa/other' };
async function reset() {
  storage.clear();
  return transact((s) => {
    for (const name of Object.keys(s)) delete s[name];
    Object.assign(s, initialState());
  });
}
const remember = () =>
  saveCredential({ key, token: 'synthetic-token', remembered: true });

void test('reconnection identity accepts slash/Unicode branches and rejects malformed or non-GitHub identities', () => {
  assert.deepEqual(githubRemoteFromKey('github:Example/time-data:qa/旅行'), {
    provider: 'github',
    owner: 'Example',
    repo: 'time-data',
    branch: 'qa/旅行',
  });
  for (const input of [
    null,
    '',
    'git:ssh://example/data',
    'github:a/..:main',
    'github:a/b:../main',
    'github:a/b:qa//test',
    'github:a/b:main.lock',
    'github:a/b:main\n',
    'github:a/b:feature:bad',
    'github:a/b:qa/.hidden',
    'github:a/b:qa/has space',
    'github:a/b:qa/@{1}',
  ])
    assert.equal(githubRemoteFromKey(input), null, input);
  assert.equal(
    reconnectRemote({
      ...initialState(),
      remote: config,
      linkedRemoteKey: key,
    }),
    null,
  );
  assert.equal(
    reconnectRemote({
      ...initialState(),
      nativeRemoteUrl: 'ssh://example',
      linkedRemoteKey: key,
    }),
    null,
  );
});

void test('restored connection suggestion survives Web/native metadata reload without connecting or exporting credentials', async () => {
  await reset();
  const saved = await remember();
  const original = await transact((s) => {
    s.remote = config;
    s.baseline = clone(s.workspace);
    s.linkedRemoteKey = key;
  });
  const exported = backup(original);
  assert.equal(JSON.stringify(exported).includes(saved.token), false);
  await transact((s) => restoreBackupState(s, exported), { forceBackup: true });
  const restored = await readState();
  assert.equal(restored.remote, null);
  assert.deepEqual(reconnectRemote(restored), config);
  const disk = encodeDesktopState(restored, null);
  const reopened = decodeDesktopState(
    { ...disk, version: '1', path: '/synthetic' },
    initialState,
    mutateWorkspace,
  );
  assert.deepEqual(reconnectRemote(reopened), config);
  assert.equal(reopened.remote, null);
  assert.deepEqual(readCredential(key), saved);
  assert.equal(JSON.stringify(disk).includes(saved.token), false);
});

void test('blank reconnect reuses exact repository token without a secure-storage write; another branch cannot reuse it', async () => {
  await reset();
  const port = getPlatform().credentials;
  let disk = null;
  let writes = 0;
  const invoke = async (command, args) => {
    if (command === 'credential_read') return disk;
    assert.equal(command, 'credential_write');
    writes++;
    disk = args.value.token ? clone(args.value) : null;
  };
  try {
    getPlatform().credentials = createNativeCredentials(invoke, true);
    const saved = await remember();
    // Recreate the adapter to model an app restart and secure-storage bootstrap.
    getPlatform().credentials = createNativeCredentials(invoke, true);
    await getPlatform().credentials.bootstrap();
    const result = await saveGithubConnection(config, '', true);
    assert.deepEqual(result.credential, saved);
    assert.equal(writes, 1);
    assert.equal(remoteKey((await readState()).remote), key);
    await assert.rejects(
      saveGithubConnection(other, '', true),
      (e) => e.code === 'sync.tokenRequired',
    );
    assert.equal(writes, 1);
    assert.equal(remoteKey((await readState()).remote), key);
  } finally {
    getPlatform().credentials = port;
  }
});

void test('session-only reuse works until revocation; blank input never deletes or revives a cleared credential', async () => {
  await reset();
  const temporary = await saveCredential({
    key,
    token: 'synthetic-session',
    remembered: false,
  });
  assert.equal(readCredential(key).token, '');
  assert.deepEqual(
    await saveConnectionCredential(key, '', false, temporary),
    temporary,
  );
  const cleared = await saveCredential({
    key: '',
    token: '',
    remembered: false,
  });
  assert.equal(availableCredential(key, temporary).token, '');
  await assert.rejects(
    saveConnectionCredential(key, '', true, temporary),
    (e) => e.code === 'sync.tokenRequired',
  );
  assert.equal(getPlatform().credentials.revision(), cleared.generation);
  await assert.rejects(
    saveGithubConnection(config, '', true),
    (e) => e.code === 'sync.tokenRequired',
  );
  assert.equal((await readState()).remote, null);
});

void test('credential storage failures do not activate a restored connection or fall back to plaintext', async () => {
  await reset();
  const port = getPlatform().credentials;
  try {
    getPlatform().credentials = createNativeCredentials(async () => {
      throw Error('locked');
    }, true);
    await getPlatform().credentials.bootstrap();
    await assert.rejects(
      saveGithubConnection(config, '', true),
      /手机安全凭据/,
    );
    await assert.rejects(
      saveGithubConnection(config, 'synthetic-new-token', true),
      /手机安全凭据/,
    );
    assert.equal((await readState()).remote, null);
    assert.equal(storage.size, 0);
  } finally {
    getPlatform().credentials = port;
  }
});

void test('busy, stale confirmation and intervening restoration prevent connection activation', async () => {
  await reset();
  await remember();
  const before = await readState();
  await transact((s) => {
    s.connectionRevision = 2;
  });
  await assert.rejects(
    saveGithubConnection(config, '', true, undefined, {
      workspaceId: before.workspace.manifest.workspaceId,
      connectionRevision: 0,
    }),
    (e) => e.code === 'sync.connectionChanged',
  );
  await transact((s) => {
    s.syncOwner = 'another-device';
  });
  await assert.rejects(
    saveGithubConnection(config, '', true),
    (e) => e.code === 'sync.busy',
  );
  await transact((s) => {
    s.syncOwner = null;
  });
  const port = getPlatform().credentials;
  try {
    getPlatform().credentials = {
      ...port,
      async save(value) {
        const saved = await port.save(value);
        // A second tab imports a workspace while the system keychain is open.
        await transact((s) => restoreBackupState(s, initialState().workspace));
        return saved;
      },
    };
    await assert.rejects(
      saveGithubConnection(config, 'synthetic-replacement', true),
      (e) => e.code === 'sync.connectionChanged',
    );
    assert.equal((await readState()).remote, null);
  } finally {
    getPlatform().credentials = port;
  }
});

void test('reconnection merges an old snapshot with remote edits, preserves both conflict candidates and writes only after resolution', async () => {
  await reset();
  await remember();
  const original = await transact((s) => {
    addEntry(
      s.workspace,
      {
        startedAt: '2026-09-17T01:00:00Z',
        endedAt: '2026-09-17T02:00:00Z',
        timeZone: 'UTC',
        description: 'restored A',
      },
      s.deviceId,
    );
    s.remote = config;
    s.linkedRemoteKey = key;
    s.linkedWorkspaceId = s.workspace.manifest.workspaceId;
    s.baseline = clone(s.workspace);
    s.autoSync = false;
  });
  const remote = clone(original.workspace);
  updateEntry(remote, remote.entries[0].id, { description: 'remote B' });
  addEntry(
    remote,
    {
      startedAt: '2026-09-17T03:00:00Z',
      endedAt: '2026-09-17T04:00:00Z',
      timeZone: 'UTC',
      description: 'remote-only record',
    },
    'other-device',
  );
  const api = syntheticRepository(remote);
  await transact((s) => restoreBackupState(s, backup(original)), {
    forceBackup: true,
  });
  assert.equal(api.requests, 0);
  const saved = await saveGithubConnection(
    reconnectRemote(await readState()),
    '',
    true,
  );
  assert.equal(saved.state.autoSync, false);
  assert.equal(api.requests, 0);
  await assert.rejects(
    syncGithub(saved.credential.token),
    (e) => e.code === 'sync.conflicts',
  );
  assert.equal(api.commits, 0);
  const conflicted = await readState();
  assert.equal(conflicted.conflicts.length, 1);
  assert.equal(conflicted.conflicts[0].local.description, 'restored A');
  assert.equal(conflicted.conflicts[0].remote.description, 'remote B');
  assert.equal(conflicted.workspace.entries.length, 2);
  await transact((s) => applyConflict(s, s.conflicts[0].id, 'local'));
  await syncGithub(saved.credential.token);
  assert.equal(
    api.current().entries.find((e) => e.id === original.workspace.entries[0].id)
      .description,
    'restored A',
  );
  assert.ok(
    api.current().entries.some((e) => e.description === 'remote-only record'),
  );
  assert.equal(api.current().entries.length, 2);
  assert.equal((await readState()).autoSync, false);
});

async function linkedFixture() {
  await reset();
  await remember();
  const initial = await transact((s) => {
    addEntry(
      s.workspace,
      {
        startedAt: '2026-01-02T09:00:00Z',
        endedAt: '2026-01-02T10:00:00Z',
        timeZone: 'UTC',
        description: 'baseline',
      },
      s.deviceId,
    );
    s.remote = config;
    s.autoSync = false;
  });
  const api = syntheticRepository(initial.workspace);
  await syncGithub('synthetic-token');
  const state = await readState();
  assert.equal(state.baselineHead, 'h0');
  return { api, state, id: initial.workspace.entries[0].id };
}

void test('restored progress stays offline across a second export and reload, then merges independent fields against the verified older commit', async () => {
  const { api, state, id } = await linkedFixture();
  const exported = backup(state);
  updateEntry(exported.workspace, id, { description: 'offline change' });
  await mutateWorkspace((workspace) =>
    updateEntry(workspace, id, { endedAt: '2026-01-02T11:00:00.000Z' }),
  );
  await syncGithub('synthetic-token');
  const reads = api.requests;
  await transact((s) => restoreBackupState(s, exported), { forceBackup: true });
  const restored = await readState();
  assert.equal(restored.remote, null);
  assert.equal(restored.lastSyncedAt, null);
  assert.equal(restored.recoveryPending, true);
  const disk = encodeDesktopState(restored, null);
  const reopened = decodeDesktopState(
    { ...disk, version: '1', path: '/synthetic' },
    initialState,
    mutateWorkspace,
  );
  assert.equal(reopened.recoveryPending, true);
  await transact((s) => restoreBackupState(s, backup(reopened)));
  await saveGithubConnection(config, '', true);
  assert.equal(api.requests, reads);
  await syncGithub('synthetic-token');
  const final = await readState();
  assert.ok(!final.recoveryPending);
  assert.deepEqual(final.conflicts, []);
  assert.equal(api.current().entries[0].description, 'offline change');
  assert.equal(
    Date.parse(api.current().entries[0].endedAt),
    Date.parse('2026-01-02T11:00:00Z'),
  );
  assert.equal(api.commits, 2);
});

void test('an unverified backup cannot supply the response for the live commit or replay a staged upload', async () => {
  const { api, state, id } = await linkedFixture();
  const exported = backup(state);
  updateEntry(exported.recovery.baseline, id, {
    description: 'wrong common version',
  });
  await transact((s) => restoreBackupState(s, exported));
  await saveGithubConnection(config, '', true);
  await assert.rejects(
    syncGithub('synthetic-token'),
    (e) => e.code === 'backup.unverified',
  );
  assert.equal(api.commits, 0);
  assert.equal((await readState()).recoveryPending, true);
  await saveGithubConnection(other, 'new-branch-token', false);
  const moved = await readState();
  assert.equal(moved.baseline, null);
  assert.equal(moved.baselineHead, null);
  assert.ok(!moved.recoveryPending);
  await assert.rejects(syncGithub('new-branch-token'), /已更换数据仓库/);
  assert.equal(api.commits, 0);
});

void test('a restored lost receipt is found on Git and the saved upload plan is never executed', async () => {
  const { api, id } = await linkedFixture();
  await mutateWorkspace((workspace) =>
    updateEntry(workspace, id, { description: 'sent once' }),
  );
  api.afterCommit = () => {
    throw new TypeError('synthetic lost response');
  };
  await assert.rejects(syncGithub('synthetic-token'));
  assert.equal(api.commits, 1);
  const state = await readState();
  assert.ok(state.flight);
  state.flight.upload = { token: 'marker-private' };
  const file = backup(state);
  assert.ok(!JSON.stringify(file).includes('marker-private'));
  file.recovery.flight.upload = { commit: 'not-a-trusted-plan' };
  await transact((s) => restoreBackupState(s, file));
  assert.ok(!(await readState()).flight.upload);
  await saveGithubConnection(config, '', true);
  await syncGithub('synthetic-token');
  assert.equal(api.commits, 1);
  assert.equal((await readState()).flight, null);
  assert.equal(api.current().entries[0].description, 'sent once');
});

void test('private Git origins are excluded and workspace or branch changes cannot carry receipt state', async () => {
  const { state } = await linkedFixture();
  state.linkedRemoteKey = 'git:private-checkout';
  assert.ok(!JSON.stringify(backup(state)).includes('private-checkout'));
  const file = backup({ ...state, linkedRemoteKey: key });
  file.recovery.linkedWorkspaceId = 'not-this-workspace';
  await transact((s) => restoreBackupState(s, file));
  const restored = await readState();
  assert.equal(restored.baseline, null);
  assert.ok(!restored.recoveryPending);
  assert.equal(restored.remote, null);
});

void test('full transactions that modify a restored entry keep the first local change visible to sync', async () => {
  const { api, id } = await linkedFixture();
  await transact((s) => {
    updateEntry(s.workspace, id, { description: 'full transaction' });
    s.revision++;
  });
  await syncGithub('synthetic-token');
  assert.equal(api.current().entries[0].description, 'full transaction');
});

void test('conflict candidates survive offline restore without incidental connection metadata', async () => {
  const { state, id } = await linkedFixture();
  const file = backup(state);
  const base = state.workspace.entries[0];
  const c = {
    id: 'conflict',
    collection: 'entries',
    entityId: id,
    base,
    local: { ...base, description: 'local edit' },
    remote: { ...base, description: 'remote edit' },
    previousLocal: [base],
  };
  file.recovery.conflicts = [{ ...c, token: 'private-credential-marker' }];
  file.recovery.joinBackups = [
    {
      id: 'saved',
      createdAt: base.createdAt,
      workspace: state.workspace,
      baseline: null,
      targetWorkspaceId: state.workspace.manifest.workspaceId,
      token: 'private-credential-marker',
    },
  ];
  file.recovery.extraCredential = 'private-credential-marker';
  await transact((s) => restoreBackupState(s, file));
  const reopened = backup(await readState());
  assert.deepEqual(reopened.recovery.conflicts, [c]);
  assert.ok(!JSON.stringify(reopened).includes('private-credential-marker'));
});
