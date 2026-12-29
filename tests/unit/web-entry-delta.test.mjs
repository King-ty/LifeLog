import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore, IDBIndex } from 'fake-indexeddb';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  clone,
  mergeWorkspaces,
  rangeBounds,
  toFiles,
  uid,
  updateEntry,
  workspaceFingerprint,
} from '../../lib/core.ts';
import { backup, initialState } from '../../lib/browser-store.ts';
import { applyQuickAction } from '../../lib/quick-actions.ts';
import { originalMark } from '../../lib/platform/web-base-version.ts';
import { request } from '../../lib/platform/web-entries.ts';
import { mixedWorkspace } from '../../scripts/fixtures/mixed-workspace.mjs';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
const DB = 'timeflow-workspaces-v1';
const now = Date.parse('2026-09-05T08:00:00Z');
const at = (delta) => new Date(now + delta).toISOString();
const fresh = async (t, name) => {
  globalThis.indexedDB = new IDBFactory();
  t.mock.method(Date, 'now', () => now);
  return import('../../lib/platform/web-store.ts?delta=' + name);
};
const start =
  (id = uid()) =>
  (s) =>
    applyQuickAction(s.workspace, s, {
      workspaceId: s.workspace.manifest.workspaceId,
      kind: 'start',
      id,
      input: {
        startedAt: at(-90000),
        endedAt: null,
        timeZone: 'UTC',
        source: 'timer',
      },
    });
const stop = (entryId) => (s) =>
  applyQuickAction(s.workspace, s, {
    workspaceId: s.workspace.manifest.workspaceId,
    kind: 'stop',
    id: uid(),
    entryId,
    at: at(0),
    timeZone: 'UTC',
  });
const readPending = async () => {
  const db = await request(indexedDB.open(DB));
  try {
    return await request(
      db.transaction('pending').objectStore('pending').getAllKeys(),
    );
  } finally {
    db.close();
  }
};
void test('ordinary recording reads only running bodies and updates one row, revision, and pending key; full restart preserves history', async (t) => {
  const store = await fresh(t, 'scope');
  const w = mixedWorkspace(1000);
  w.entries.pop();
  await store.transact((s) => {
    s.workspace = clone(w);
    s.baseline = clone(w);
    s.baselineHead = 'head-1';
  });
  const prior = await store.readRecordingView();
  assert.ok(prior.workspace.entries.length < 100);
  assert.throws(() => backup(prior), { code: 'storage.incomplete' });
  assert.throws(() => toFiles(prior.workspace), { code: 'storage.incomplete' });
  assert.throws(() => mergeWorkspaces(null, prior.workspace, w), {
    code: 'storage.incomplete',
  });
  const io = [];
  for (const type of [IDBIndex, IDBObjectStore])
    for (const op of ['getAll', 'get', 'openCursor', 'put', 'add']) {
      const original = type.prototype[op];
      if (!original) continue;
      t.mock.method(type.prototype, op, function (...args) {
        io.push([
          this.name,
          op,
          this.name === 'state'
            ? args[op === 'put' ? 1 : 0]
            : this.name === 'byEnd'
              ? args[0]
              : args[0]?.entry?.id,
        ]);
        return original.apply(this, args);
      });
    }
  const id = uid();
  const started = await store.webStore.record(prior, start(id), false);
  const stopped = await store.webStore.record(started, stop(id), false);
  assert.deepEqual(
    io,
    ['add', 'put'].flatMap((op) => [
      ['state', 'get', 'backup-index'],
      ['state', 'get', 'active'],
      ['byEnd', 'getAll', Number.MAX_SAFE_INTEGER],
      ...(op === 'add'
        ? [
            [
              'state',
              'add',
              {
                name: 'entries/' + id,
                original: null,
                mark: originalMark('entries/' + id, null),
              },
            ],
          ]
        : []),
      ['entries', op, id],
      ['pending', 'put', undefined],
      ['state', 'put', 'active'],
    ]),
  );
  assert.deepEqual(await readPending(), [['entries', id]]);
  assert.equal(stopped.localRevision, prior.localRevision + 2);
  assert.equal(stopped.revision, prior.revision + 2);
  const reopened = await import('../../lib/platform/web-store.ts?delta=reopen');
  const full = await reopened.readState();
  assert.equal(full.workspace.entries.at(-1).endedAt, at(0));
  assert.deepEqual(full.workspace.entries.slice(0, -1), w.entries);
  assert.deepEqual(full.baseline, w);
  assert.equal(full.dirty, true);
});

