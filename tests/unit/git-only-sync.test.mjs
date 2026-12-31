import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  readdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installWebLocks } from '../fixtures/github-server.mjs';
import { syncGithub as syncRaw } from '../../lib/github.ts';
import { createNativeGit } from '../../lib/platform/native-git.ts';
import {
  initialState,
  mutateWorkspace,
  readState,
  transact,
  workspaceDirty,
} from '../../lib/browser-store.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import {
  addEntry,
  clone,
  createWorkspace,
  toFiles,
  uid,
} from '../../lib/core.ts';
import { remoteIdentityKey } from '../../lib/remote-target.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
} from '../../lib/desktop-state.ts';

installWebLocks();
const platform = getPlatform();
const git = (cwd, args, env = {}) =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.invalid',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.invalid',
      ...env,
    },
  }).trimEnd();
const catBlob = (cwd, sha) =>
  execFileSync('git', ['-C', cwd, 'cat-file', 'blob', sha], {
    encoding: 'utf8',
  });
const maybeGit = (cwd, args) => {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: process.env,
    }).trimEnd();
  } catch {
    return null;
  }
};
const tmp = () => mkdtempSync(join(tmpdir(), 'lifelog-git-only-'));

function seedCommit(dir, files, parent, message = 'seed') {
  const idx = join(dir, `.seed-index-${uid()}`);
  const env = { GIT_INDEX_FILE: idx };
  if (parent) git(dir, ['read-tree', `${parent}^{tree}`], env);
  for (const [path, content] of Object.entries(files)) {
    const blob = execFileSync(
      'git',
      ['-C', dir, 'hash-object', '-w', '--stdin'],
      {
        input: content,
        encoding: 'utf8',
      },
    ).trim();
    git(
      dir,
      ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`],
      env,
    );
  }
  const tree = git(dir, ['write-tree'], env);
  const commit = git(
    dir,
    ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message],
    env,
  );
  return commit;
}

function add(w, description, day = 0) {
  const stamp = Date.UTC(2024, 0, 1 + day, 9);
  addEntry(
    w,
    {
      startedAt: new Date(stamp).toISOString(),
      endedAt: new Date(stamp + 3_600_000).toISOString(),
      timeZone: 'UTC',
      description,
      categoryId: w.categories[0].id,
      tags: [],
    },
    uid(),
  );
}

// A real-git implementation of the NativeGit port for bare folders on disk
// (no cargo needed); mirrors the contract verified against the Rust crate in
// scripts/verify-local-git.mjs.
function diskGit({ beforePush } = {}) {
  let current;
  const initialized = new Set();
  const targetDir = (c) => c.path;
  const headOf = (dir, branch) =>
    maybeGit(dir, ['rev-parse', '--verify', `refs/heads/${branch}`]);
  const filesOf = (dir, head) => {
    if (!head) return {};
    const out = git(dir, [
      'ls-tree',
      '-r',
      '--format=%(path)%x00%(objectname)',
      head,
    ]);
    const files = {};
    for (const line of out.split('\n').filter(Boolean)) {
      const [path, sha] = line.split('\0');
      files[path] = { sha, text: catBlob(dir, sha) };
    }
    return files;
  };
  const inspectDir = (dir, branch) => {
    if (!existsSync(dir) || readdirSync(dir).length === 0)
      return {
        kind: 'path',
        state: 'empty-dir',
        hasBranch: false,
        exists: existsSync(dir),
        sshSupported: false,
      };
    const bare = maybeGit(dir, ['rev-parse', '--is-bare-repository']);
    if (bare === null)
      return {
        kind: 'path',
        state: 'not-git',
        hasBranch: false,
        exists: true,
        sshSupported: false,
      };
    const head = headOf(dir, branch);
    const hasCommits = maybeGit(dir, ['rev-list', '-n', '1', '--all']) !== '';
    if (!head)
      return {
        kind: 'path',
        state: hasCommits ? 'empty-branch' : 'empty-repo',
        hasBranch: false,
        exists: true,
        isBare: bare === 'true',
        sshSupported: false,
      };
    const manifestText = maybeGit(dir, ['show', `${head}:manifest.json`]);
    let manifest = null;
    try {
      manifest = manifestText ? JSON.parse(manifestText) : null;
    } catch {
      manifest = null;
    }
    const state = !manifest
      ? 'foreign'
      : manifest.format === 'timelog'
        ? 'ours'
        : 'unsupported';
    return {
      kind: 'path',
      state,
      hasBranch: true,
      exists: true,
      isBare: bare === 'true',
      sshSupported: false,
      head,
      tree: git(dir, ['rev-parse', `${head}^{tree}`]),
      manifest: manifestText,
      format: manifest?.format ?? null,
      workspaceId: manifest?.workspaceId ?? null,
      requiredFeatures: manifest?.requiredFeatures ?? [],
    };
  };
  const foreignGuard = (dir, head) => {
    if (!head) return;
    const raw = maybeGit(dir, ['show', `${head}:manifest.json`]);
    if (!raw || JSON.parse(raw)?.format !== 'timelog')
      throw new Error('git.foreignRepository');
  };
  const commit = async (config, head, batchId, changes, check, gitOnly) => {
    const dir = targetDir(config);
    if (head !== null && current?.tip?.head !== head)
      return gitOnly
        ? { status: 'rejected', reason: 'expected head changed' }
        : null;
    if (
      head === null &&
      !initialized.has(dir) &&
      !maybeGit(dir, ['rev-parse', '--git-dir'])
    )
      return gitOnly ? { status: 'unavailable' } : null;
    await check();
    beforePush?.();
    const live = headOf(dir, config.branch);
    if (head !== live)
      return gitOnly
        ? { status: 'rejected', reason: 'expected head changed' }
        : { rejected: 'expected head changed' };
    foreignGuard(dir, live);
    const files = filesOf(dir, live);
    const next = { ...files };
    for (const c of changes) {
      if ('content' in c) next[c.path] = { text: c.content };
      else delete next[c.path];
    }
    const map = Object.fromEntries(
      Object.entries(next).map(([p, v]) => [p, v.text]),
    );
    const commitOid = seedCommit(
      dir,
      map,
      live,
      `LifeLog · 更新时间记录\n\nTimeFlow-Batch: ${batchId}`,
    );
    // Atomic compare-and-swap; never overwrites a moved branch.
    const zero = '0'.repeat(40);
    git(dir, [
      'update-ref',
      `refs/heads/${config.branch}`,
      commitOid,
      live ?? zero,
    ]);
    initialized.delete(dir);
    return gitOnly ? { status: 'ok', oid: commitOid } : { oid: commitOid };
  };
  return {
    objects(config) {
      const tip =
        current?.key === remoteIdentityKey(config) ? current.tip : undefined;
      if (!tip) return;
      const dir = targetDir(config);
      return {
        tip,
        async commit(id) {
          const tree = maybeGit(dir, ['rev-parse', `${id}^{tree}`]);
          if (!tree) return;
          const message = git(dir, ['log', '-1', '--format=%B', id]);
          return { tree: { sha: tree }, message };
        },
        async tree(id) {
          const lines = git(dir, ['ls-tree', '--long', id])
            .split('\n')
            .filter(Boolean);
          return {
            tree: lines.map((l) => {
              const [meta, path] = l.split('\t');
              const [_mode, type, sha, size] = meta.trim().split(/\s+/);
              return {
                path,
                type,
                sha,
                ...(type === 'blob' ? { size: Number(size) } : {}),
              };
            }),
          };
        },
        async blobs(oids) {
          return oids.map((o) => catBlob(dir, o));
        },
      };
    },
    async inspect(config) {
      return inspectDir(targetDir(config), config.branch);
    },
    async initEmpty(config) {
      const dir = targetDir(config);
      mkdirSync(dir, { recursive: true });
      git(dir, ['init', '--bare', '--initial-branch=main']);
      initialized.add(dir);
      current = { key: remoteIdentityKey(config), tip: undefined };
    },
    async fetchGit(config) {
      const dir = targetDir(config);
      const head = headOf(dir, config.branch);
      if (!head) {
        current = { key: remoteIdentityKey(config), tip: undefined };
        return { status: 'empty' };
      }
      const tip = { head, tree: git(dir, ['rev-parse', `${head}^{tree}`]) };
      current = { key: remoteIdentityKey(config), tip };
      return { status: 'ok', ...tip };
    },
    pushGit(config, head, batchId, changes, check) {
      return commit(config, head, batchId, changes, check, true);
    },
    async fetch(config) {
      const r = await this.fetchGit(config);
      return r.status === 'ok' ? r.head : undefined;
    },
    async commit(config, _token, head, batchId, changes, check) {
      return commit(config, head, batchId, changes, check, false);
    },
    async bytes() {
      return 0;
    },
    async clear() {
      current = undefined;
      return true;
    },
  };
}

let apiCalls = 0;
platform.fetch = async () => {
  apiCalls++;
  throw new Error('API forbidden for git-only targets');
};

async function resetDevice(config, workspace) {
  const base = initialState();
  await transact((s) => {
    for (const k of Object.keys(s)) delete s[k];
    Object.assign(s, clone(base), { remote: config, workspace });
  });
  await platform.syncCache.clearBodies();
}
const record = (text) => mutateWorkspace((w) => add(w, text));

void test('empty folder requires review; declining writes nothing, confirming initializes and converges', async () => {
  const folder = join(tmp(), 'sync.git');
  const config = { kind: 'path', path: folder, branch: 'main' };
  platform.git = diskGit();
  const w = createWorkspace();
  add(w, 'local-a');
  await resetDevice(config, w);
  const before = apiCalls;
  await assert.rejects(
    syncRaw('', {
      review: async () => {
        throw new Error('declined');
      },
    }),
  );
  assert.equal(
    existsSync(folder),
    false,
    'declining must not create or initialize the folder',
  );
  const kinds = [];
  await syncRaw('', {
    review: async (req) => {
      kinds.push(req.kind);
    },
  });
  assert.ok(kinds.includes('init-local'));
  const state = await readState();
  assert.equal(workspaceDirty(state), false);
  assert.ok(state.baselineHead);
  assert.equal(state.approvedTarget.visibility, 'local');
  const tracked = git(folder, ['ls-tree', '-r', '--name-only', 'main'])
    .split('\n')
    .filter(Boolean);
  assert.ok(tracked.includes('manifest.json'));
  assert.ok(tracked.every((p) => !p.startsWith('.git')));
  // Second sync (after approval) asks no init prompt and is idempotent.
  const secondPrompts = [];
  await record('local-b');
  await syncRaw('', {
    review: async (req) => {
      secondPrompts.push(req.kind);
    },
  });
  assert.deepEqual(secondPrompts, []);
  const after = await readState();
  assert.equal(after.workspace.entries.length, 2);
  // A fresh device (same state keyspace) pulls both records from the repo.
  await resetDevice(config, createWorkspace());
  await syncRaw('', { review: async () => {} });
  const joined = await readState();
  assert.deepEqual(joined.workspace.entries.map((e) => e.description).sort(), [
    'local-a',
    'local-b',
  ]);
  assert.equal(apiCalls, before, 'no API calls for git-only targets');
});

void test('two devices converge through one repository and preserve user files and foreign guard', async () => {
  const dir = tmp();
  const folder = join(dir, 'repo.git');
  mkdirSync(folder);
  git(folder, ['init', '--bare', '--initial-branch=main']);
  const first = seedCommit(
    folder,
    { 'README.md': 'user docs\n', 'notes/todo.txt': 'mine\n' },
    null,
    'init',
  );
  const ws = createWorkspace();
  add(ws, 'seed');
  const withManifest = seedCommit(folder, toFiles(ws), first, 'lifelog');
  git(folder, ['update-ref', 'refs/heads/main', withManifest]);
  const config = { kind: 'path', path: folder, branch: 'main' };
  platform.git = diskGit();
  await resetDevice(config, createWorkspace());
  await syncRaw('', { review: async () => {} });
  await record('from-a');
  await syncRaw('', { review: async () => {} });
  // Peer device adds its own record on top of the published state.
  const peer = (await readState()).workspace;
  add(peer, 'from-peer');
  const peerCommit = seedCommit(
    folder,
    toFiles(peer),
    git(folder, ['rev-parse', 'main']),
    'peer',
  );
  git(folder, ['update-ref', 'refs/heads/main', peerCommit]);
  await record('from-a-2');
  await syncRaw('', { review: async () => {} });
  const merged = await readState();
  assert.deepEqual(merged.workspace.entries.map((e) => e.description).sort(), [
    'from-a',
    'from-a-2',
    'from-peer',
    'seed',
  ]);
  // User files stay intact and untouched.
  assert.equal(git(folder, ['show', 'main:README.md']), 'user docs');
  assert.equal(git(folder, ['show', 'main:notes/todo.txt']), 'mine');
  // A non-LifeLog repo is refused without touching it.
  const foreign = join(tmp(), 'foreign.git');
  mkdirSync(foreign);
  git(foreign, ['init', '--bare', '--initial-branch=main']);
  const fhead = seedCommit(foreign, { 'a.txt': 'hi\n' }, null);
  git(foreign, ['update-ref', 'refs/heads/main', fhead]);
  const fcfg = { kind: 'path', path: foreign, branch: 'main' };
  await resetDevice(fcfg, ws);
  await assert.rejects(syncRaw('', { review: async () => {} }), (e) =>
    /不是 LifeLog 同步仓库|foreign/i.test(String(e.code || e.message)),
  );
  assert.equal(git(foreign, ['rev-parse', 'main']), fhead);
  assert.equal((await readState()).approvedTarget, undefined);
  // Non-empty non-git folder refused as well.
  const plain = join(tmp(), 'plain');
  mkdirSync(plain);
  writeFileSync(join(plain, 'keep.txt'), 'keep');
  await resetDevice({ kind: 'path', path: plain, branch: 'main' }, ws);
  await assert.rejects(syncRaw('', { review: async () => {} }));
  assert.deepEqual(readdirSync(plain), ['keep.txt']);
});

void test('concurrent writer during push triggers merge (stale) instead of overwrite; missing git port fails closed', async () => {
  const dir = tmp();
  const folder = join(dir, 'race.git');
  mkdirSync(folder);
  git(folder, ['init', '--bare', '--initial-branch=main']);
  const ws = createWorkspace();
  add(ws, 'base');
  git(folder, [
    'update-ref',
    'refs/heads/main',
    seedCommit(folder, toFiles(ws), null),
  ]);
  const config = { kind: 'path', path: folder, branch: 'main' };
  let raced = false;
  platform.git = diskGit({
    beforePush() {
      if (raced) return;
      raced = true;
      const peer = clone(ws);
      add(peer, 'peer-during-push');
      const c = seedCommit(
        folder,
        toFiles(peer),
        git(folder, ['rev-parse', 'main']),
        'race',
      );
      git(folder, ['update-ref', 'refs/heads/main', c]);
    },
  });
  await resetDevice(config, ws);
  await syncRaw('', { review: async () => {} });
  raced = false;
  await record('mine');
  await syncRaw('', { review: async () => {} });
  const state = await readState();
  assert.deepEqual(state.workspace.entries.map((e) => e.description).sort(), [
    'base',
    'mine',
    'peer-during-push',
  ]);
  delete platform.git;
  await record('offline-no-port');
  await assert.rejects(syncRaw('', { review: async () => {} }), (e) =>
    /不受支持|unsupported/i.test(String(e.code || e.message)),
  );
});

void test('API entry points are blocked for git-only targets even from direct calls', async () => {
  const { readRemote } = await import('../../lib/github.ts');
  const { commitFiles } = await import('../../lib/github-upload.ts');
  const { repoRoot } = await import('../../lib/github-snapshot.ts');
  const cfg = {
    kind: 'url',
    url: 'ssh://git@git.example.invalid/team/data.git',
    branch: 'main',
  };
  assert.throws(
    () => repoRoot(cfg),
    (e) => e.code === 'sync.apiUnavailable',
  );
  await assert.rejects(
    commitFiles(cfg, async () => ({}), '0'.repeat(40), 'b', []),
    (e) => e.code === 'sync.apiUnavailable',
  );
  delete platform.git;
  await assert.rejects(readRemote(cfg, ''));
});

void test('native-git bridge maps transport codes and forwards init flag', async () => {
  const seen = [];
  const head = 'a'.repeat(40),
    tree = 'b'.repeat(40),
    commit = 'c'.repeat(40);
  let mode = 'empty';
  const git = createNativeGit(async (_name, { operation }) => {
    const cmd = operation.command;
    seen.push(cmd);
    if (cmd.op === 'inspect') {
      if (mode === 'err') throw new Error('git.foreignRepository');
      return {
        kind: 'path',
        state: mode === 'empty' ? 'empty-dir' : 'ours',
        hasBranch: mode !== 'empty',
        sshSupported: false,
      };
    }
    if (cmd.op === 'initTarget')
      return { initialized: true, state: 'empty-repo' };
    if (cmd.op === 'fetch')
      return mode === 'empty' ? { empty: true } : { head, tree };
    if (cmd.op === 'stage') return { tree };
    if (cmd.op === 'push') {
      mode = 'filled';
      return { status: 'ok', oid: commit };
    }
    throw new Error('unexpected ' + cmd.op);
  });
  const cfg = { kind: 'path', path: '/tmp/lifelog-x', branch: 'main' };
  assert.equal((await git.inspect(cfg)).state, 'empty-dir');
  await git.initEmpty(cfg);
  assert.ok(
    seen.some((c) => c.op === 'initTarget' && c.confirmedEmpty === true),
  );
  assert.deepEqual(await git.fetchGit(cfg), { status: 'empty' });
  const pushed = await git.pushGit(
    cfg,
    null,
    'batch-1',
    [{ path: 'manifest.json', content: '{}' }],
    async () => {},
  );
  assert.deepEqual(pushed, { status: 'ok', oid: commit });
  assert.ok(seen.filter((c) => c.op === 'stage').every((c) => c.init === true));
  assert.equal(seen.find((c) => c.op === 'push').init, true);
  assert.deepEqual(await git.fetchGit(cfg), { status: 'ok', head, tree });
  mode = 'err';
  await assert.rejects(
    git.inspect(cfg),
    (e) => e.code === 'sync.foreignRepository',
  );
});

void test('desktop metadata round-trips local and URL git targets while keeping hosted format', () => {
  const local = {
    kind: 'path',
    path: '/tmp/lifelog-example/sync.git',
    branch: 'main',
  };
  const url = {
    kind: 'url',
    url: 'git@host.example.invalid:team/data.git',
    branch: 'dev',
  };
  for (const remote of [local, url]) {
    const state = {
      ...initialState(),
      workspace: createWorkspace(),
      remote,
      linkedRemoteKey: remoteIdentityKey(remote),
    };
    const encoded = encodeDesktopState(state, null);
    assert.equal(encoded.meta.remote.kind, remote.kind);
    const decoded = decodeDesktopState(
      { files: encoded.files, meta: encoded.meta, version: '', path: '' },
      initialState,
    );
    assert.deepEqual(decoded.remote, remote);
    assert.equal(decoded.linkedRemoteKey, remoteIdentityKey(remote));
  }
  const hosted = {
    provider: 'github',
    owner: 'King-ty',
    repo: 'data',
    branch: 'main',
  };
  const s = { ...initialState(), workspace: createWorkspace(), remote: hosted };
  const enc = encodeDesktopState(s, null);
  assert.deepEqual(enc.meta.remote, {
    url: 'https://github.com/King-ty/data.git',
    branch: 'main',
  });
  const dec = decodeDesktopState(
    { files: enc.files, meta: enc.meta, version: '', path: '' },
    initialState,
  );
  assert.deepEqual(dec.remote, hosted);
});
