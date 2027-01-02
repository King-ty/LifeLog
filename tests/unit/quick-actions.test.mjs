import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  canonical,
  clone,
  createWorkspace,
  report,
  toFiles,
  fromFiles,
  uid,
} from '../../lib/core.ts';
import { applyQuickAction } from '../../lib/quick-actions.ts';
import { createNativeStore } from '../../lib/platform/native-store.ts';
import { initialState } from '../../lib/local-state.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';

const at = '2026-09-01T09:00:00.000Z';
const state = () => ({ deviceId: uid(), conflicts: [] });
const start = (w, extra = {}) => ({
  id: uid(),
  workspaceId: w.manifest.workspaceId,
  kind: 'start',
  input: {
    startedAt: at,
    endedAt: null,
    timeZone: 'UTC',
    description: 'synthetic quick',
    ...extra,
  },
});

void test('creation request IDs prevent duplicates after restart, edits and soft deletion', () => {
  const w = createWorkspace(),
    s = state(),
    cmd = start(w);
  applyQuickAction(w, s, cmd);
  const loaded = fromFiles(toFiles(w));
  loaded.entries[0].description = 'edited later';
  loaded.entries[0].deletedAt = '2026-09-01T10:00Z';
  const before = canonical(loaded);
  assert.equal(applyQuickAction(loaded, s, cmd).changed, false);
  assert.equal(canonical(loaded), before);
  assert.equal(loaded.entries.length, 1);
});
void test('atomic switch joins exact instants and leaves other device timers alone', () => {
  const w = createWorkspace(),
    s = state(),
    cmd = start(w);
  applyQuickAction(w, s, cmd);
  const other = addEntry(
    w,
    { startedAt: at, endedAt: null, timeZone: 'UTC' },
    uid(),
  );
  const switcher = {
    ...start(w, { startedAt: '2026-09-01T10:00:00.250Z' }),
    kind: 'switch',
    stopId: cmd.id,
  };
  applyQuickAction(w, s, switcher);
  assert.equal(
    w.entries.find((e) => e.id === cmd.id).endedAt,
    '2026-09-01T10:00:00.250Z',
  );
  assert.equal(
    w.entries.find((e) => e.id === switcher.id).startedAt,
    '2026-09-01T10:00:00.250Z',
  );
  assert.equal(w.entries.find((e) => e.id === other.id).endedAt, null);
  assert.equal(applyQuickAction(w, s, switcher).changed, false);
  assert.equal(w.entries.length, 3);
  assert.equal(report(w, '2026-09-01', '2026-09-01', 'UTC').totalMs, 3600250);
});
void test('a short switch needs confirmation and freezes both boundaries at the click', () => {
  const w = createWorkspace(),
    s = state(),
    cmd = start(w, { startedAt: '2026-09-01T09:00:58.000Z' });
  applyQuickAction(w, s, cmd);
  const op = {
    ...start(w, { startedAt: '2026-09-01T09:01:03.000Z' }),
    kind: 'switch',
    stopId: cmd.id,
  };
  assert.throws(() => applyQuickAction(w, s, op), { code: 'timer.short' });
  assert.equal(w.entries[0].endedAt, null);
  applyQuickAction(w, s, { ...op, shortChoice: 'keep' });
  assert.equal(w.entries[0].endedAt, w.entries[1].startedAt);
  assert.equal(
    Date.parse(w.entries[0].endedAt) - Date.parse(w.entries[0].startedAt),
    5000,
  );
});
void test('invalid switch does not stop current timer or leak newly created tags', () => {
  const w = createWorkspace(),
    s = state(),
    cmd = start(w);
  applyQuickAction(w, s, cmd);
  const before = canonical(w);
  assert.throws(() =>
    applyQuickAction(w, s, {
      ...start(w, {
        startedAt: '2026-09-01T10:00Z',
        categoryId: uid(),
        tags: ['must not leak'],
      }),
      kind: 'switch',
      stopId: cmd.id,
    }),
  );
  assert.equal(canonical(w), before);
});
void test('stop reads latest content, preserves it and is safe to replay after another stop', () => {
  const w = createWorkspace(),
    s = state(),
    cmd = start(w);
  applyQuickAction(w, s, cmd);
  w.entries[0].description = 'changed in main';
  const stop = {
    id: uid(),
    workspaceId: w.manifest.workspaceId,
    kind: 'stop',
    entryId: cmd.id,
    at: '2026-09-01T10:00Z',
    timeZone: 'UTC',
  };
  applyQuickAction(w, s, stop);
  const before = canonical(w);
  assert.equal(
    applyQuickAction(w, s, { ...stop, at: '2026-09-01T11:00Z' }).changed,
    false,
  );
  assert.equal(canonical(w), before);
  assert.equal(w.entries[0].description, 'changed in main');
});
void test('workspace changes, conflicts, invalid IDs and stale switches are refused without mutation', () => {
  const w = createWorkspace(),
    s = state(),
    cmd = start(w);
  applyQuickAction(w, s, cmd);
  const next = {
    ...start(w, { startedAt: '2026-09-01T10:00Z' }),
    kind: 'switch',
    stopId: cmd.id,
  };
  const before = canonical(w);
  assert.throws(
    () => applyQuickAction(w, s, { ...next, workspaceId: uid() }),
    /工作区/,
  );
  assert.throws(() => applyQuickAction(w, s, { ...next, id: 'bad' }), /标识/);
  assert.throws(
    () =>
      applyQuickAction(
        w,
        { ...s, conflicts: [{ collection: 'entries', entityId: cmd.id }] },
        next,
      ),
    /冲突/,
  );
  assert.equal(canonical(w), before);
  w.entries[0].endedAt = '2026-09-01T09:30Z';
  const ended = canonical(w);
  assert.throws(() => applyQuickAction(w, s, next), /已变化/);
  assert.equal(canonical(w), ended);
});
void test('plain quick note preserves chosen date and request ID through portable files', () => {
  const w = createWorkspace(),
    s = state(),
    cmd = {
      id: uid(),
      workspaceId: w.manifest.workspaceId,
      kind: 'note',
      date: '2026-09-01',
      text: 'line one\nline two',
    };
  applyQuickAction(w, s, cmd);
  const reloaded = fromFiles(toFiles(w));
  assert.equal(applyQuickAction(reloaded, s, cmd).changed, false);
  assert.equal(reloaded.notes[0].text, cmd.text);
  assert.equal(reloaded.notes[0].date, cmd.date);
  assert.equal(reloaded.notes.length, 1);
  assert.equal(report(reloaded, cmd.date, cmd.date, 'UTC').totalMs, 0);
});
void test('native optimistic retry rebases quick actions onto the latest workspace and keeps concurrent notes', async () => {
  const saved = globalThis.window;
  globalThis.window = new EventTarget();
  try {
    const s = initialState(),
      cmd = start(s.workspace);
    let snap = {
        ...encodeDesktopState(s, null),
        version: '0',
        path: '/synthetic',
      },
      attempts = 0;
    const invoke = async (name, args) => {
      if (name === 'workspace_read') return clone(snap);
      assert.equal(name, 'workspace_commit');
      if (attempts++ === 0) {
        const concurrent = decodeDesktopState(snap, initialState);
        applyQuickAction(concurrent.workspace, concurrent, {
          id: uid(),
          workspaceId: s.workspace.manifest.workspaceId,
          kind: 'note',
          date: '2026-09-01',
          text: 'concurrent main note',
        });
        snap = {
          ...encodeDesktopState(concurrent, snap.meta),
          version: '1',
          path: '/synthetic',
        };
        return null;
      }
      assert.equal(args.expected, '1');
      snap = {
        files: args.files,
        meta: args.meta,
        version: '2',
        path: '/synthetic',
      };
      return clone(snap);
    };
    const store = createNativeStore(invoke);
    const result = await store.transact((local) =>
      applyQuickAction(local.workspace, local, cmd),
    );
    assert.equal(attempts, 2);
    assert.equal(result.workspace.entries.length, 1);
    assert.equal(result.workspace.entries[0].id, cmd.id);
    assert.equal(result.workspace.notes[0].text, 'concurrent main note');
  } finally {
    globalThis.window = saved;
  }
});

