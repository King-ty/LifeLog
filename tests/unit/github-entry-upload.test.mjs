import 'fake-indexeddb/auto';
import { IDBObjectStore } from 'fake-indexeddb';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspace,
  clone,
  uid,
  addEntry,
  updateEntry,
  toFiles,
} from '../../lib/core.ts';
import { saveTemplate } from '../../lib/activity-templates.ts';
import { applyQuickAction } from '../../lib/quick-actions.ts';

import { request } from '../../lib/platform/web-entries.ts';
import { originalKey } from '../../lib/platform/web-base.ts';
import {
  initialState,
  transact,
  readState,
  readRecordingView,
  mutateWorkspace,
  remoteKey,
  workspaceDirty,
  listLocalBackups,
  readLocalBackup,
} from '../../lib/browser-store.ts';
import { syncGithub } from '../fixtures/approved-sync.mjs';
import { installWebLocks, server, config } from '../fixtures/github-server.mjs';

installWebLocks();
const send = () => syncGithub('synthetic', { automatic: true });
async function seed(count = 1) {
  const w = createWorkspace();
  for (let i = 0; i < count; i++)
    addEntry(
      w,
      {
        startedAt: '2010-02-12T09:00:00Z',
        endedAt: '2010-02-12T10:00:00Z',
        timeZone: 'UTC',
        description: 'fixture ' + i,
      },
      'device-for-test',
    );
  const api = server(clone(w));
  await transact(
    (s) => {
      for (const name of Object.keys(s)) delete s[name];
      Object.assign(s, initialState(), {
        workspace: clone(w),
        approvedTarget: { key: remoteKey(config), visibility: 'unknown' },
        baseline: clone(w),
        baselineHead: api.head(),
        remote: config,
        linkedRemoteKey: remoteKey(config),
        linkedWorkspaceId: w.manifest.workspaceId,
        lastSyncedAt: new Date(Date.now() - 60000).toISOString(),
      });
    },
    { forceBackup: true },
  );
  return { w, api };
}
async function record(fn, scope = { running: true }, forceBackup = false) {
  return mutateWorkspace(fn, {
    recording: await readRecordingView(),
    scope,
    forceBackup,
  });
}
const start = async (id = uid(), protect = false) => {
  await record(
    (w, s) =>
      applyQuickAction(w, s, {
        kind: 'start',
        id,
        workspaceId: w.manifest.workspaceId,
        input: {
          startedAt: new Date(Date.now() - 95000).toISOString(),
          timeZone: 'UTC',
          endedAt: null,
          source: 'timer',
        },
      }),
    { running: true, probes: [id] },
    protect,
  );
  return id;
};
const edit = (id, patch) =>
  record((w) => updateEntry(w, id, patch), { ids: [id] });
function operations(t) {
  const io = [];
  for (const key of ['get', 'getAll', 'openCursor', 'put', 'add', 'delete']) {
    const original = IDBObjectStore.prototype[key];
    t.mock.method(IDBObjectStore.prototype, key, function (...args) {
      if (this.name === 'entries') io.push([key, args[0]]);
      return original.apply(this, args);
    });
  }
  return io;
}
async function check(api) {
  const saved = await readState();
  assert.equal(saved.syncOwner ?? null, null);
  assert.equal(saved.flight, null);
  assert.equal(saved.baselineHead, api.head());
  assert.deepEqual(toFiles(saved.baseline), api.files());
  assert.deepEqual(toFiles(saved.workspace), api.files());
  assert.equal(workspaceDirty(saved), false);
  return saved;
}

function offline(w, count, days) {
  return Array.from({ length: count }, (_, i) => {
    const at = Date.UTC(2022, 5, 14 + (i % days));
    return addEntry(
      w,
      {
        startedAt: new Date(at).toISOString(),
        endedAt: new Date(at + 60000).toISOString(),
        timeZone: 'UTC',
        description: 'offline ' + i,
      },
      'device-for-test',
    );
  });
}

for (const count of [99, 100, 101, 1000]) {
  void test(
    'Web pages ' + count + ' pending IDs without reading unrelated days',
    async (t) => {
      const { api } = await seed();
      await record((w) => {
        offline(w, count, count === 101 ? 1 : 20);
      });
      const io = operations(t);
      const lookups = t.mock.method(IDBObjectStore.prototype, 'getAllKeys');
      await send();
      const pages = lookups.mock.calls
        .filter((call) => call.this.name === 'pending')
        .map((call) => call.arguments[1]);
      assert.equal(api.commits, 1);
      assert.equal(api.current().entries.length, count + 1);
      assert.ok(pages.length >= Math.ceil(count / 100));
      assert.ok(pages.every((v) => v > 0 && v <= 100));
      assert.equal(io.filter(([method]) => method === 'get').length, count);
      assert.equal(
        io.some(([method]) => ['getAll', 'openCursor'].includes(method)),
        false,
      );
      await check(api);
    },
  );
}

