import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { installWebLocks, config, server } from '../fixtures/github-server.mjs';
import { syncGithub } from '../fixtures/approved-sync.mjs';
import {
  addEntry,
  updateEntry,
  createWorkspace,
  clone,
  toFiles,
} from '../../lib/core.ts';
import {
  initialState,
  transact,
  mutateWorkspace,
  readState,
  backup,
} from '../../lib/browser-store.ts';
import { blobOid } from '../../lib/github-snapshot.ts';

installWebLocks();
async function until(condition) {
  const limit = Date.now() + 15000;
  while (!(await condition())) {
    if (Date.now() > limit)
      assert.fail('live sync was still pending while old blobs were stalled');
    await delay(25);
  }
}
function add(w, label, end = true) {
  return addEntry(
    w,
    {
      startedAt: new Date(Date.now() - 180000).toISOString(),
      endedAt: end ? new Date(Date.now() - 120000).toISOString() : null,
      timeZone: 'UTC',
      description: label,
    },
    'synthetic',
  );
}
async function stalled(run, { interrupt = false, ...options } = {}) {
  const w = createWorkspace();
  const a = add(w, 'edit me'),
    b = add(w, 'delete me');
  for (let i = 0; i < 21; i++)
    addEntry(
      w,
      {
        startedAt: '2012-03-05T10:00:00Z',
        endedAt: '2012-03-05T10:02:00Z',
        description: 'older ' + i,
        timeZone: 'UTC',
      },
      'synthetic',
    );
  const api = server(w);
  await transact((s) => {
    for (const key of Object.keys(s)) delete s[key];
    Object.assign(s, initialState(), { remote: config });
  });
  const old = new Set(
    await Promise.all(
      Object.entries(toFiles(w))
        .filter(([path]) => path.startsWith('entries/2012/'))
        .map(([, text]) => blobOid(text)),
    ),
  );
  let release,
    waiting = 0;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  api.beforeBlob = async (sha) => {
    if (!old.has(sha)) return;
    waiting++;
    await gate;
    if (interrupt) throw new TypeError('interrupted history');
  };
  const download = syncGithub('test-token', {
    automatic: true,
    ...options,
  }).catch((e) => e);
  try {
    await until(() => waiting > 0);
    assert((await readState()).historyProgress.ready);
    await run({ w, api, a, b });
  } finally {
    release();
    await download;
    api.beforeBlob = null;
  }
  return { api, w, outcome: await download };
}

void test('live additions, updates and tombstones only write verified IDs, including a race and a remote stop', async () => {
  const { api, w, outcome } = await stalled(async ({ api, a, b }) => {
    const writes = [];
    let raced = false;
    api.beforeCommit = (input) => {
      writes.push(input.fileChanges);
      if (!raced) {
        raced = true;
        const moved = api.current();
        add(moved, 'also on desktop');
        api.advance(moved);
      }
    };
    let running;
    await mutateWorkspace((ws) => {
      running = add(ws, 'start while stalled', false);
      updateEntry(ws, a.id, { description: 'edited' });
      updateEntry(ws, b.id, { deletedAt: new Date().toISOString() });
    });
    await until(
      () =>
        api.commits === 1 &&
        api.current().entries.some((e) => e.id === running.id),
    );
    const live = api.current();
    assert(live.entries.find((e) => e.id === b.id).deletedAt);
    assert.equal(live.entries.find((e) => e.id === a.id).description, 'edited');
    assert(live.entries.some((e) => e.description === 'also on desktop'));
    for (const change of writes) {
      assert.equal(change.deletions.length, 0);
      const expected = new Set(
        [a, b, running].map((e) => e.startedAt.slice(0, 10)),
      );
      assert.equal(change.additions.length, expected.size);
      const rows = change.additions.flatMap((row) =>
        JSON.parse(Buffer.from(row.contents, 'base64').toString('utf8')),
      );
      for (const e of [a, b, running])
        assert.equal(rows.filter((item) => item.id === e.id).length, 1);
    }
    await until(async () => !(await readState()).flight);
    updateEntry(live, running.id, {
      endedAt: new Date().toISOString(),
      endTimeZone: 'UTC',
    });
    api.advance(live);
    window.dispatchEvent(new Event('online'));
    await until(
      async () =>
        !!(await readState()).workspace.entries.find((e) => e.id === running.id)
          ?.endedAt,
    );
    const pending = await readState();
    assert(pending.historyRemaining);
    assert.equal(pending.baselineHead, null);
    assert.throws(() => backup(pending), { code: 'storage.incomplete' });
  });
  assert(!(outcome instanceof Error), outcome?.message);
  assert.equal(outcome.baselineHead, api.head());
  assert(!outcome.historyProgress);
  assert.equal(api.commits, 1);
  assert.deepEqual(toFiles(outcome.workspace), toFiles(api.current()));
  const actual = toFiles(api.current());
  for (const [path, text] of Object.entries(toFiles(w)))
    if (path.startsWith('entries/2012/')) assert.equal(actual[path], text);
});