void test('an arriving remote timer invalidates an idle start, explicit parallel still works and stale switches never touch the new interval', () => {
  const w = createWorkspace(),
    s = state();
  const ordinary = { ...start(w), expectedIdle: true };
  const other = start(w);
  applyQuickAction(w, state(), other);
  const before = clone(w);
  assert.throws(() => applyQuickAction(w, s, ordinary), {
    code: 'timer.stale',
  });
  assert.throws(
    () =>
      applyQuickAction(w, s, {
        ...ordinary,
        kind: 'switch',
        stopId: other.id,
        expectedStart: '2026-09-01T08:00:00.000Z',
      }),
    { code: 'timer.stale' },
  );
  assert.deepEqual(w, before);
  assert.equal(
    applyQuickAction(w, s, { ...ordinary, expectedIdle: false }).changed,
    true,
  );
  assert.equal(applyQuickAction(w, s, ordinary).changed, false);
  assert.equal(w.entries.filter((e) => !e.endedAt).length, 2);
});

void test('native commits wait for a local command and discard its draft on failure', async () => {
  const state = initialState();
  const snapshot = {
    ...encodeDesktopState(state, null),
    version: '0',
    path: '/synthetic',
  };
  const operations = [];
  const store = createNativeStore(async (name) => {
    operations.push(name);
    return clone(snapshot);
  });
  const edit = store.transact(async (draft) => {
    await new Promise((resolve) => setImmediate(resolve));
    draft.revision++;
    throw Error('rejected command');
  });
  await assert.rejects(edit, /rejected command/);
  assert.deepEqual(operations, ['workspace_read']);
});