void test('Web stages a large entry-only batch once and keeps edits made after capture', async (t) => {
  const { api } = await seed();
  let rows;
  await record((w) => {
    rows = offline(w, 221, 221);
  });
  const io = operations(t);
  const chunks = [];
  api.beforeStage = ({ tree }) => chunks.push(tree.length);
  api.beforePublish = async () => {
    api.beforePublish = null;
    await edit(rows[110].id, { description: 'updated while in flight' });
  };
  await send();
  assert.deepEqual(chunks, [100, 100, 21]);
  assert.equal(api.publications, 1);
  assert.equal(
    io.some(([method]) => ['getAll', 'openCursor'].includes(method)),
    false,
  );
  const saved = await readState();
  assert.ok(workspaceDirty(saved));
  assert.equal(
    saved.baseline.entries.find((e) => e.id === rows[110].id).description,
    rows[110].description,
  );
  await send();
  await check(api);
  assert.equal(api.commits, 2);
});

void test('Web resumes an interrupted entry-only tree without publishing partial days', async () => {
  const { api } = await seed();
  await record((w) => {
    offline(w, 220, 220);
  });
  api.beforeStage = () => {
    if (api.stages === 1) throw new TypeError('offline');
  };
  await assert.rejects(send());
  assert.equal(api.publications, 0);
  assert.equal((await readState()).flight.upload.next, 100);
  api.beforeStage = null;
  await syncGithub('synthetic');
  assert.equal(api.stages, 3);
  assert.equal(api.publications, 1);
  await check(api);
});

void test('a lost receipt for an entry-only tree is verified without another publication', async () => {
  const { api } = await seed();
  await record((w) => {
    offline(w, 120, 120);
  });
  api.afterCommit = () => {
    api.afterCommit = null;
    throw new TypeError('lost response');
  };
  await assert.rejects(send());
  assert.equal(api.publications, 1);
  assert.ok((await readState()).flight.upload.commit);
  await syncGithub('synthetic');
  assert.equal(api.publications, 1);
  assert.equal(api.prepared, 1);
  await check(api);
});

void test('an entry-only publication racing a peer keeps both sets of records', async () => {
  const { api } = await seed();
  await record((w) => {
    offline(w, 120, 120);
  });
  api.beforePublish = () => {
    api.beforePublish = null;
    const remote = api.current();
    offline(remote, 1, 1);
    api.advance(remote);
  };
  await send();
  assert.equal(api.publications, 1);
  assert.equal(api.current().entries.length, 122);
  await check(api);
});

void test('Web receives more than 100 changed days without a full entry scan', async (t) => {
  const { api, w } = await seed();
  offline(w, 225, 225);
  api.advance(w);
  const io = operations(t);
  await send();
  assert.equal(
    io.some(([method]) => ['getAll', 'openCursor'].includes(method)),
    false,
  );
  assert.equal(api.commits, 0);
  await check(api);
});

void test('Web transports both full days of a move, retaining concurrent sibling edits for the following push', async () => {
  const { w, api } = await seed(63);
  const [first, second, sibling] = w.entries;
  const destination = {
    startedAt: '2010-03-01T11:15:00+08:00',
    endedAt: '2010-03-01T11:16:05+08:00',
  };
  await edit(first.id, destination);
  await send();
  await check(api);
  await edit(second.id, destination);
  api.beforeCommit = async () => {
    api.beforeCommit = null;
    await edit(sibling.id, { description: 'during upload' });
  };
  await send();
  const inFlight = await readState();
  assert(workspaceDirty(inFlight));
  assert.equal(
    inFlight.baseline.entries.find((e) => e.id === sibling.id).description,
    sibling.description,
  );
  await send();
  await check(api);
  assert.equal(api.commits, 3);
  const files = api.files();
  const a = JSON.parse(files['entries/2010/02/12.json']);
  const b = JSON.parse(files['entries/2010/03/01.json']);
  assert.equal(a.length, 61);
  assert.equal(a.find((e) => e.id === sibling.id).description, 'during upload');
  assert.deepEqual(new Set(b.map((e) => e.id)), new Set([first.id, second.id]));
});

