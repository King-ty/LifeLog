import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { installWebLocks, config, server } from '../fixtures/github-server.mjs';
import { beforeDayFiles } from '../fixtures/pre-day.mjs';
import { inspectEntryLayout } from '../../lib/entry-upgrade.ts';
import { upgradeRemote } from '../../lib/remote-upgrade.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import { createNativeGit } from '../../lib/platform/native-git.ts';
import { AppError } from '../../lib/errors.ts';
import {
  clone,
  encodeDataFile,
  toFiles,
  uid,
  updateEntry,
} from '../../lib/core.ts';
import {
  initialState,
  readState,
  transact,
  remoteKey,
} from '../../lib/browser-store.ts';
import { syncGithub, readRemote } from '../../lib/github.ts';

installWebLocks();
const sync = (review, opts) => syncGithub('synthetic', { review, ...opts });
const byCode = (code) => (error) => error.code === code;
const records = (files) =>
  Object.keys(files).filter((k) => k.startsWith('entries/'));
async function fixture({ count = 3, linked = true } = {}) {
  const {
    snapshot: { files },
  } = beforeDayFiles();
  const sample = JSON.parse(files[records(files)[0]]);
  for (const path of records(files).slice(count)) delete files[path];
  for (let i = 3; i < count; i++) {
    const id = uid();
    files['entries/2026/06/' + id + '.json'] = encodeDataFile({
      ...sample,
      id,
    });
  }
  const { workspace: base } = inspectEntryLayout(files);
  const api = server(base);
  api.advanceFiles({ ...files, 'docs/other.txt': 'unrelated' });
  await transact((s) => {
    for (const k of Object.keys(s)) delete s[k];
    Object.assign(
      s,
      initialState(),
      { remote: config },
      linked
        ? {
            workspace: clone(base),
            baseline: clone(base),
            baselineHead: null,
            linkedRemoteKey: remoteKey(config),
            linkedWorkspaceId: base.manifest.workspaceId,
            approvedTarget: { key: remoteKey(config), visibility: 'unknown' },
          }
        : {},
    );
  });
  return { api, files, base };
}

void test('background sync and ordinary reads never convert a legacy tree or expose it as a partial download', async () => {
  const { api } = await fixture({ linked: false });
  const before = await readState();
  const unexpected = () => assert.fail('unexpected approval or download');
  await assert.rejects(
    sync(unexpected, { automatic: true, onDownload: unexpected }),
    byCode('migration.remoteRequired'),
  );
  await assert.rejects(
    readRemote(config, 'synthetic'),
    byCode('migration.remoteRequired'),
  );
  const after = await readState();
  assert.deepEqual(toFiles(after.workspace), toFiles(before.workspace));
  assert.ok(
    !after.historyProgress && !after.historyRemaining && !after.baseline,
  );
  assert.equal(api.commits, 0);
});

void test('cancel, changed branch during review, and a racing commit all leave the old files intact', async () => {
  for (const when of ['cancel', 'review', 'commit', 'local']) {
    const { api } = await fixture();
    const files = clone(api.files());
    let calls = 0;
    await assert.rejects(
      sync(async (r) => {
        calls++;
        assert.deepEqual(r, {
          kind: 'upgrade',
          target: config,
          count: 3,
          days: 2,
          visibility: 'unknown',
        });
        if (when === 'cancel') throw new AppError('review.cancelled');
        if (when === 'review') api.advanceFiles(files);
        if (when === 'commit') api.beforeCommit = () => api.advanceFiles(files);
        if (when === 'local')
          await transact((s) => {
            s.localRevision++;
          });
      }),
      byCode(
        when === 'cancel'
          ? 'review.cancelled'
          : when === 'local'
            ? 'backup.staleReview'
            : 'migration.changed',
      ),
    );
    assert.equal(calls, 1);
    assert.equal(api.commits, 0);
    assert.deepEqual(api.files(), files);
  }
});

void test('one remote-only commit preserves unrelated paths, tombstones and active timers, and requires fresh local upload consent', async () => {
  const { api, base } = await fixture();
  const entry = base.entries.find((e) => !e.deletedAt && e.endedAt);
  await transact((s) => {
    updateEntry(s.workspace, entry.id, { description: 'only local' });
    s.localRevision++;
  });
  const prompts = [];
  await assert.rejects(
    sync(async (r) => {
      prompts.push(r.kind);
      if (r.kind === 'upload') throw new AppError('review.cancelled');
    }),
    byCode('review.cancelled'),
  );
  assert.deepEqual(prompts, ['upgrade', 'upload']);
  assert.equal(api.commits, 1);
  assert.equal(api.files()['docs/other.txt'], 'unrelated');
  assert.deepEqual(records(api.files()).sort(), [
    'entries/2026/04/30.json',
    'entries/2026/05/01.json',
  ]);
  assert.deepEqual(toFiles(api.current()), toFiles(base));
  assert.equal(
    (await readState()).workspace.entries.find((e) => e.id === entry.id)
      .description,
    'only local',
  );
  assert.equal((await readState()).approvedTarget, undefined);
  const retry = [];
  await sync(async (r) => retry.push(r.kind));
  assert.deepEqual(retry, ['upload']);
  assert.equal(api.commits, 2);
  assert.equal(
    api.current().entries.find((e) => e.id === entry.id).description,
    'only local',
  );
});