void test('concurrent tabs cannot both use the same revision; an aborted pending write rolls back the entry and CAS', async (t) => {
  const store = await fresh(t, 'cas');
  await store.transact((s) => {
    s.workspace = mixedWorkspace(100);
    s.workspace.entries.pop();
    s.baseline = clone(s.workspace);
  });
  const other = await import('../../lib/platform/web-store.ts?other-tab');
  const a = await store.readRecordingView(),
    b = await other.readRecordingView();
  const pair = await Promise.allSettled([
    store.webStore.record(a, start(), false),
    other.webStore.record(b, start(), false),
  ]);
  assert.equal(pair.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    pair.find((r) => r.status === 'rejected').reason.code,
    'entryEdit.changed',
  );
  const before = await store.readState();
  const id = before.workspace.entries.at(-1).id;
  const p = await store.readRecordingView();
  const put = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'put',
  ).value;
  t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    if (this.name === 'pending') throw Error('synthetic disk full');
    return put.apply(this, args);
  });
  await assert.rejects(
    store.webStore.record(p, stop(id), false),
    /synthetic disk full/,
  );
  assert.deepEqual(await other.readState(), before);
  assert.deepEqual(await readPending(), [['entries', id]]);
});

void test('asynchronous rollback keeps the running timer and revision and allows a retry', async (t) => {
  const store = await fresh(t, 'late-abort');
  const id = uid();
  const prior = await store.readRecordingView();
  await store.webStore.record(prior, start(id), false);
  const running = await store.readRecordingView();
  const before = await store.readState();
  const pending = await readPending();
  const put = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'put',
  ).value;
  let aborted = false;
  const injection = t.mock.method(
    IDBObjectStore.prototype,
    'put',
    function (...args) {
      const write = put.apply(this, args);
      if (this.name === 'entries')
        write.onsuccess = () => {
          aborted = true;
          this.transaction.abort();
        };
      return write;
    },
  );
  await assert.rejects(store.webStore.record(running, stop(id), false), {
    code: 'storage.write',
  });
  injection.mock.restore();
  assert.ok(aborted);
  assert.deepEqual(await store.readState(), before);
  assert.deepEqual(await readPending(), pending);
  await store.webStore.record(running, stop(id), false);
  const saved = await store.readState();
  assert.equal(saved.revision, before.revision + 1);
  assert.equal(saved.workspace.entries.length, 1);
  assert.equal(saved.workspace.entries[0].id, id);
  assert.equal(saved.workspace.entries[0].endedAt, at(0));
});

void test('mixed v1 hot and cold data remains readable after interrupted conversion; the next write migrates unchanged entries too', async (t) => {
  const store = await fresh(t, 'upgrade');
  const opening = indexedDB.open(DB, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('state');
  const db = await request(opening);
  const s = initialState();
  s.workspace = mixedWorkspace(100);
  const { baseline: _baseline, flight: _flight, ...active } = s;
  const tx = db.transaction('state', 'readwrite');
  tx.objectStore('state').put({ ...active, hasBaseline: true }, 'active');
  await request(tx.objectStore('state').put(s.workspace, 'baseline'));
  db.close();
  const put = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'put',
  ).value;
  const injection = t.mock.method(
    IDBObjectStore.prototype,
    'put',
    function (...args) {
      if (this.name === 'entries' && args[0].position === 5)
        throw Error('interrupted');
      return put.apply(this, args);
    },
  );
  await assert.rejects(
    store.transact((s) => s.revision++),
    /interrupted/,
  );
  injection.mock.restore();
  const read = await store.readState();
  assert.equal(read.revision, 0);
  assert.deepEqual(read.workspace, s.workspace);
  assert.deepEqual(await store.listLocalBackups(), []);
  await store.transact((s) => s.revision++);
  const after = await store.readState();
  assert.deepEqual(after.workspace, s.workspace);
  assert.deepEqual(after.baseline, s.workspace);
  assert.equal(after.revision, 1);
});