void test('a verified GitHub head uploads and acknowledges only the changed ID, including a restart and a due backup', async (t) => {
  const { w, api } = await seed(300);
  const id = await start(uid(), true);
  const pre = await listLocalBackups();
  const io = operations(t);
  const accepted = await send();
  assert.equal(accepted.workspace.entryWindow.total, 301);
  assert.deepEqual(io, [['get', id]]);
  assert.equal(api.requests, 3);
  assert.equal(api.blobs, 0);
  const prior = JSON.parse(await readLocalBackup(pre[0].id));
  assert.deepEqual(prior.workspace, w);
  assert.deepEqual(prior.recovery.baseline, w);
  assert.equal(prior.recovery.baselineHead, 'h0');
  assert.equal(prior.recovery.flight, null);
  await record((ws, s) =>
    applyQuickAction(ws, s, {
      kind: 'stop',
      entryId: id,
      workspaceId: w.manifest.workspaceId,
      id: uid(),
      at: new Date().toISOString(),
      timeZone: 'UTC',
    }),
  );
  io.length = 0;
  await send();
  assert.deepEqual(io, [['get', id]]);
  assert.equal(api.commits, 2);
  const reopened =
    await import('../../lib/platform/web-store.ts?delta=after-stop');
  const cold = await reopened.readState();
  assert.equal(cold.workspace.entries.length, 301);
  assert(cold.workspace.entries.find((e) => e.id === id).endedAt);
  assert.deepEqual(toFiles(cold.workspace), toFiles(cold.baseline));
  assert.deepEqual(JSON.parse(await readLocalBackup(pre[0].id)), prior);
  await check(api);
});

void test('the confirmed version becomes the new preimage when a second edit and a new row arrive during upload', async (t) => {
  const { w, api } = await seed();
  const old = w.entries[0].id;
  await edit(old, { description: 'first' });
  let created;
  const io = operations(t);
  api.beforeCommit = async () => {
    api.beforeCommit = null;
    await edit(old, { description: 'second' });
    created = await start();
  };
  const after = await send();
  assert(workspaceDirty(after));
  assert.equal(
    io.filter(([op]) => op === 'getAll' || op === 'openCursor').length,
    0,
  );
  const current = await readState();
  assert.equal(current.baseline.entries[0].description, 'first');
  assert.equal(current.workspace.entries[0].description, 'second');
  assert.equal(current.baseline.entries.length, 1);
  assert(current.workspace.entries.some((e) => e.id === created));
  io.length = 0;
  await send();
  assert.equal(io.length, 2);
  assert.equal(api.commits, 2);
  await check(api);
});

void test('one small commit moves an edited month and preserves later tombstones', async (t) => {
  const { w, api } = await seed();
  const id = w.entries[0].id;
  await edit(id, {
    startedAt: '2008-11-11T10:00:00Z',
    endedAt: '2008-11-11T11:00:00Z',
  });
  const io = operations(t);
  const actions = [];
  api.beforeCommit = async (input) => {
    actions.push(input.fileChanges);
  };
  await send();
  assert.deepEqual(io, [['get', id]]);
  assert.equal(actions[0].additions[0].path, 'entries/2008/11/11.json');
  assert.equal(actions[0].deletions[0].path, 'entries/2010/02/12.json');
  await edit(id, { deletedAt: new Date().toISOString() });
  await send();
  assert.equal(actions[1].deletions.length, 0);
  assert(api.current().entries[0].deletedAt);
  await check(api);
});

void test('a lost receipt after acceptance recovers the frozen body before publishing newer edits', async () => {
  const { api } = await seed();
  const id = await start();
  api.afterCommit = async () => {
    api.afterCommit = null;
    await edit(id, { description: 'saved during uncertain upload' });
    throw new Error('simulated disconnect');
  };
  await assert.rejects(send());
  assert.equal(api.commits, 1);
  const saved = await readState();
  assert.equal(
    saved.flight.sent.entries.find((e) => e.id === id).description,
    '',
  );
  assert(!saved.baseline.entries.some((e) => e.id === id));
  assert.equal(
    saved.workspace.entries.find((e) => e.id === id).description,
    'saved during uncertain upload',
  );
  await syncGithub('synthetic');
  assert.equal(api.commits, 2);
  const confirmed = await check(api);
  assert.equal(
    confirmed.workspace.entries.find((e) => e.id === id).description,
    'saved during uncertain upload',
  );
});

