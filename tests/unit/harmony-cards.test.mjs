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
import { referenceTransition } from '../../lib/quick-actions.ts';
import * as runtime from '../../lib/harmony-widget-runtime.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { addEntry, uid } from '../../lib/core.ts';
import { widgetSnapshot } from '../../lib/widget-snapshot.ts';
import { createI18n } from '../../lib/i18n/index.ts';
const source = [
  'FileLock',
  'HabitCards',
  'QuickCards',
  'WorkspaceFiles',
  'BackgroundCards',
]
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
    statSync: fs.statSync,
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
  const {
    QuickCards: Store,
    BackgroundCards,
    WorkspaceFiles,
  } = vm.runInNewContext(
    compiled + '\n({QuickCards,BackgroundCards,WorkspaceFiles});',
    {
      runtime,
      // This fixture executes the ArkTS coordinator with an in-memory
      // native binding. verify-recording checks the same protocol in Wasm.
      core: {
        decide(raw) {
          const message = JSON.parse(raw);
          assert.equal(message.op, 'transition');
          return JSON.stringify(referenceTransition(message));
        },
      },
      url: { URL },
      hilog: { info() {}, error() {} },
      setTimeout,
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
    },
  );
  try {
    await run({
      store: new Store(dir),
      background: () => new BackgroundCards(dir),
      files: () => new WorkspaceFiles(dir),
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

void test('Harmony timer and statistics colors refresh together and clear on privacy changes', () =>
  fixture(async ({ store, reopen }) => {
    const state = initialState();
    const category = state.workspace.categories[0];
    const now = Date.parse('2026-09-20T12:00:00Z');
    const i18n = createI18n('en');
    const publish = () =>
      store.publish(widgetSnapshot(state, 'UTC', now, true, i18n));
    const ago = (minutes) => new Date(now - minutes * 60000).toISOString();
    for (const [start, end] of [
      [60, 20],
      [10, null],
    ]) {
      addEntry(
        state.workspace,
        {
          categoryId: category.id,
          description: 'Synthetic timer',
          startedAt: ago(start),
          endedAt: end === null ? null : ago(end),
          timeZone: 'UTC',
        },
        state.deviceId,
      );
    }
    const sizes = [1, 2, 4];
    for (const size of sizes) store.register(String(size), 'timer', size);
    for (const color of ['#AB4722', '#388955']) {
      category.color = color;
      await publish();
      for (const size of sizes) {
        const card = reopen().data(String(size));
        assert.equal(card.timerCard.rows[0].color, color);
        assert.equal(card.statistics.rows[0].color, color);
      }
    }
    state.widgetSettings = { privacy: 'private' };
    await publish();
    for (const size of sizes) {
      const card = reopen().data(String(size));
      const row = card.timerCard.rows[0];
      assert.equal(row.color, '#5B5FEF');
      assert.equal(row.title, i18n.tr('正在计时'));
      assert.equal(row.device, '');
      assert.equal(card.statistics, null);
      assert.ok(!JSON.stringify(card).includes(category.color));
    }
  }));

void test('Harmony cards issue one opaque key per action across sizes, reordering, edit and review', () =>
  fixture(async ({ store, reopen }) => {
    const state = initialState(),
      w = state.workspace;
    const all = Array.from({ length: 6 }, (_, i) =>
      addEntry(
        w,
        {
          description: 'Item ' + i,
          startedAt: new Date(Date.now() - 60000 * (i + 2)).toISOString(),
          endedAt: null,
          timeZone: 'UTC',
        },
        i === 1 ? uid() : state.deviceId,
      ),
    );
    const update = () =>
      store.publish(
        widgetSnapshot(state, 'UTC', Date.now(), true, createI18n('en'), true),
      );
    for (const limit of [1, 2, 4])
      store.register(String(limit), 'timer', limit);
    await update();
    const published = reopen().data('2').timerCard;
    assert.equal(published.rows[1].device, 'Other device');
    assert.equal(published.rows[1].title, 'Item 1');
    for (const limit of [1, 2, 4]) {
      const card = store.data(String(limit)).timerCard;
      assert.equal(card.rows.length, limit);
      assert.match(card.remaining, new RegExp(String(6 - limit)));
      assert.equal(card.compact, limit === 1);
      assert.ok(!JSON.stringify(card).includes(all[0].id));
    }
    const token = published.rows[1].token;
    state.widgetSettings = {
      shortcuts: {
        workspaceId: w.manifest.workspaceId,
        pinnedTimers: [all[1].id],
        pinnedTemplates: [],
        hiddenSuggestions: [],
        boundTemplateId: null,
      },
    };
    await update();
    assert.equal(store.data('1').timerCard.rows[0].token, token);
    assert.ok(store.accept(token));
    const request = store.mutation();
    assert.equal(request.entryId, all[1].id);
    assert.equal(request.expectedStart, all[1].startedAt);
    store.review(request.id);
    assert.equal(reopen().mutation(), null);
    assert.equal(reopen().peek().at, request.at);
    store.acknowledge(request.id);
    all[1].startedAt = new Date(Date.now() - 5000).toISOString();
    await update();
    assert.equal(store.accept(token), false);
    assert.equal(store.accept('timers'), true);
    assert.equal(store.peek().kind, 'timers');
  }));

void test('Harmony background worker uses the monthly file store, targets the synced row, and hands short taps to UI', () =>
  fixture(async ({ store, background, files }) => {
    const state = initialState(),
      now = Date.now();
    const active = (description, offset, device) =>
      addEntry(
        state.workspace,
        {
          startedAt: new Date(now - offset).toISOString(),
          endedAt: null,
          timeZone: 'UTC',
          description,
        },
        device,
      );
    const first = active('Current', 2000, state.deviceId);
    const second = active('Synced', 120000, uid());
    files().commit({
      expected: 'empty',
      ...encodeDesktopState(state, null),
      forceBackup: false,
    });
    await background().run();
    const rows = store.data().timerCard.rows;
    assert.equal(rows.length, 2);
    assert.ok(files().catalog(false).body);
    await background().run(rows[1].token);
    const read = () => decodeDesktopState(files().read(), initialState);
    const entry = (id) => read().workspace.entries.find((e) => e.id === id);
    assert.ok(entry(second.id).endedAt);
    assert.equal(entry(first.id).endedAt, null);
    assert.equal(store.peek(), null);
    await background().run(rows[0].token);
    const review = store.peek();
    assert.equal(review.entryId, first.id);
    assert.equal(review.expectedStart, first.startedAt);
    assert.equal(store.mutation(), null);
    assert.ok(store.data().error);
    await background().run();
    assert.equal(store.peek().at, review.at);
    assert.equal(entry(first.id).endedAt, null);
  }));

void test('Harmony upgrade keeps the original v1 file through failed publication and retry', async () => {
  const { beforeDayFiles } = await import('../fixtures/pre-day.mjs');
  const { createNativeStore } =
    await import('../../lib/platform/native-store.ts');
  await fixture(async ({ files, dir, failure }) => {
    const { snapshot, workspace } = beforeDayFiles();
    const host = files();
    const file = path.join(dir, 'timeflow', 'workspace.json');
    const original = JSON.stringify(snapshot);
    fs.writeFileSync(file, original);
    const client = createNativeStore(async (cmd, args) => {
      if (cmd === 'workspace_manifest') return host.manifest();
      if (cmd === 'workspace_read') return host.read(args?.upgrade);
      assert.equal(cmd, 'workspace_commit');
      return host.commit(args);
    }, true);
    const review = await client.reviewUpgrade();
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    failure.rename = true;
    await assert.rejects(review.apply(), /storage.write/);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    failure.rename = false;
    await (await client.reviewUpgrade()).apply();
    assert.equal(await client.reviewUpgrade(), null);
    assert.equal(
      fs.readFileSync(
        path.join(dir, 'timeflow', 'before-entry-days-old-layout.json'),
        'utf8',
      ),
      original,
    );
    const records = (rows) => new Map(rows.map((row) => [row.id, row]));
    assert.deepEqual(
      records((await client.read()).workspace.entries),
      records(workspace.entries),
    );
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).format, 2);
  });
});