void test('range index intersects open, multi-month, DST and year boundaries before and after rebuild', async (t) => {
  const store = await fresh(t, 'range');
  const cases = [
    ['2025-03-09', 'America/New_York', 23],
    ['2025-11-02', 'America/New_York', 25],
    ['2026-01-01', 'Asia/Shanghai', 24],
  ];
  const s = await store.transact((s) => {
    const add = (start, end) =>
      addEntry(
        s.workspace,
        {
          startedAt: new Date(start).toISOString(),
          endedAt: end === null ? null : new Date(end).toISOString(),
          timeZone: 'UTC',
        },
        s.deviceId,
      );
    for (const [date, zone, hours] of cases) {
      const { start, end } = rangeBounds(date, date, zone);
      assert.equal(end - start, hours * 3600000);
      add(start - 120 * 86400000, start + 120000);
      add(start - 60000, start);
      add(end, end + 60000);
      add(start, end);
      const deleted = add(start + 1000, start + 60000);
      updateEntry(s.workspace, deleted.id, { deletedAt: at(0) });
    }
    add('2000-01-01', '2026-05-01');
    add('2025-01-01', null);
  });
  const verify = async () => {
    for (const [date, zone] of cases) {
      const range = rangeBounds(date, date, zone);
      const result = await store.entriesInRange(range);
      const seconds = (e) => [
        e.id,
        (Math.min(range.end, e.endedAt ? Date.parse(e.endedAt) : now) -
          Math.max(range.start, Date.parse(e.startedAt))) /
          1000,
      ];
      assert.deepEqual(
        result.map(seconds),
        s.workspace.entries
          .filter((e) => !e.deletedAt)
          .map(seconds)
          .filter(([, length]) => length > 0),
      );
    }
  };
  await verify();
  const pending = await readPending();
  const db = await request(indexedDB.open(DB));
  const tx = db.transaction(['state', 'entries'], 'readwrite');
  const header = await request(tx.objectStore('state').get('active'));
  header.storage.index = 0;
  tx.objectStore('state').put(header, 'active');
  for (const row of await request(tx.objectStore('entries').getAll()))
    tx.objectStore('entries').put({ ...row, months: [], end: 0 });
  db.close();
  await verify();
  await store.rebuildEntryIndex();
  await verify();
  assert.equal(
    workspaceFingerprint((await store.readState()).workspace),
    workspaceFingerprint(s.workspace),
  );
  assert.deepEqual(await readPending(), pending);
});

void test('history validates every page against one catalog index', async (t) => {
  const store = await fresh(t, 'history-references');
  await store.transact((s) => {
    s.workspace = mixedWorkspace(2200);
  });
  const view = await store.readRecordingView();
  const tasks = view.workspace.tasks;
  let inspected = 0;
  view.workspace.tasks = new Proxy(tasks, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) inspected++;
      return Reflect.get(target, key, receiver);
    },
  });
  let pages = 0;
  for await (const rows of store.webStore.history(
    view,
    new AbortController().signal,
  )) {
    assert.ok(rows.some((entry) => entry.taskId));
    pages++;
  }
  assert.ok(pages >= 3);
  assert.ok(
    inspected <= tasks.length,
    'the task catalog must not be scanned for each entry or each page',
  );
});

void test('a broken reference in the last stored page still fails history validation', async (t) => {
  const store = await fresh(t, 'history-bad-ref');
  const full = await store.transact((s) => {
    s.workspace = mixedWorkspace(2200);
  });
  const view = await store.readRecordingView();
  const recent = new Set(view.workspace.entries.map((entry) => entry.id));
  const last = full.workspace.entries.findLast(
    (entry) => !recent.has(entry.id),
  );
  const db = await request(indexedDB.open(DB));
  try {
    const entries = db
      .transaction('entries', 'readwrite')
      .objectStore('entries');
    const row = await request(entries.get(last.id));
    row.entry.taskId = 'unknown-synthetic-task';
    await request(entries.put(row));
  } finally {
    db.close();
  }
  let pages = 0;
  await assert.rejects(async () => {
    for await (const rows of store.webStore.history(
      view,
      new AbortController().signal,
    )) {
      assert.ok(rows.every((entry) => entry.id !== last.id));
      pages++;
    }
  }, /记录引用了不存在的任务/);
  assert.ok(pages >= 2);
});

