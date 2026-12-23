import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createWorkspace, clone, uid, addEntry, toFiles } from '../../lib/core.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
  githubRemote,
} from '../../lib/desktop-state.ts';

function initial() {
  return {
    version: 1,
    revision: 0,
    workspace: createWorkspace(),
    deviceId: uid(),
    remote: null,
    baseline: null,
    baselineHead: null,
    conflicts: [],
    lastSyncedAt: null,
    flight: null,
    autoSync: true,
    localRevision: 0,
  };
}
const snapshot = (state, extra = {}) => ({
  files: toFiles(state.workspace),
  meta: { ...encodeDesktopState(state, null).meta, ...extra },
  version: 'opaque-native-CAS-version',
  path: '/unused',
});
function cli(path, args, ok = true) {
  const result = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      resolve('cli/timeflow.mjs'),
      '--path',
      path,
      ...args,
      '--json',
    ],
    { encoding: 'utf8' },
  );
  if (ok) assert.equal(result.status, 0, result.stderr);
  return result;
}
async function storeSnapshot(path, value) {
  for (const [name, content] of Object.entries(value.files)) {
    await mkdir(dirname(join(path, name)), { recursive: true });
    await writeFile(join(path, name), content);
  }
  await mkdir(join(path, '.timeflow-local'), { recursive: true });
  await writeFile(
    join(path, '.timeflow-local/state.json'),
    JSON.stringify(value.meta),
  );
}

void test('desktop recognizes exact GitHub HTTPS and SSH repositories without accepting credentials or lookalike hosts', () => {
  for (const url of [
    'https://github.com/Owner/re.po.git',
    'git@github.com:Owner/re.po.git',
    'ssh://git@github.com/Owner/re.po.git',
  ])
    assert.deepEqual(githubRemote({ url, branch: 'main' }), {
      provider: 'github',
      owner: 'Owner',
      repo: 're.po',
      branch: 'main',
    });
  for (const url of [
    'https://github.com.evil.test/owner/repo',
    'https://token@github.com/owner/repo',
    'https://github.com/owner/repo?token=x',
    'https://gitlab.com/owner/repo',
    'ssh://other@github.com/owner/repo',
    'https://github.com/owner/repo/extra',
    'https://github.com:1234/owner/repo',
    'file:///tmp/repo',
  ])
    assert.equal(githubRemote({ url, branch: 'main' }), null, url);
});

void test('desktop and CLI preserve one device, baseline, conflict state, flight and SSH authentication URL', () => {
  const state = initial();
  const remote = { url: 'git@github.com:Owner/records.git', branch: 'main' };
  const data = snapshot(state, {
    remote,
    revision: 12,
    localRevision: 9,
    baseline: clone(state.workspace),
    baselineHead: 'head',
    linkedRemote: JSON.stringify(remote),
    flight: {
      batchId: uid(),
      expectedHead: 'head',
      captured: state.workspace,
      sent: state.workspace,
    },
    futureExtension: { keep: true },
  });
  const decoded = decodeDesktopState(data, initial);
  assert.equal(decoded.deviceId, state.deviceId);
  assert.equal(decoded.localRevision, 9);
  assert.equal(decoded.linkedRemoteKey, 'github:owner/records:main');
  const saved = encodeDesktopState(decoded, data.meta);
  assert.deepEqual(saved.meta.remote, remote);
  assert.deepEqual(saved.meta.flight, data.meta.flight);
  assert.deepEqual(saved.meta.futureExtension, { keep: true });
  assert.deepEqual(saved.meta.baseline, data.meta.baseline);
  assert.equal(saved.meta.linkedRemote, JSON.stringify(remote));
  assert.equal(saved.meta.workspace, undefined);
});

void test('ordinary desktop edits retain unsupported CLI remotes; explicit disconnect and GitHub selection change them', () => {
  const data = snapshot(initial(), {
    remote: { url: 'git@gitlab.com:owner/repo.git', branch: 'dev' },
  });
  const state = decodeDesktopState(data, initial);
  assert.equal(state.remote, null);
  assert.equal(state.nativeRemoteUrl, data.meta.remote.url);
  state.revision++;
  assert.deepEqual(
    encodeDesktopState(state, data.meta).meta.remote,
    data.meta.remote,
  );
  state.remote = {
    provider: 'github',
    owner: 'new-owner',
    repo: 'new-repo',
    branch: 'main',
  };
  assert.deepEqual(encodeDesktopState(state, data.meta).meta.remote, {
    url: 'https://github.com/new-owner/new-repo.git',
    branch: 'main',
  });
  state.remote = null;
  delete state.nativeRemoteUrl;
  assert.equal(encodeDesktopState(state, data.meta).meta.remote, null);
});