void test('local acknowledgement failure leaves the accepted journal recoverable without another commit', async (t) => {
  const { api } = await seed();
  const id = await start();
  const put = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'put',
  ).value;
  let failed = false;
  t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    if (!failed && args[1] === 'baseline' && api.commits === 1) {
      failed = true;
      throw new Error('synthetic disk interruption');
    }
    return put.apply(this, args);
  });
  await assert.rejects(send());
  assert(failed);
  const cold = await readState();
  assert(cold.flight?.sent.entries.some((e) => e.id === id));
  assert.equal(api.commits, 1);
  await syncGithub('synthetic');
  assert.equal(api.commits, 1);
  await check(api);
});

void test('a new branch head between ref and publication retries as an ordinary three-way merge', async () => {
  const { api, w } = await seed(2);
  await edit(w.entries[0].id, { description: 'local' });
  api.beforeCommit = async () => {
    api.beforeCommit = null;
    const remote = clone(w);
    updateEntry(remote, w.entries[1].id, { description: 'other device' });
    api.advance(remote);
  };
  await send();
  assert.equal(api.commits, 1);
  const saved = await check(api);
  assert.deepEqual(saved.workspace.entries.map((e) => e.description).sort(), [
    'local',
    'other device',
  ]);
});

void test('a raced conflicting edit never turns into an unconditional retry', async () => {
  const { api, w } = await seed();
  await edit(w.entries[0].id, { description: 'local' });
  api.beforeCommit = async () => {
    api.beforeCommit = null;
    const remote = clone(w);
    updateEntry(remote, w.entries[0].id, { description: 'remote' });
    api.advance(remote);
  };
  const result = await send();
  assert.equal(result.conflicts.length, 1);
  assert(!result.autoBlocked);
  const saved = await readState();
  assert.equal(api.commits, 0);
  assert.equal(saved.flight, null);
  assert.equal(saved.conflicts.length, 1);
  assert.equal(saved.conflicts[0].local.description, 'local');
  assert.equal(saved.conflicts[0].remote.description, 'remote');
});

void test('a full catalog edit can repack an in-flight delta without losing the pending catalog', async () => {
  const { api } = await seed(3);
  await start();
  api.beforeCommit = async () => {
    api.beforeCommit = null;
    await mutateWorkspace((ws) => {
      ws.categories[0].name = 'edited during upload';
    });
  };
  await send();
  const partial = await readState();
  assert.equal(partial.workspace.categories[0].name, 'edited during upload');
  assert.notEqual(partial.baseline.categories[0].name, 'edited during upload');
  assert(workspaceDirty(partial));
  assert.equal(api.commits, 1);
  await send();
  assert.equal(api.commits, 2);
  await check(api);
});

void test('revoked credentials cannot use a queued delta or write into a different repository', async () => {
  const { api } = await seed();
  await start();
  let valid = true;
  api.beforeRef = async () => {
    valid = false;
  };
  await assert.rejects(
    syncGithub('synthetic', { automatic: true, credentialValid: () => valid }),
  );
  assert.equal(api.commits, 0);
  assert.equal((await readState()).flight, null);
  api.beforeRef = async () => {
    api.beforeRef = null;
    await transact((s) => {
      s.remote = { ...config, branch: 'other' };
      s.connectionRevision = 1;
    });
  };
  await assert.rejects(send());
  assert.equal(api.commits, 0);
  assert.equal((await readState()).remote.branch, 'other');
});

void test('tampered pending data never replaces the confirmed remote copy', async () => {
  const { api, w } = await seed();
  const id = w.entries[0].id;
  await edit(id, { description: 'pending' });
  const db = await request(indexedDB.open('timeflow-workspaces-v1'));
  try {
    const tx = db.transaction('state', 'readwrite');
    const store = tx.objectStore('state');
    const key = originalKey('entries/' + id);
    const old = await request(store.get(key));
    old.original.description = 'damaged original';
    store.put(old, key);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    await assert.rejects(send(), { code: 'sync.baseInvalid' });
    assert.equal(api.commits, 0);
    assert.equal(api.current().entries[0].description, 'fixture 0');
    const fix = db.transaction('state', 'readwrite');
    old.original = clone(w.entries[0]);
    await request(fix.objectStore('state').put(old, key));
  } finally {
    db.close();
  }
  await assert.rejects(send(), { code: 'sync.baseInvalid' });
  await syncGithub('synthetic');
  await check(api);
});

