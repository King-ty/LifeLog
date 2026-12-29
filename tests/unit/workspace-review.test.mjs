import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, addEntry, uid, clone } from '../../lib/core.ts';
import { installWebLocks, config, server } from '../fixtures/github-server.mjs';
import { syncGithub } from '../../lib/github.ts';
import {
  initialState,
  transact,
  mutateWorkspace,
  readState,
  listLocalBackups,
  backup,
  remoteKey,
} from '../../lib/browser-store.ts';
import {
  hasUserData,
  repositoryVisibility,
  needsApproval,
} from '../../lib/workspace-review.ts';
import { AppError } from '../../lib/errors.ts';
installWebLocks();
const entry = (w, text) =>
  addEntry(
    w,
    {
      startedAt: '2025-01-01T10:00Z',
      endedAt: '2025-01-01T10:30Z',
      timeZone: 'UTC',
      description: text,
    },
    uid(),
  );
async function seed(w) {
  await transact((s) => {
    for (const key of Object.keys(s)) delete s[key];
    Object.assign(s, initialState(), { workspace: w, remote: config });
  });
}
void test('default category order is irrelevant, an edited taxonomy, tombstone or a note makes the device nonempty', () => {
  const w = createWorkspace();
  w.categories.reverse();
  assert.equal(hasUserData(w), false);
  const saved = clone(w);
  w.categories[0].name = 'custom';
  assert.equal(hasUserData(w), true);
  entry(saved, 'removed').deletedAt = new Date().toISOString();
  assert.equal(hasUserData(saved), true);
});
void test('an automatic sync without consent cannot join two workspaces, even with a large history', async () => {
  const a = createWorkspace(),
    b = createWorkspace();
  entry(a, 'local');
  for (let i = 0; i < 70; i++) entry(b, 'remote' + i);
  const api = server(b);
  await seed(a);
  await assert.rejects(syncGithub('synthetic', { automatic: true }), {
    code: 'review.cancelled',
  });
  assert.equal(api.commits, 0);
  const saved = await readState();
  assert.equal(saved.historyRemaining, undefined);
  assert.deepEqual(saved.workspace, a);
  assert.equal(saved.flight, null);
  assert.equal(saved.syncOwner, null);
  assert.deepEqual(await listLocalBackups(), []);
  await assert.rejects(
    syncGithub('synthetic', {
      review: async (request) => {
        assert.equal(request.kind, 'merge');
        assert.deepEqual(request.original.workspace, a);
        await mutateWorkspace((w) => entry(w, 'concurrent'));
      },
    }),
    { code: 'backup.staleReview' },
  );
  assert.equal((await readState()).workspace.entries.length, 2);
  assert.equal(api.commits, 0);
});
void test('upload authorization follows the exact provider, repository, branch and visibility; it is never portable', async () => {
  for (const [data, kind] of [
    [{ private: true }, 'private'],
    [{ public: true }, 'public'],
    [{ private: false }, 'public'],
    [{ visibility: 'internal', private: false }, 'unknown'],
    [null, 'unknown'],
  ])
    assert.equal(repositoryVisibility(data), kind);
  const approved = { key: remoteKey(config), visibility: 'public' };
  assert.equal(needsApproval(approved, approved), false);
  for (const override of [
    { repo: 'elsewhere' },
    { branch: 'other' },
    { provider: 'gitee' },
  ])
    assert.equal(
      needsApproval(approved, {
        ...approved,
        key: remoteKey({ ...config, ...override }),
      }),
      true,
    );
  assert.equal(
    needsApproval({ ...approved, visibility: 'private' }, approved),
    true,
  );
  assert.equal(
    needsApproval({ ...approved, visibility: 'unknown' }, approved),
    true,
  );
  const w = createWorkspace();
  const api = server(null);
  await seed(w);
  await assert.rejects(
    syncGithub('synthetic', {
      automatic: true,
      review: async (req) => {
        assert.equal(req.kind, 'upload');
        throw new AppError('review.cancelled');
      },
    }),
    { code: 'review.cancelled' },
  );
  assert.equal(api.commits, 0);
  let prompts = 0;
  const review = async () => {
    prompts++;
  };
  await syncGithub('synthetic', { review });
  await mutateWorkspace((w) => entry(w, 'first'));
  await syncGithub('synthetic', { review });
  assert.equal(prompts, 1);
  const saved = await readState();
  assert.ok(saved.approvedTarget);
  assert.ok(!JSON.stringify(backup(saved)).includes('approvedTarget'));
  assert.deepEqual(await listLocalBackups(), []);
});
void test('a competing initialization changes an upload decision into a separate merge decision', async () => {
  const local = createWorkspace(),
    competing = createWorkspace();
  entry(local, 'local');
  entry(competing, 'other');
  const api = server(null);
  await seed(local);
  api.beforeCommit = () => {
    api.beforeCommit = null;
    api.advance(competing);
  };
  const prompts = [];
  await assert.rejects(
    syncGithub('synthetic', {
      review: async (request) => {
        prompts.push(request.kind);
        if (request.kind === 'merge') throw new AppError('review.cancelled');
      },
    }),
    { code: 'review.cancelled' },
  );
  assert.deepEqual(prompts, ['upload', 'merge']);
  assert.equal(api.commits, 0);
  assert.deepEqual((await readState()).workspace, local);
});
