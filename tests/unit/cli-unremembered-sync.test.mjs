import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openCliSession } from '../../legacy/cli/shared/session.ts';
import {
  saveSharedConnection,
  syncWithReview,
} from '../../legacy/cli/shell/sync-helpers.mjs';
import { readCredential } from '../../lib/github-credential.ts';
import { remoteIdentityKey } from '../../lib/remote-target.ts';

// One process/file shares the platform host binding; ephemeral vault isolates
// keychain state without touching the real OS keychain.
const root = await mkdtemp(join(tmpdir(), 'lifelog-unrem-'));
const hosted = (repo) => ({
  provider: 'github',
  owner: 'example',
  repo,
  branch: 'main',
});
const syncArgs = { review: async () => {}, forceJoin: false };
const stubSync = (calls) => async (token, opts) => {
  assert.equal(opts.credentialValid(), true);
  calls.push({ token, forceJoin: opts.forceJoin });
  return { synced: true };
};

void test('explicit --remember false persists connection, clears stored token, and per-run tokens sync without persisting', async () => {
  try {
    // Initialize the workspace files with a separate CLI process; the vault
    // stays isolated inside this test process.
    const dir = join(root, 'main-ws');
    const init = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/lifelog.mjs'),
        '--path',
        dir,
        'init',
        '--json',
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, LIFELOG_HOST_EPHEMERAL_VAULT: '1' },
      },
    );
    assert.equal(init.status, 0, init.stderr);
    const session = await openCliSession({ dir, ephemeralVault: true });
    const remote1 = hosted('r1');
    const k1 = remoteIdentityKey(remote1);
    await saveSharedConnection({
      session,
      remote: remote1,
      token: 'synthetic-run-token-1',
      remember: false,
      rememberExplicit: true,
    });
    const view = await session.readView();
    assert.equal(view.remote?.repo, 'r1');
    assert.equal(readCredential(k1).token, '', 'supplied token not stored');
    await assert.rejects(
      syncWithReview({ session, ...syncArgs, syncGithubImpl: stubSync([]) }),
      (e) => e.code === 'sync.tokenRequired',
    );
    const calls = [];
    await syncWithReview({
      session,
      ...syncArgs,
      oneOffToken: 'synthetic-run-token-2',
      remember: false,
      syncGithubImpl: stubSync(calls),
    });
    assert.deepEqual(calls, [
      { token: 'synthetic-run-token-2', forceJoin: false },
    ]);
    assert.equal(
      readCredential(k1).token,
      '',
      'per-run token still not stored',
    );
    // sync --token T --remember true stores explicitly; then bare sync reuses it.
    await syncWithReview({
      session,
      ...syncArgs,
      oneOffToken: 'synthetic-remembered-token',
      remember: true,
      syncGithubImpl: stubSync(calls),
    });
    assert.equal(readCredential(k1).token, 'synthetic-remembered-token');
    const reused = [];
    await syncWithReview({
      session,
      ...syncArgs,
      syncGithubImpl: stubSync(reused),
    });
    assert.equal(reused.at(-1)?.token, 'synthetic-remembered-token');
    // Explicit unremembered re-connect clears stored credential.
    await saveSharedConnection({
      session,
      remote: remote1,
      token: 'ignored-new',
      remember: false,
      rememberExplicit: true,
    });
    assert.equal(readCredential(k1).token, '');
    await assert.rejects(
      syncWithReview({ session, ...syncArgs, syncGithubImpl: stubSync([]) }),
      (e) => e.code === 'sync.tokenRequired',
    );
    // Default (not explicit) connection with token persists (unchanged behavior).
    await saveSharedConnection({
      session,
      remote: remote1,
      token: 'default-remember-token',
      remember: true,
      rememberExplicit: false,
    });
    assert.equal(readCredential(k1).token, 'default-remember-token');
    // Missing token on a new connection without stored credentials still errors.
    await assert.rejects(
      saveSharedConnection({
        session,
        remote: hosted('r2'),
        token: '',
        remember: true,
        rememberExplicit: false,
      }),
      (e) => e.code === 'sync.tokenRequired',
    );
    await session.context.host?.close?.();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('CLI subprocess: --remember false persists metadata, flags unremembered credentials and refuses bare sync offline', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-unrem-cli-'));
  const cli = resolve('cli/lifelog.mjs');
  const run = (args, extraEnv = {}) =>
    spawnSync(
      process.execPath,
      ['--experimental-strip-types', cli, '--path', dir, ...args, '--json'],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          LIFELOG_HOST_EPHEMERAL_VAULT: '1',
          LIFELOG_SYNC_TOKEN: '',
          ...extraEnv,
        },
      },
    );
  try {
    assert.equal(run(['init']).status, 0);
    const set = run([
      'remote',
      'set',
      'example/synthetic-unremembered',
      '--remember',
      'false',
      '--token',
      'synthetic-one-off',
    ]);
    assert.equal(set.status, 0, set.stderr);
    assert.match(JSON.parse(set.stdout).credentials, /^unremembered/);
    const show = JSON.parse(run(['remote', 'show']).stdout);
    assert.equal(show.remote, 'github:example/synthetic-unremembered#main');
    assert.equal(show.credentials, 'token-required');
    // Bare sync refuses before any network call.
    const sync = run(['sync', '--yes']);
    assert.equal(sync.status, 2);
    assert.match(sync.stderr, /sync\.tokenRequired/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