void test('a failed staged publication is invisible, retry converts one complete tree in a single commit', async () => {
  const { api, base } = await fixture({ count: 122 });
  const old = clone(api.files());
  const approve = async (r) => {
    assert.equal(r.kind, 'upgrade');
    assert.equal(r.count, 122);
  };
  api.rejectPublish = true;
  await assert.rejects(sync(approve));
  assert.ok(api.stages >= 2);
  assert.equal(api.commits, 0);
  assert.deepEqual(api.files(), old);
  assert.ok(!(await readState()).flight);
  api.rejectPublish = false;
  await sync(approve);
  assert.equal(api.publications, 1);
  assert.deepEqual(toFiles(api.current()), toFiles(base));
  assert.equal((await readState()).baselineHead, api.head());
  await sync(() => assert.fail('unexpected repeat review'));
});

void test('even a manifest with no records needs consent on the first join', async () => {
  const { api, base } = await fixture({ count: 0, linked: false });
  const prompts = [];
  await sync(async (r) => {
    prompts.push(r.kind);
  });
  assert.equal(prompts[0], 'upgrade');
  assert.equal(api.commits, 1);
  assert.deepEqual(toFiles(api.current()), toFiles(base));
  assert.equal(
    (await readState()).workspace.manifest.workspaceId,
    base.manifest.workspaceId,
  );
});

void test('a duplicate old ID blocks conversion before any review or write', async () => {
  const { api, files } = await fixture();
  const path = records(files)[0];
  api.advanceFiles({ ...files, [path.replace('/06/', '/05/')]: files[path] });
  await assert.rejects(
    sync(() => assert.fail('ambiguous preview')),
    byCode('migration.duplicates'),
  );
  assert.equal(api.commits, 0);
});

void test('lost conversion acknowledgement does not authorize a local upload on retry', async () => {
  const { api, base } = await fixture();
  const id = base.entries.find((e) => !e.deletedAt).id;
  await transact((s) => {
    updateEntry(s.workspace, id, { description: 'local pending' });
    s.localRevision++;
  });
  api.afterCommit = () => {
    api.afterCommit = null;
    throw new Error('synthetic network interruption');
  };
  await assert.rejects(sync(async (r) => assert.equal(r.kind, 'upgrade')));
  assert.equal(api.commits, 1);
  assert.deepEqual(toFiles(api.current()), toFiles(base));
  assert.equal((await readState()).approvedTarget, undefined);
  const retry = [];
  await sync(async (r) => retry.push(r.kind));
  assert.deepEqual(retry, ['upload']);
  assert.equal(api.commits, 2);
});

void test('a replaced repository requires a new join decision before conversion', async () => {
  const { api } = await fixture();
  api.advanceFiles(beforeDayFiles().snapshot.files);
  await assert.rejects(
    sync(() => assert.fail('unexpected review')),
    /合并本机与仓库/,
  );
  assert.equal(api.commits, 0);
});

void test('Gitee requires a pinned native Git update and stages only approved migration paths', async (t) => {
  const { files } = await fixture();
  const target = { ...config, provider: 'gitee' };
  const head = 'a'.repeat(40),
    tree = 'b'.repeat(40),
    oid = 'c'.repeat(40);
  const events = [];
  const platform = getPlatform();
  const attempt = () =>
    upgradeRemote({
      files,
      head,
      target,
      token: 'synthetic',
      check: async () => {},
      liveHead: async () => head,
      request: async (path, init) => {
        assert.equal(init, undefined);
        assert.ok(path.endsWith(config.repo));
        return { private: true };
      },
      review: async (r) => {
        events.push(r.kind);
        assert.equal(r.visibility, 'private');
      },
    });
  await assert.rejects(attempt(), byCode('migration.gitRequired'));
  assert.deepEqual(events, []);
  const git = createNativeGit(async (_, { operation: { command } }) => {
    events.push(command.op);
    if (command.op === 'fetch') return { head, tree };
    assert.equal(command.head, head);
    if (command.op === 'stage') {
      assert.equal(command.upgrade, true);
      assert.deepEqual(
        command.changes
          .filter((c) => c.content === null)
          .map((c) => c.path)
          .sort(),
        records(files).sort(),
      );
      assert.deepEqual(
        command.changes
          .filter((c) => c.content !== null)
          .map((c) => c.path)
          .sort(),
        ['entries/2026/04/30.json', 'entries/2026/05/01.json', 'manifest.json'],
      );
      return { tree };
    }
    if (command.op === 'push') return { status: 'ok', oid };
    assert.fail(command.op);
  });
  platform.git = git;
  t.after(() => {
    delete platform.git;
  });
  await git.fetch(target, 'synthetic');
  await attempt();
  assert.deepEqual(events, ['fetch', 'upgrade', 'stage', 'push']);
});

void test('a restored pre-day base is verified without granting permission to convert the remote', async () => {
  const { api, base } = await fixture();
  await transact((s) => {
    s.recoveryPending = true;
    s.baselineHead = api.head();
  });
  await assert.rejects(
    sync(async (prompt) => {
      assert.equal(prompt.kind, 'upgrade');
      throw new AppError('review.cancelled');
    }),
    byCode('review.cancelled'),
  );
  assert.equal(api.commits, 0);
  const checked = await readState({ withBaseline: true });
  assert.equal(checked.baselineHead, null);
  assert.deepEqual(toFiles(checked.baseline), toFiles(base));
  const approvals = [];
  await sync(async (prompt) => {
    approvals.push(prompt.kind);
  });
  assert.equal(approvals[0], 'upgrade');
  assert.equal(api.commits, 1);
});

void test('a forged pre-day backup base cannot authorize a repository conversion', async () => {
  const { api, base } = await fixture();
  await transact(
    (s) => {
      s.recoveryPending = true;
      s.baselineHead = api.head();
      s.baseline = clone(base);
      s.baseline.entries[0].description = 'different';
    },
    { withBaseline: true },
  );
  await assert.rejects(
    sync(async () => assert.fail('unexpected review')),
    byCode('backup.unverified'),
  );
  assert.equal(api.commits, 0);
  assert.equal((await readState()).recoveryPending, true);
});