void test('restart after losing a partial acknowledgement confirms the batch before any retry', async () => {
  const { api, outcome } = await stalled(async ({ api }) => {
    api.afterCommit = () => {
      api.afterCommit = null;
      throw new TypeError('lost response');
    };
    await mutateWorkspace((ws) => add(ws, 'lost ack timer', false));
    await until(() => api.commits === 1);
    await until(async () => !!(await readState()).flight);
  });
  assert(outcome instanceof Error);
  const paused = await readState();
  assert(paused.historyRemaining);
  assert(paused.flight);
  assert.equal(paused.baselineHead, null);
  const restarted = await import('../../lib/github.ts?restart=partial');
  await restarted.syncGithub('test-token', { review: async () => {} });
  const saved = await readState();
  assert.equal(api.commits, 1);
  assert(!saved.flight);
  assert(!saved.historyRemaining);
  assert.equal(saved.baselineHead, api.head());
  assert.deepEqual(toFiles(saved.workspace), toFiles(api.current()));
});

void test('a colliding ID in an unseen month stays untouched and waits for three-way resolution', async () => {
  const { api, w, outcome } = await stalled(async ({ w, api }) => {
    const cold = w.entries.find((e) => e.startedAt.startsWith('2012'));
    await mutateWorkspace((ws) => {
      const local = add(ws, 'same id in another month', false);
      local.id = cold.id;
    });
    await until(() => api.reads >= 2);
    assert.equal(api.commits, 0);
  });
  assert.equal(api.commits, 0);
  assert.deepEqual(toFiles(api.current()), toFiles(w));
  assert.equal((await readState()).conflicts.length, 1);
  assert(outcome instanceof Error || outcome.conflicts.length === 1);
});

void test('an unresolved record conflict in the early snapshot still permits an independent timer', async () => {
  const { api, outcome } = await stalled(async ({ api, a }) => {
    const remote = clone(api.current());
    updateEntry(remote, a.id, { description: 'desktop' });
    api.advance(remote);
    await mutateWorkspace((ws) => {
      updateEntry(ws, a.id, { description: 'phone' });
      add(ws, 'separate', false);
    });
    await until(() => api.commits === 1);
    assert.equal(
      api.current().entries.find((e) => e.id === a.id).description,
      'desktop',
    );
    const s = await readState();
    assert.equal(s.conflicts[0].local.description, 'phone');
    assert.equal(s.conflicts[0].remote.description, 'desktop');
  });
  assert(outcome instanceof Error || outcome.conflicts.length === 1);
  const saved = await readState();
  assert(!saved.historyRemaining);
  assert.equal(saved.conflicts.length, 1);
  assert.equal(saved.workspace.entries.length, api.current().entries.length);
});

void test('on a changed head, resume immediately checks a stopped timer even with no local edits', async () => {
  const { api, w, outcome } = await stalled(
    async ({ api }) => {
      await mutateWorkspace((ws) =>
        add(ws, 'running before disconnect', false),
      );
      await until(() => api.commits === 1);
      await until(async () => !(await readState()).flight);
    },
    { interrupt: true },
  );
  assert(outcome instanceof Error);
  const newer = api.current(),
    timer = newer.entries.find((e) => e.endedAt === null);
  updateEntry(newer, timer.id, {
    endedAt: new Date().toISOString(),
    endTimeZone: 'UTC',
  });
  api.advance(newer);
  await transact((s) => {
    s.nextAutoAttemptAt = 0;
  });
  const old = new Set(
    await Promise.all(
      Object.entries(toFiles(w))
        .filter(([p]) => p.startsWith('entries/2012/'))
        .map(([, text]) => blobOid(text)),
    ),
  );
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  api.beforeBlob = async (sha) => {
    if (old.has(sha)) await gate;
  };
  const done = syncGithub('test-token', { automatic: true }).catch((e) => e);
  try {
    await until(
      async () =>
        !!(await readState()).workspace.entries.find((e) => e.id === timer.id)
          ?.endedAt,
    );
    assert((await readState()).historyRemaining > 0);
    assert.equal(api.commits, 1);
  } finally {
    release();
    await done;
  }
  assert.deepEqual(toFiles((await readState()).workspace), toFiles(newer));
});