void test('old CLI metadata derives local revisions and rejects unsupported metadata or missing portable files', () => {
  const data = snapshot(initial(), { revision: 7 });
  delete data.meta.localRevision;
  assert.equal(decodeDesktopState(data, initial).localRevision, 7);
  assert.throws(
    () => decodeDesktopState({ ...data, files: {} }, initial),
    /未覆盖/,
  );
  assert.throws(
    () =>
      decodeDesktopState(
        { ...data, meta: { ...data.meta, version: 99 } },
        initial,
      ),
    /未覆盖/,
  );
  assert.equal(
    decodeDesktopState(
      { files: {}, meta: null, version: 'new', path: '/unused' },
      initial,
    ).revision,
    0,
  );
});

void test('a cloned portable Git workspace receives new local metadata without altering its records', () => {
  const source = initial();
  addEntry(
    source.workspace,
    {
      startedAt: '2025-01-01T09:00:00Z',
      endedAt: '2025-01-01T10:00:00Z',
      timeZone: 'UTC',
      description: 'portable history',
    },
    source.deviceId,
  );
  const files = toFiles(source.workspace);
  const state = decodeDesktopState(
    { files, meta: null, version: 'raw-data', path: '/unused' },
    initial,
  );
  assert.deepEqual(state.workspace, source.workspace);
  assert.notEqual(state.deviceId, source.deviceId);
  assert.equal(state.baseline, null);
  assert.deepEqual(encodeDesktopState(state, null).files, files);
});

void test('CLI stops a desktop-created timer on the same device and exposes its revision for desktop auto sync', async () => {
  const path = await mkdtemp(join(tmpdir(), 'timeflow-desktop-cli-'));
  try {
    const state = initial();
    const entry = addEntry(
      state.workspace,
      {
        startedAt: '2025-01-01T09:00:00Z',
        endedAt: null,
        timeZone: 'UTC',
        description: 'desktop timer',
        source: 'timer',
      },
      state.deviceId,
    );
    await storeSnapshot(path, snapshot(state));
    assert.equal(cli(path, ['start'], false).status, 2);
    cli(path, ['stop', '--text', 'finished in CLI']);
    const entries = JSON.parse(cli(path, ['list']).stdout);
    assert.equal(entries[0].id, entry.id);
    assert.equal(entries[0].description, 'finished in CLI');
    assert.ok(entries[0].endedAt);
    const meta = JSON.parse(
      await readFile(join(path, '.timeflow-local/state.json'), 'utf8'),
    );
    assert.equal(meta.deviceId, state.deviceId);
    assert.equal(meta.localRevision, 1);
    assert.equal(meta.revision, 1);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});

void test('CLI preserves desktop uncertain commits and blocks changing transport until desktop confirms them', async () => {
  const path = await mkdtemp(join(tmpdir(), 'timeflow-desktop-flight-'));
  try {
    const state = initial();
    state.remote = {
      provider: 'github',
      owner: 'owner',
      repo: 'records',
      branch: 'main',
    };
    state.flight = {
      batchId: uid(),
      expectedHead: 'head',
      captured: state.workspace,
      sent: state.workspace,
    };
    await storeSnapshot(path, snapshot(state));
    assert.match(cli(path, ['sync'], false).stderr, /尚未确认/);
    assert.match(
      cli(path, ['remote', 'set', '/different/repository'], false).stderr,
      /尚未确认/,
    );
    cli(path, ['start', '--text', 'still records offline']);
    assert.equal(
      JSON.parse(cli(path, ['export']).stdout).recovery.flight.batchId,
      state.flight.batchId,
    );
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});

void test('CLI respects a live native lock and safely reclaims a confirmed dead native owner', async () => {
  const path = await mkdtemp(join(tmpdir(), 'timeflow-native-lock-'));
  try {
    cli(path, ['init']);
    const lockPath = join(path, '.timeflow-local/write.lock');
    await mkdir(lockPath);
    await writeFile(join(lockPath, 'pid'), String(process.pid));
    const token = uid();
    await writeFile(join(lockPath, 'token'), token);
    assert.equal(cli(path, ['status'], false).status, 3);
    assert.equal(await readFile(join(lockPath, 'token'), 'utf8'), token);
    const dead = spawnSync(
      process.execPath,
      ['-e', 'process.stdout.write(String(process.pid))'],
      { encoding: 'utf8' },
    );
    assert.equal(dead.status, 0);
    await writeFile(join(lockPath, 'pid'), dead.stdout);
    cli(path, ['status']);
    await assert.rejects(readFile(join(lockPath, 'pid'), 'utf8'), {
      code: 'ENOENT',
    });
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});
