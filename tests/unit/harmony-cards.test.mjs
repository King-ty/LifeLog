// Actual ETS queue/cache logic under a Node filesystem adapter; not a launcher
// integration test. No user data, device, credentials or network is accessed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import { initialState } from '../../lib/local-state.ts';
import { applyWidgetRequest } from '../../lib/widget-actions.ts';
const source = ['FileLock', 'HabitCards', 'QuickCards']
  .map((name) =>
    fs.readFileSync(
      new URL(
        `../../harmonyos/entry/src/main/ets/host/${name}.ets`,
        import.meta.url,
      ),
      'utf8',
    ),
  )
  .join('\n');

const compiled = ts.transpileModule(
  source.replace(/^import .*;\n/gm, '').replaceAll('export ', ''),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  },
).outputText;
async function fixture(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifelog-card-'));
  const failure = { rename: false },
    updates = [];
  const adapter = {
    OpenMode: {
      CREATE: fs.constants.O_CREAT,
      READ_WRITE: fs.constants.O_RDWR,
      TRUNC: fs.constants.O_TRUNC,
    },
    accessSync: fs.existsSync,
    mkdirSync: (p) => fs.mkdirSync(p, { recursive: true }),
    readTextSync: (p) => fs.readFileSync(p, 'utf8'),
    openSync: (p, f) => ({ fd: fs.openSync(p, f), tryLock() {}, unlock() {} }),
    closeSync: (f) => fs.closeSync(f.fd),
    fsyncSync: fs.fsyncSync,
    writeSync: (fd, data, o) => {
      const b = Buffer.from(data);
      return fs.writeSync(fd, b, 0, Math.min(11, b.length), o.offset);
    },
    renameSync: (a, b) => {
      if (failure.rename) throw new Error('disk full');
      fs.renameSync(a, b);
    },
    unlinkSync: fs.unlinkSync,
    listFileSync: fs.readdirSync,
  };
  const Store = vm.runInNewContext(compiled + '\nQuickCards;', {
    fs: adapter,
    util: {
      generateRandomUUID: () => crypto.randomUUID(),
      TextEncoder: class {
        encodeInto(s) {
          return new TextEncoder().encode(s);
        }
      },
    },
    i18n: { getTimeZone: () => ({ getID: () => 'Asia/Shanghai' }) },
    formBindingData: { createFormBindingData: (x) => x },
    formProvider: {
      updateForm: async (id, data) => updates.push({ id, data }),
    },
    Date,
    JSON,
    Error,
    ArrayBuffer,
    Uint8Array,
  });
  try {
    await run({
      store: new Store(dir),
      reopen: () => new Store(dir),
      failure,
      updates,
      dir,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const view = (workspaceId, entryId = null) => ({
  workspaceId,
  entryId,
  startedAt: entryId ? '2025-01-01T01:00Z' : null,
  title: 'synthetic',
  subtitle: 'category',
  color: '#5B5FEF',
  labels: {
    start: 'Start',
    stop: 'Stop',
    quick: 'Quick',
    note: 'Note',
    hint: 'Open app to save',
  },
});
void test('Harmony card queue survives reopen; repeated taps and crash-before-ack do not duplicate starts', () =>
  fixture(async ({ store, reopen }) => {
    const state = initialState(),
      v = view(state.workspace.manifest.workspaceId);
    await store.publish(v);
    const token = store.data().token;
    assert.equal(store.accept(token), true);
    assert.equal(store.accept(token), true);
    const request = reopen().peek();
    assert.equal(request.id, token);
    assert.equal(request.timeZone, 'Asia/Shanghai');
    applyWidgetRequest(state, request);
    applyWidgetRequest(state, reopen().peek());
    assert.equal(state.workspace.entries.length, 1);
    reopen().acknowledge(token);
    assert.equal(store.peek(), null);
    const e = state.workspace.entries[0];
    await store.publish({ ...v, entryId: e.id, startedAt: e.startedAt });
    assert.equal(
      store.accept(token),
      false,
      'stale start must not stop current timer',
    );
    const stop = store.data().token;
    store.accept(stop);
    assert.throws(() => applyWidgetRequest(state, store.peek()), {
      code: 'timer.short',
    });
    assert.equal(state.workspace.entries[0].endedAt, null);
    const confirmed = {
      ...store.peek(),
      at: new Date(Date.parse(e.startedAt) + 5000).toISOString(),
      shortChoice: 'keep',
    };
    applyWidgetRequest(state, confirmed);
    assert.equal(state.workspace.entries[0].endedAt, confirmed.at);
    assert.ok(state.workspace.entries.find((item) => item.id === e.id).endedAt);
    store.acknowledge(stop);
    await store.publish(v);
    assert.notEqual(store.data().token, token);
    assert.equal(store.accept(stop), false);
  }));
void test('Harmony form registrations are independent and target token survives label updates', () =>
  fixture(async ({ store, reopen, updates }) => {
    store.register('123');
    reopen().register('456');
    await store.publish(view('a'));
    const token = store.data().token;
    assert.deepEqual(updates.map((x) => x.id).sort(), ['123', '456']);
    store.remove('123');
    updates.length = 0;
    await store.publish({ ...view('a'), title: 'renamed' });
    assert.equal(store.data().token, token);
    assert.deepEqual(
      updates.map((x) => x.id),
      ['456'],
    );
    await store.publish(view('b'));
    assert.notEqual(store.data().token, token);
    assert.equal(store.accept(token), false);
  }));
void test('Harmony card write failures retain pending action; short writes are complete', () =>
  fixture(async ({ store, reopen, failure, dir }) => {
    await store.publish(view('a'));
    store.accept(store.data().token);
    const request = store.peek();
    failure.rename = true;
    assert.throws(() => store.acknowledge(request.id), /storage.write/);
    assert.equal(reopen().peek().id, request.id);
    assert.equal(
      fs
        .readdirSync(path.join(dir, 'lifelog-cards'))
        .filter((x) => x.endsWith('.tmp')).length,
      0,
    );
    failure.rename = false;
    store.acknowledge(request.id);
    assert.equal(store.peek(), null);
  }));
void test('Harmony note/quick shortcuts navigate and never enqueue fabricated timer targets', () =>
  fixture(async ({ store }) => {
    assert.equal(store.accept('unknown'), false);
    assert.equal(store.accept('note'), true);
    assert.equal(store.peek().kind, 'note');
    assert.equal(store.peek().workspaceId, '');
    store.acknowledge(store.peek().id);
    store.accept('quick');
    assert.equal(store.peek().kind, 'quick');
  }));
void test('Harmony combined card retains statistics and safe timer targets across refresh and restart', () =>
  fixture(async ({ store, reopen, updates }) => {
    store.register('101');
    store.register('102', 'statistics');
    const v = {
      ...view('w'),
      statistics: {
        date: '2026-09-20',
        updated: '2026-09-20 12:00',
        totalText: '2:00',
        rows: [{ name: 'Work', color: '#5B5FEF', fraction: 1 }],
      },
    };
    await store.publish(v);
    assert.equal(reopen().kind('102'), 'statistics');
    assert.equal(reopen().kind('101'), 'timer');
    assert.deepEqual(
      updates.find((x) => x.id === '102').data.statistics,
      v.statistics,
    );
    assert.deepEqual(
      updates.find((x) => x.id === '101').data.statistics,
      v.statistics,
    );
    assert.equal(updates.find((x) => x.id === '102').data.title, v.title);
    assert.equal(updates.find((x) => x.id === '102').data.primary, 'Start');
    const token = updates.find((x) => x.id === '101').data.token;
    assert.equal(updates.find((x) => x.id === '102').data.token, token);
    assert.equal(reopen().accept('statistics'), true);
    assert.equal(store.peek().kind, 'statistics');
    assert.equal(store.peek().workspaceId, '');
    store.acknowledge(store.peek().id);
    assert.equal(reopen().peek(), null);
    await store.publish({
      ...v,
      statistics: { ...v.statistics, totalText: '3:00' },
    });
    assert.equal(
      reopen().data().token,
      token,
      'statistics refresh keeps the intended timer action',
    );
    assert.equal(reopen().data().statistics.totalText, '3:00');
    assert.equal(reopen().accept(token), true);
    assert.equal(store.peek().kind, 'start');
    store.acknowledge(store.peek().id);
    await store.publish({ ...v, ...view('w', 'running-entry') });
    assert.equal(
      reopen().accept(token),
      false,
      'a stale start must not stop the new timer',
    );
    assert.equal(reopen().data().primary, 'Stop');
    assert.equal(reopen().accept(reopen().data().token), true);
    assert.equal(store.peek().kind, 'stop');
    assert.equal(store.peek().entryId, 'running-entry');
    store.acknowledge(store.peek().id);
    await store.publish(view('other-workspace'));
    assert.equal(store.data().statistics, null);
  }));

void test('three Harmony forms persist independently; new navigation is queued without a timer target', () =>
  fixture(async ({ store, reopen }) => {
    store.register('801', 'timer');
    store.register('802', 'schedule');
    store.register('803', 'note');
    const snapshot = view('one');
    snapshot.agenda = { rows: [{ id: 'a', title: 'Synthetic agenda' }] };
    snapshot.latestNote = { text: 'Synthetic excerpt' };
    await store.publish(snapshot);
    assert.equal(reopen().kind('802'), 'schedule');
    assert.equal(reopen().kind('803'), 'note');
    assert.equal(reopen().data().latestNote.text, 'Synthetic excerpt');
    for (const kind of [
      'manual',
      'calendar',
      'new-plan',
      'new-task',
      'notes',
    ]) {
      assert.equal(store.accept(kind), true);
      const request = reopen().peek();
      assert.equal(request.kind, kind);
      assert.equal(request.workspaceId, '');
      assert.equal(request.entryId, '');
      store.acknowledge(request.id);
    }
    await store.publish(view('two'));
    assert.equal(reopen().data().agenda, null);
    assert.equal(reopen().data().latestNote, null);
    assert.equal(store.accept('unknown-action'), false);
  }));