void test('search reads bounded history pages and one selected row, cancels and rejects a mixed-revision sequence', async (t) => {
  const store = await fresh(t, 'paged-search');
  await store.transact((s) => {
    s.workspace = mixedWorkspace(2200);
  });
  const view = await store.readRecordingView();
  const controller = new AbortController();
  const recent = new Set(view.workspace.entries.map((e) => e.id));
  const older = new Set();
  for await (const rows of store.webStore.history(view, controller.signal)) {
    assert.ok(rows.length > 0 && rows.length <= 768);
    for (const e of rows) {
      assert.ok(!recent.has(e.id) && !older.has(e.id));
      older.add(e.id);
    }
  }
  assert.equal(older.size + recent.size, view.workspace.entryWindow.total);
  const id = older.values().next().value;
  assert.equal((await store.webStore.entry(view, id)).id, id);
  const p = store.webStore.history(view, controller.signal);
  assert.equal((await p.next()).done, false);
  controller.abort();
  assert.equal((await p.next()).done, true);
  const interrupted = store.webStore.history(
    view,
    new AbortController().signal,
  );
  assert.equal((await interrupted.next()).done, false);
  await store.transact((s) => {
    s.workspace.entries[0].description = 'changed';
  });
  await assert.rejects(interrupted.next(), { code: 'entryEdit.changed' });
  await assert.rejects(store.webStore.entry(view, id), {
    code: 'entryEdit.changed',
  });
});

import { organizeEntries, undoEntryEdit } from '../../lib/entry-organizer.ts';
import { undoScope } from '../../lib/entry-transaction.ts';
import { overlapDetails } from '../../lib/entry-intervals.ts';

void test('manual, historical edit, tombstone, protected bulk and undo read only specified IDs or intersecting candidates', async (t) => {
  const s = await fresh(t, 'scoped');
  const full = await s.transact((state) => {
    for (let i = 0; i < 40; i++) {
      const from = Date.UTC(2019, 0, 1) + i * 86400000;
      addEntry(
        state.workspace,
        {
          startedAt: new Date(from).toISOString(),
          endedAt: new Date(from + 60000).toISOString(),
          timeZone: 'UTC',
        },
        state.deviceId,
      );
    }
  });
  const first = full.workspace.entries[0],
    second = full.workspace.entries[1];
  let view = await s.readRecordingView();
  assert.equal(view.workspace.entries.length, 0);
  const all = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'getAll',
  ).value;
  const monitor = t.mock.method(
    IDBObjectStore.prototype,
    'getAll',
    function (...args) {
      assert.notEqual(this.name, 'entries', 'must not reopen the archive');
      return all.apply(this, args);
    },
  );
  const ids = [first.id, second.id];
  const apply = (scope, fn) => s.webStore.record(view, fn, false, scope);
  view = await apply({ ids }, (state) => {
    assert.deepEqual(
      state.workspace.entries.map((e) => e.id),
      ids,
    );
    updateEntry(state.workspace, first.id, { description: 'edited' });
  });
  view = await apply({ ids: [first.id] }, (state) => {
    assert.equal(state.workspace.entries.length, 1);
    updateEntry(state.workspace, first.id, { deletedAt: at(-1000) });
  });
  view = await apply({ ids: [first.id] }, (state) =>
    updateEntry(state.workspace, first.id, { deletedAt: null }),
  );
  const range = {
    start: Date.parse(first.startedAt),
    end: Date.parse(first.endedAt),
  };
  await assert.rejects(
    apply({ range }, (state) => {
      if (
        overlapDetails(state.workspace.entries, range.start, range.end, now)
          .totalMs
      )
        throw Error('overlap');
    }),
    /overlap/,
  );
  view = await apply({ ids, protect: true }, (state) =>
    organizeEntries(state.workspace, state, {
      kind: 'bulk',
      ids,
      tags: { mode: 'add', names: ['sample'] },
    }),
  );
  assert.equal(view.workspace.tags.at(-1).name, 'sample');
  assert.equal(view.entryUndo.after.length, 2);
  view = await apply({ ...undoScope(view.entryUndo), protect: true }, (state) =>
    undoEntryEdit(state.workspace, state),
  );
  assert.equal(view.entryUndo, null);
  view = await apply(
    { range: { start: now - 120000, end: now - 60000 } },
    (state) => {
      assert.equal(state.workspace.entries.length, 0);
      addEntry(
        state.workspace,
        { startedAt: at(-120000), endedAt: at(-60000), timeZone: 'UTC' },
        state.deviceId,
      );
    },
  );
  assert.equal(view.workspace.entries.length, 1);
  monitor.mock.restore();
  const saved = await s.readState();
  assert.equal(saved.workspace.entries.length, 41);
  assert.equal(saved.workspace.entries[0].description, 'edited');
  assert.equal(saved.workspace.entries[0].deletedAt, null);
  assert.deepEqual(saved.workspace.entries[0].tagIds, []);
});