void test('real first sync and a reopened tab use the incremental path on subsequent timer edits', async (t) => {
  const w = createWorkspace();
  const id = addEntry(
    w,
    {
      startedAt: '2011-02-01T00:10:00Z',
      endedAt: '2011-02-01T01:00:00Z',
      timeZone: 'UTC',
    },
    'fixture-1',
  ).id;
  const api = server(w);
  await transact(
    (s) => {
      for (const k of Object.keys(s)) delete s[k];
      Object.assign(s, initialState(), { workspace: clone(w), remote: config });
    },
    { forceBackup: true },
  );
  await syncGithub('synthetic');
  await edit(id, { description: 'a changed record' });
  const io = operations(t);
  const before = api.requests;
  const tab = await import('../../lib/github.ts?reload=edits');
  await tab.syncGithub('synthetic', { automatic: true });
  assert.equal(api.requests - before, 3);
  assert.deepEqual(io, [['get', id]]);
  await check(api);
});

void test('a local edit already queued when a metadata-only receipt lands still uses the verified entry revision', async () => {
  const { api } = await seed();
  const id = await start();
  const seen = await readRecordingView();
  await send();
  await mutateWorkspace(
    (ws) => updateEntry(ws, id, { description: 'started typing before ack' }),
    { recording: seen, scope: { ids: [id] } },
  );
  await send();
  const fresh = await check(api);
  assert.equal(
    fresh.workspace.entries.find((e) => e.id === id).description,
    'started typing before ack',
  );
});

void test('two incremental moves retain siblings and tombstones on both days', async () => {
  const { w, api } = await seed(4);
  const [moving, other, deleted, retained] = w.entries;
  const source = 'entries/2010/02/12.json',
    target = 'entries/2011/05/01.json';
  const shift = {
    startedAt: '2011-05-01T00:00:00Z',
    endedAt: '2011-05-01T01:00:00Z',
  };
  await edit(other.id, shift);
  await edit(deleted.id, { deletedAt: '2015-01-01T00:00:00Z' });
  await send();
  await edit(moving.id, shift);
  const changes = [];
  api.beforeCommit = ({ fileChanges }) => {
    changes.push(fileChanges);
  };
  await send();
  assert.deepEqual(changes[0].deletions, []);
  const records = (path) => JSON.parse(api.files()[path]);
  const ids = (path) => records(path).map((e) => e.id);
  assert.deepEqual(ids(source), [deleted.id, retained.id].sort());
  assert.deepEqual(ids(target), [moving.id, other.id].sort());
  assert.ok(records(source).find((e) => e.id === deleted.id).deletedAt);
  await edit(moving.id, {
    startedAt: moving.startedAt,
    endedAt: moving.endedAt,
  });
  await send();
  assert.deepEqual(ids(target), [other.id]);
  assert.deepEqual(ids(source), [moving.id, deleted.id, retained.id].sort());
  assert.deepEqual(changes[1].deletions, []);
  await check(api);
});

void test('a pending history load or restore cannot be mistaken for a confirmed entry-only upload', async (t) => {
  const { api } = await seed();
  const id = await start();
  const db = await request(indexedDB.open('timeflow-workspaces-v1'));
  const { entryUploads } =
    await import('../../lib/platform/web-entry-upload.ts');
  const store = entryUploads(async () => db);
  const active = () => db.transaction('state').objectStore('state');
  const put = async (value) => {
    const tx = db.transaction('state', 'readwrite');
    tx.objectStore('state').put(value, 'active');
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  };
  const header = await request(active().get('active'));
  try {
    // Simulate interrupted metadata updates with an otherwise valid head.
    for (const flags of [
      { historyRemaining: 1 },
      { recoveryPending: true },
      {
        historyProgress: {
          key: remoteKey(config),
          head: api.head(),
          total: 2,
          downloaded: 2,
          ready: true,
        },
      },
    ]) {
      await put({ ...header, ...flags });
      const batch = await store.begin({
        key: remoteKey(config),
        head: api.head(),
        owner: uid(),
        check: () => {},
        fits: () => true,
      });
      assert.equal(batch, null);
      const saved = await request(active().get('active'));
      assert.equal(saved.syncOwner ?? null, null);
      assert.equal(saved.hasFlight, false);
      assert.equal(saved.dirty, true);
      assert.equal(api.requests, 0);
    }
  } finally {
    await put(header);
    db.close();
  }
  const io = operations(t);
  await send();
  assert.deepEqual(io, [['get', id]]);
  await check(api);
});

