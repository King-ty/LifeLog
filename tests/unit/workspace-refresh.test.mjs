import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceRefresh } from '../../lib/workspace-refresh.ts';
import {
  observeWorkspace,
  broadcastWorkspace,
} from '../../lib/platform/workspace-events.ts';
import {
  readState,
  transact,
  mutateWorkspace,
  workspaceDirty,
} from '../../lib/browser-store.ts';
import { sameContent } from '../../lib/content-equal.ts';
import { canonical, clone, addEntry } from '../../lib/core.ts';
import { mixedWorkspace } from '../../scripts/fixtures/mixed-workspace.mjs';

const tick = () => new Promise((r) => setImmediate(r));
void test('refresh coalesces bursts, discards stale reads after commit, and still loads later external writes', async () => {
  const reads = [],
    applied = [],
    errors = [];
  const loader = workspaceRefresh(
    () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
    (s) => applied.push(s),
    (e) => errors.push(e),
  );
  loader.refresh();
  loader.refresh();
  loader.refresh();
  assert.equal(reads.length, 1);
  reads[0].resolve('stale');
  await tick();
  assert.equal(reads.length, 2);
  assert.deepEqual(applied, []);
  loader.refresh('committed');
  reads[1].resolve('older');
  await tick();
  assert.deepEqual(applied, ['committed']);
  loader.refresh();
  reads[2].resolve('external');
  await tick();
  assert.deepEqual(applied, ['committed', 'external']);
  loader.refresh();
  loader.refresh('newer');
  reads[3].reject(Error('stale failure'));
  await tick();
  assert.deepEqual(errors, []);
  loader.refresh();
  reads[4].reject(Error('current failure'));
  await tick();
  assert.equal(errors.length, 1);
  loader.refresh();
  loader.dispose();
  reads[5].resolve('unmounted');
  await tick();
  loader.refresh('disposed');
  assert.deepEqual(applied, ['committed', 'external', 'newer']);
});

void test('content comparison preserves timestamps, extensions, missing keys, array order and real edits', () => {
  const left = mixedWorkspace(100),
    right = clone(left);
  right.entries[2].updatedAt = '2026-09-18T00:00Z';
  assert.equal(sameContent(left, right), canonical(left) === canonical(right));
  right.entries[2].extensions = { custom: ['a', { z: 2, a: null }] };
  assert.equal(sameContent(left, right), false);
  left.entries[2].extensions = { custom: ['a', { a: null, z: 2 }] };
  assert.equal(sameContent(left, right), true);
  for (const [a, b] of [
    [{ x: undefined }, { x: null }],
    [{}, { x: null }],
    [
      [1, 2],
      [2, 1],
    ],
    [null, undefined],
    [{ x: 1 }, { x: 2 }],
    [[], {}],
  ])
    assert.equal(sameContent(a, b), canonical(a) === canonical(b));
  right.entries[2].deletedAt = '2026-09-18T00:00Z';
  assert.equal(sameContent(left, right), false);
  right.entries[2].deletedAt = null;
  assert.equal(sameContent(left, right), true);
});

void test('only committed storage snapshots are announced; receipt shares identity but cannot mutate persisted data', async () => {
  globalThis.window = new EventTarget();
  globalThis.BroadcastChannel = undefined;
  await readState();
  const events = [];
  const stop = observeWorkspace((s) => events.push(s));
  const saved = await mutateWorkspace((w, s) =>
    addEntry(
      w,
      {
        description: 'committed',
        timeZone: 'UTC',
        startedAt: '2026-09-18T00:00Z',
        endedAt: '2026-09-18T01:00Z',
      },
      s.deviceId,
    ),
  );
  assert.equal(events.length, 1);
  assert.equal(events[0], saved);
  saved.workspace.entries[0].description = 'only in memory';
  assert.equal(
    (await readState()).workspace.entries[0].description,
    'committed',
  );
  const before = await readState();
  const timestampOnly = await mutateWorkspace((w) => {
    w.entries[0].updatedAt = '2026-09-18T02:00:00Z';
  });
  assert.equal(timestampOnly.localRevision, before.localRevision);
  const edited = await mutateWorkspace((w) => {
    w.entries[0].description = 'edited';
  });
  assert.equal(edited.localRevision, before.localRevision + 1);
  const count = events.length;
  await assert.rejects(
    transact((s) => {
      s.workspace.entries = [];
      throw Error('abort');
    }),
  );
  assert.equal(events.length, count);
  window.dispatchEvent(new Event('timeflow-changed'));
  assert.equal(events.at(-1), undefined);
  stop();
  await transact(() => {});
  assert.equal(events.length, count + 1);
});