void test('copy-on-write checkpoints preserve first preimages, unchanged history and original recovery slots across a full transaction', async (t) => {
  const s = await fresh(t, 'anchors');
  const full = await s.transact((state) => {
    state.workspace = mixedWorkspace(100);
    state.workspace.entries.pop();
    state.baseline = clone(state.workspace);
    state.baselineHead = 'head-0';
  });
  const original = full.workspace.entries[0];
  const scope = { ids: [original.id] };
  const edit = (prior, text, protect = false) =>
    s.webStore.record(
      prior,
      (state) =>
        updateEntry(state.workspace, original.id, { description: text }),
      false,
      { ...scope, protect },
    );
  const v = await s.readRecordingView();
  const a = await edit(v, 'a', true);
  const first = (await s.listLocalBackups())[0];
  const b = await edit(a, 'b', true);
  const second = (await s.listLocalBackups())[0];
  const c = await edit(b, 'c');
  const id = uid();
  await s.webStore.record(c, start(id), false);
  const check = async (info, name) => {
    const raw = JSON.parse(await s.readLocalBackup(info.id));
    assert.equal(raw.workspace.entries[0].description, name);
    assert.equal(raw.workspace.entries.length, 100);
    assert.deepEqual(
      raw.workspace.entries.slice(1),
      full.workspace.entries.slice(1),
    );
    assert.deepEqual(raw.recovery.baseline, full.baseline);
    assert.equal(raw.recovery.baselineHead, 'head-0');
  };
  await check(first, original.description);
  await check(second, 'a');
  await s.transact((state) => {
    state.workspace.entries.reverse();
    state.baseline = null;
    state.baselineHead = null;
    state.revision++;
  });
  await check(first, original.description);
  await check(second, 'a');
  const read = await s.readState();
  assert.equal(read.workspace.entries.at(-1).description, 'c');
  assert.equal(read.workspace.entries.length, 101);
});
void test('checkpoint failure rolls back record, backup index and shared full-view presentation', async (t) => {
  const s = await fresh(t, 'protection-rollback');
  const full = await s.transact((state) => {
    addEntry(
      state.workspace,
      { startedAt: at(-120000), endedAt: at(-60000), timeZone: 'UTC' },
      state.deviceId,
    );
  });
  const old = full.workspace.entries[0],
    id = old.id;
  const apply = () =>
    s.webStore.record(
      full,
      (state) => updateEntry(state.workspace, id, { description: 'test' }),
      false,
      { ids: [id], protect: true },
    );
  const before = await s.listLocalBackups();
  const add = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'add',
  ).value;
  const fault = t.mock.method(
    IDBObjectStore.prototype,
    'add',
    function (...args) {
      if (this.name === 'state' && args[1]?.[0] === 'original')
        throw Error('quota');
      return add.apply(this, args);
    },
  );
  await assert.rejects(apply(), /quota/);
  fault.mock.restore();
  assert.deepEqual(await s.listLocalBackups(), before);
  assert.deepEqual((await s.readState()).workspace.entries[0], old);
  const saved = await apply();
  assert.equal(saved.workspace.entryWindow, undefined);
  assert.equal(saved.workspace.entries[0].description, 'test');
  assert.notEqual(old.description, 'test');
});

void test('replaying an old widget or quick action probes its original ID after the timer has ended', async (t) => {
  const store = await fresh(t, 'replay');
  await store.transact((s) => {
    s.workspace = mixedWorkspace(100);
    s.workspace.entries.pop();
  });
  const id = uid(),
    scope = { running: true, probes: [id] };
  const started = await store.webStore.record(
    await store.readRecordingView(),
    start(id),
    false,
    scope,
  );
  const ended = await store.webStore.record(started, stop(id), false, scope);
  const replayed = await store.webStore.record(ended, start(id), false, scope);
  assert.equal(
    replayed.workspace.entries.find((e) => e.id === id).endedAt,
    at(0),
  );
  assert.equal(replayed.localRevision, ended.localRevision);
  assert.equal(
    (await store.readState()).workspace.entries.filter((e) => e.id === id)
      .length,
    1,
  );
});