void test('a recent-first join and a full local scan may enumerate identical Git files in opposite orders', async (t) => {
  const { api } = await seed(15);
  await transact(
    (s) => {
      s.workspace.entries.reverse();
      s.workspace.categories.reverse();
    },
    { withBaseline: true },
  );
  const id = await start();
  const io = operations(t);
  await send();
  assert.deepEqual(io, [['get', id]]);
  assert.equal(api.requests, 3);
  await check(api);
});

void test('a first template created during an unacknowledged timer upload survives recovery, then the next edit stays incremental', async (t) => {
  const { api } = await seed(3);
  const id = await start();
  api.afterCommit = async () => {
    api.afterCommit = null;
    await mutateWorkspace((w, s) => {
      saveTemplate(w, s, {
        name: 'Study',
        description: 'Synthetic activity',
        categoryId: w.categories[0].id,
        tagIds: [],
        taskId: null,
        projectId: null,
        habitId: null,
      });
    });
    throw new Error('receipt lost');
  };
  await assert.rejects(send());
  const pending = await readState();
  const template = pending.workspace.templates[0];
  assert.equal(pending.flight.sent.templates.length, 0);
  assert.equal(pending.baseline.templates.length, 0);
  assert.equal(api.commits, 1);
  await syncGithub('synthetic');
  assert.equal(api.commits, 2);
  assert.deepEqual((await check(api)).workspace.templates, [template]);
  await edit(id, { description: 'after recovery' });
  const io = operations(t);
  await send();
  assert.deepEqual(io, [['get', id]]);
  assert.deepEqual((await check(api)).workspace.templates, [template]);
  assert.equal(api.commits, 3);
});

void test('manual Web sync with auto sync disabled proves only pending entries', async (t) => {
  const { api } = await seed(74);
  await transact((s) => {
    s.autoSync = false;
  });
  await start();
  const io = operations(t);
  await send();
  assert.equal(api.commits, 0);
  await syncGithub('synthetic');
  await syncGithub('synthetic');
  assert.equal(api.commits, 1);
  assert.equal(
    io.some(([op]) => op === 'getAll' || op === 'openCursor'),
    false,
  );
  await check(api);
});

void test('a remote move, deletion and subsequent edit preserve the complete day without a Web store scan', async (t) => {
  const { w, api } = await seed(74);
  const [first, second] = w.entries;
  const peer = clone(w);
  updateEntry(peer, first.id, {
    startedAt: '2008-11-11T10:00:00Z',
    endedAt: '2008-11-11T11:00:00Z',
  });
  updateEntry(peer, second.id, { deletedAt: new Date().toISOString() });
  api.advance(peer);
  const io = operations(t);
  await syncGithub('synthetic');
  assert.equal(api.blobs, 2);
  assert.equal(api.commits, 0);
  assert.equal(
    io.some(([op]) => op === 'openCursor' || op === 'getAll'),
    false,
  );
  assert.equal(io.filter(([op]) => op === 'put').length, 2);
  await check(api);
  await edit(first.id, { description: 'after pull' });
  io.length = 0;
  await send();
  assert.deepEqual(io, [['get', first.id]]);
  await check(api);
});

void test('a local edit between downloading the remote day and applying it remains a conflict', async () => {
  const { w, api } = await seed(2);
  const id = w.entries[0].id;
  const peer = clone(w);
  updateEntry(peer, id, { description: 'remote' });
  api.advance(peer);
  api.beforeBlob = async () => {
    api.beforeBlob = null;
    await edit(id, { description: 'local' });
  };
  await send();
  const saved = await readState();
  assert.equal(api.commits, 0);
  assert.equal(saved.conflicts.length, 1);
  assert.equal(saved.conflicts[0].local.description, 'local');
  assert.equal(saved.conflicts[0].remote.description, 'remote');
});

void test('a remote move retiring the source file updates the Web baseline before the next pull', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { w, api } = await seed();
  const id = w.entries[0].id;
  const peer = clone(w);
  updateEntry(peer, id, {
    startedAt: '2013-11-11T10:00:00Z',
    endedAt: '2013-11-11T11:00:00Z',
  });
  const io = operations(t);
  api.advance(peer);
  await send();
  // Automatic requests within the same millisecond are coalesced.
  t.mock.timers.tick(1);
  updateEntry(peer, id, { description: 'second change' });
  api.advance(peer);
  await send();
  assert.equal(
    io.some(([op]) => op === 'openCursor' || op === 'getAll'),
    false,
  );
  assert.equal(api.blobs, 2);
  await check(api);
});