void test('a malformed timer receipt cannot replace private fields or commit half a switch', async () => {
  const { setActionEngine } = await import('../../lib/action-engine.ts');
  const { exchange } = await import('../../scripts/test-core.mjs');
  const w = createWorkspace();
  const s = state();
  const first = start(w, { extensions: { external: { intact: true } } });
  applyQuickAction(w, s, first);
  const next = {
    ...start(w, { startedAt: '2026-09-01T10:00:00.000Z' }),
    kind: 'switch',
    stopId: first.id,
  };
  const before = clone({ w, s });
  for (const damage of [
    (reply) => {
      delete reply.stopped;
    },
    (reply) => {
      reply.created.createdOnDeviceId = 'different-device';
    },
    (reply) => {
      reply.stopped.endedAt = null;
    },
    (reply) => {
      reply.undo.workspaceId = 'different-workspace';
    },
  ]) {
    const previous = setActionEngine((raw) => {
      const result = exchange(raw);
      if (JSON.parse(raw).op !== 'timer') return result;
      const reply = JSON.parse(result);
      damage(reply);
      return JSON.stringify(reply);
    });
    try {
      assert.throws(() => applyQuickAction(w, s, next), {
        code: 'core.command',
      });
      assert.deepEqual({ w, s }, before);
    } finally {
      setActionEngine(previous);
    }
  }
  const { runQuickAction } = await import('../../lib/quick-actions.ts');
  await runQuickAction(w, s, next);
  assert.equal(w.entries.length, 2);
  assert.equal(w.entries[0].extensions.external.intact, true);
  assert.equal(w.entries[0].description, first.input.description);
  assert.equal(w.entries[1].extensions['lifelog.switchedFrom'].entry, first.id);
  assert.deepEqual(s.entryUndo.before, before.w.entries);
  assert.deepEqual(s.entryUndo.after, w.entries);
});