void test('IndexedDB keeps one common preimage across edits during an upload and drops it after acknowledgement', async (t) => {
  const store = await fresh(t, 'sparse-flight');
  const original = mixedWorkspace(120);
  original.entries.pop();
  await store.transact((state) => {
    state.workspace = clone(original);
    state.baseline = clone(original);
    state.baselineHead = 'head-A';
  });
  const id = original.entries[0].id;
  const edit = async (description) =>
    store.webStore.record(
      await store.readRecordingView(),
      (s) => updateEntry(s.workspace, id, { description }),
      false,
      { ids: [id] },
    );
  const disk = async (key) => {
    const db = await request(indexedDB.open(DB));
    try {
      return await request(
        db.transaction('state').objectStore('state').get(key),
      );
    } finally {
      db.close();
    }
  };
  await edit('one');
  await edit('two');
  await store.transact((s) => {
    s.flight = {
      batchId: uid(),
      expectedHead: 'head-A',
      captured: clone(s.workspace),
      sent: clone(s.workspace),
    };
  });
  await edit('three');
  const row = ['merge-base', 'entries/' + id];
  assert.deepEqual((await disk(row)).original, original.entries[0]);
  assert.deepEqual((await disk('baseline')).originals, {});
  const flight = JSON.parse(await disk('flight'));
  assert.equal(flight.sent.kind, 'timeflow-base-v1');
  assert.deepEqual(flight.captured.originals, {});
  const reopened =
    await import('../../lib/platform/web-store.ts?delta=recovered-flight');
  const state = await reopened.readState();
  const description = (w) => w.entries.find((e) => e.id === id).description;
  assert.equal(description(state.workspace), 'three');
  assert.equal(description(state.flight.sent), 'two');
  assert.deepEqual(state.baseline, original);
  await reopened.transact((s) => {
    s.baseline = s.flight.sent;
    s.flight = null;
    s.baselineHead = 'head-B';
  });
  assert.equal((await disk(row)).original.description, 'two');
  assert.equal((await reopened.readState()).dirty, true);
  await reopened.transact((s) => {
    s.baseline = clone(s.workspace);
    s.baselineHead = 'head-C';
  });
  assert.equal(await disk(row), undefined);
  assert.deepEqual(await readPending(), []);
  assert.equal((await reopened.readState()).dirty, false);
});

void test('local pin and privacy updates only write metadata, never dirty history or create a pending sync', async (t) => {
  const store = await fresh(t, 'local-widget-settings');
  const id = uid();
  await store.transact((s) => {
    start(id)(s);
    s.baseline = clone(s.workspace);
    s.baselineHead = 'head-before-pin';
  });
  const initial = await store.readRecordingView();
  const put = t.mock.method(IDBObjectStore.prototype, 'put');
  const next = await store.webStore.record(
    initial,
    (s) => {
      assert.equal(s.workspace.entries[0].id, id);
      s.widgetSettings = {
        privacy: 'private',
        shortcuts: {
          workspaceId: s.workspace.manifest.workspaceId,
          pinnedTemplates: [],
          pinnedTimers: [id],
          hiddenSuggestions: [],
          boundTemplateId: null,
        },
      };
    },
    false,
    { running: true },
  );
  assert.deepEqual(
    put.mock.calls.map((call) => [call.this.name, call.arguments[1]]),
    [['state', 'active']],
  );
  assert.equal(next.revision, initial.revision + 1);
  assert.equal(next.localRevision, initial.localRevision);
  assert.equal(next.dirty, false);
  assert.deepEqual(await readPending(), []);
  const reopened =
    await import('../../lib/platform/web-store.ts?delta=reopened-pins');
  const full = await reopened.readState();
  assert.deepEqual(full.widgetSettings, next.widgetSettings);
  assert.equal(full.dirty, false);
  assert.deepEqual(full.workspace, full.baseline);
});

void test('day-first boot, older month and stale view failures use only the indexed storage revision', async (t) => {
  const store = await fresh(t, 'day-first');
  const rows = [-20 * 86400000, -4 * 3600000];
  await store.transact((s) => {
    for (const delta of rows)
      addEntry(
        s.workspace,
        {
          startedAt: at(delta),
          endedAt: at(delta + 3600000),
          timeZone: 'UTC',
          description: 'sample',
        },
        s.deviceId,
      );
  });
  const view = await store.readRecordingView(true);
  assert.equal(view.workspace.entries.length, 1);
  assert.equal((await store.readRecordingView()).workspace.entries.length, 2);
  const query = { start: now + rows[0], end: now + rows[0] + 5000 };
  assert.equal(
    (await store.entriesInRange(query, view))[0].startedAt,
    at(rows[0]),
  );
  await store.transact(start());
  await assert.rejects(store.entriesInRange(query, view), {
    code: 'entryEdit.changed',
  });
});