void test('same-window broadcast is ignored, but older and other-window senders still refresh', () => {
  globalThis.window = new EventTarget();
  const channels = new Set();
  globalThis.BroadcastChannel = class extends EventTarget {
    constructor() {
      super();
      channels.add(this);
    }
    postMessage(data) {
      for (const channel of channels)
        if (channel !== this)
          channel.dispatchEvent(new MessageEvent('message', { data }));
    }
    close() {
      channels.delete(this);
    }
  };
  const seen = [];
  const stop = observeWorkspace((s) => seen.push(s));
  broadcastWorkspace();
  assert.equal(seen.length, 0);
  const another = new BroadcastChannel();
  another.postMessage({ source: 'another-window' });
  another.postMessage('changed');
  assert.deepEqual(seen, [undefined, undefined]);
  stop();
  another.postMessage('changed');
  assert.equal(seen.length, 2);
  another.close();
  globalThis.BroadcastChannel = undefined;
});

void test('denied cross-window messaging does not block subscriptions or committed saves', async () => {
  globalThis.window = new EventTarget();
  globalThis.BroadcastChannel = class {
    constructor() {
      throw new DOMException('Messaging unavailable', 'SecurityError');
    }
  };
  const seen = [];
  let stop;
  try {
    assert.doesNotThrow(() => {
      stop = observeWorkspace((state) => seen.push(state));
    });
    assert.doesNotThrow(() => broadcastWorkspace());
    const saved = await transact((state) => {
      state.revision++;
      addEntry(
        state.workspace,
        {
          description: 'saved without broadcast',
          timeZone: 'UTC',
          startedAt: '2026-09-18T00:00:00Z',
          endedAt: '2026-09-18T00:01:00Z',
        },
        state.deviceId,
      );
    });
    assert.equal(seen.at(-1), saved);
    assert.equal(
      (await readState()).workspace.entries.at(-1).description,
      'saved without broadcast',
    );
    stop();
    const count = seen.length;
    await transact((state) => state.revision++);
    assert.equal(seen.length, count);
  } finally {
    stop?.();
    globalThis.BroadcastChannel = undefined;
  }
});

void test('failed broadcasts close their channel and leave committed state readable', async () => {
  globalThis.window = new EventTarget();
  let opened = 0,
    closed = 0;
  globalThis.BroadcastChannel = class {
    constructor() {
      opened++;
    }
    postMessage() {
      throw new DOMException('Messaging unavailable', 'InvalidStateError');
    }
    close() {
      closed++;
    }
  };
  try {
    assert.doesNotThrow(() => broadcastWorkspace());
    const saved = await transact((state) => {
      state.revision++;
      addEntry(
        state.workspace,
        {
          description: 'save receipt survived',
          timeZone: 'UTC',
          startedAt: '2026-09-18T00:00:00Z',
          endedAt: '2026-09-18T00:01:00Z',
        },
        state.deviceId,
      );
    });
    assert.equal(
      (await readState()).workspace.entries.at(-1).description,
      saved.workspace.entries.at(-1).description,
    );
    assert.ok(opened >= 2);
    assert.equal(closed, opened);
  } finally {
    globalThis.BroadcastChannel = undefined;
  }
});

void test('deferred draft writes persist locally without bumping localRevision, while validation and conflict guards still hold', async () => {
  globalThis.window = new EventTarget();
  globalThis.BroadcastChannel = undefined;
  const created = await mutateWorkspace((w, s) =>
    addEntry(
      w,
      {
        description: '',
        timeZone: 'UTC',
        startedAt: '2026-09-18T03:00:00Z',
        endedAt: '2026-09-18T03:05:00Z',
        source: 'timer',
      },
      s.deviceId,
    ),
  );
  const id = created.workspace.entries.at(-1).id;
  const synced = await transact((s) => {
    s.baseline = clone(s.workspace);
  });
  assert.equal(workspaceDirty(synced), false);
  const draft = await mutateWorkspace(
    (w) => {
      w.entries.find((e) => e.id === id).description = 'typing a note';
    },
    { deferSync: true },
  );
  assert.equal(draft.revision, synced.revision + 1);
  assert.equal(draft.localRevision, synced.localRevision);
  assert.equal(workspaceDirty(draft), true);
  assert.equal(
    (await readState()).workspace.entries.find((e) => e.id === id).description,
    'typing a note',
  );
  await assert.rejects(
    mutateWorkspace(
      (w) => {
        w.entries.find((e) => e.id === id).startedAt = 'not-a-date';
      },
      { deferSync: true },
    ),
  );
  await transact((s) => {
    s.conflicts = [
      {
        id: 'entries:' + id,
        collection: 'entries',
        entityId: id,
        base: null,
        local: null,
        remote: null,
      },
    ];
  });
  await assert.rejects(
    mutateWorkspace(
      (w) => {
        w.entries.find((e) => e.id === id).description = 'overwrite conflict';
      },
      { deferSync: true },
    ),
    /冲突/,
  );
  assert.equal(
    (await readState()).workspace.entries.find((e) => e.id === id).description,
    'typing a note',
  );
});
