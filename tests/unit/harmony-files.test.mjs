// Exercise the actual host transaction implementation with Node filesystem
// bindings. This validates the algorithm, NOT HarmonyOS SDK/OS behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from '../fixtures/harmony-files.mjs';
import { buildFileCatalog, entryPatch } from '../../lib/file-entries.ts';
import { readFileIndex } from '../../lib/monthly-index.ts';
import { initialState } from '../../lib/local-state.ts';
import { addEntry, clone } from '../../lib/core.ts';
import { addTask } from '../../lib/tasks.ts';
import { addPlan } from '../../lib/plans.ts';
import { addNote } from '../../lib/notes.ts';
import { localBackup } from '../../lib/local-backup.ts';
import { restoreBackupState } from '../../lib/browser-store.ts';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';

function commit(store, text = 'first', forceBackup = false) {
  const previous = store.read();
  const state = decodeDesktopState(previous, initialState);
  state.workspace.preferences.reportTimezone =
    text === 'first' ? 'Asia/Shanghai' : 'Europe/London';
  return store.commit({
    expected: previous.version,
    ...encodeDesktopState(state, previous.meta),
    forceBackup,
  });
}

void test('Harmony workspace survives reopen, handles short writes and rejects stale CAS', () =>
  fixture(({ store, failures, reopen }) => {
    failures.partial = true;
    const first = commit(store);
    assert.equal(reopen().read().version, first.version);
    assert.equal(
      decodeDesktopState(reopen().read(), initialState).workspace.manifest
        .workspaceId,
      decodeDesktopState(first, initialState).workspace.manifest.workspaceId,
    );
    assert.equal(
      store.commit({ expected: 'stale', files: {}, meta: {} }),
      null,
    );
    assert.equal(store.read().version, first.version);
  }));

for (const phase of ['write', 'flush', 'rename']) {
  void test(`Harmony ${phase} failure preserves the last committed generation`, () =>
    fixture(({ store, dir, failures, reopen }) => {
      const first = commit(store);
      failures.phase = phase;
      assert.throws(
        () => commit(store, 'next', true),
        /^Error: storage\.write$/,
      );
      assert.equal(reopen().read().version, first.version);
      assert.equal(
        fs
          .readdirSync(path.join(dir, 'timeflow'))
          .filter((name) => name.endsWith('.tmp')).length,
        0,
      );
      assert.equal(store.listBackups().length, 1);
      assert.equal(
        store.readBackup(store.listBackups()[0].id).version,
        first.version,
      );
    }));
}

void test('Harmony lock contention rejects writes and backups without modifying the generation', () =>
  fixture(({ store, failures, reopen }) => {
    const first = commit(store);
    failures.phase = 'lock';
    assert.equal(commit(store, 'next'), null);
    assert.throws(() => store.createBackup(), /storage.busy/);
    assert.equal(reopen().read().version, first.version);
    assert.equal(store.listBackups().length, 0);
    failures.phase = '';
    assert.ok(commit(store, 'next'));
  }));

void test('Harmony corrupted workspace is never silently initialized or overwritten', () =>
  fixture(({ store, dir }) => {
    commit(store);
    const filename = path.join(dir, 'timeflow', 'workspace.json');
    fs.writeFileSync(filename, '{truncated');
    assert.throws(() => store.read(), /mobile.corrupt/);
    assert.throws(() => commit(store), /mobile.corrupt/);
    assert.equal(fs.readFileSync(filename, 'utf8'), '{truncated');
  }));

void test('Harmony backup retention and restore snapshots preserve portable state', () =>
  fixture(({ store }) => {
    const original = commit(store);
    for (let i = 0; i < 33; i++) store.createBackup();
    assert.equal(store.listBackups().length, 30);
    const stored = store.readBackup(store.listBackups()[0].id);
    assert.equal(stored.version, original.version);
    assert.deepEqual(
      decodeDesktopState(stored, initialState).workspace,
      decodeDesktopState(original, initialState).workspace,
    );
    assert.throws(
      () => store.readBackup('../workspace.json'),
      /backup.invalid/,
    );
  }));

void test('Harmony restores all collections and can recover the pre-restore state after reopening', () =>
  fixture(({ store, reopen }) => {
    const write = (state, forceBackup = false) => {
      const previous = store.read();
      return store.commit({
        expected: previous.version,
        ...encodeDesktopState(state, previous.meta),
        forceBackup,
      });
    };
    const original = initialState();
    const w = original.workspace;
    const task = addTask(w, { title: '恢复任务' }, original.deviceId);
    const plan = addPlan(
      w,
      {
        title: '恢复日程',
        taskId: task.id,
        schedule: {
          kind: 'all-day',
          startDate: '2026-09-17',
          endDate: '2026-09-18',
        },
      },
      original.deviceId,
    );
    addEntry(
      w,
      {
        startedAt: '2026-09-17T01:00:00Z',
        endedAt: '2026-09-17T01:30:00Z',
        timeZone: 'Asia/Shanghai',
        description: '恢复记录',
        tags: ['测试'],
        categoryId: w.categories[0].id,
        taskId: task.id,
        planId: plan.id,
      },
      original.deviceId,
    );
    addNote(w, '2026-09-17', '备份中的文字', original.deviceId);
    write(original);
    store.createBackup();
    const backupId = store.listBackups()[0].id;
    const before = clone(original);
    before.workspace.notes[0].text = '恢复前的较新文字';
    before.remote = {
      provider: 'github',
      owner: 'qa',
      repo: 'synthetic',
      branch: 'qa',
    };
    before.baseline = clone(w);
    before.baselineHead = 'old-head';
    write(before);

    const saved = decodeDesktopState(store.readBackup(backupId), initialState);
    const portable = localBackup(saved.workspace, saved);
    const restoring = decodeDesktopState(store.read(), initialState);
    restoreBackupState(restoring, portable);
    write(restoring, true);
    const restored = decodeDesktopState(reopen().read(), initialState);
    assert.deepEqual(restored.workspace, w);
    assert.equal(restored.deviceId, original.deviceId);
    assert.equal(restored.remote, null);
    assert.equal(restored.baseline, null);
    assert.equal(restored.flight, null);
    assert.equal(restored.connectionRevision, 1);

    const recovery = store
      .listBackups()
      .map((item) =>
        decodeDesktopState(store.readBackup(item.id), initialState),
      )
      .find((state) => state.workspace.notes[0]?.text === '恢复前的较新文字');
    assert.ok(recovery, 'must preserve the version replaced during restore');
    restoreBackupState(restored, localBackup(recovery.workspace, recovery));
    write(restored, true);
    const recovered = decodeDesktopState(reopen().read(), initialState);
    assert.deepEqual(recovered.workspace, before.workspace);
    assert.equal(
      recovered.remote,
      null,
      'restoration must never silently restart remote writes',
    );
  }));

void test('Harmony newest recovery snapshot survives retention with equal or reversed clocks', () =>
  fixture(({ store, clock }) => {
    clock.now = 1789620000000;
    commit(store);
    const ids = [];
    for (let i = 0; i < 35; i++) {
      store.createBackup();
      const id = store.listBackups()[0].id;
      if (ids.length)
        assert.ok(id > ids.at(-1), 'newest snapshot must sort first');
      ids.push(id);
    }
    clock.now -= 3600000;
    store.createBackup();
    const listed = store.listBackups();
    assert.equal(listed.length, 30);
    assert.ok(listed[0].id > ids.at(-1));
    assert.ok(!listed.some((item) => item.id === ids[0]));
  }));

void test('Harmony upgrades a full snapshot, atomically changes one body, keeps a cold page and rolls back interrupted publication', () =>
  fixture(async ({ store, reopen, dir, failures, reads }) => {
    const state = initialState(),
      w = state.workspace;
    const entry = (startedAt, endedAt) =>
      addEntry(
        w,
        {
          startedAt,
          endedAt,
          timeZone: 'UTC',
          source: endedAt ? 'manual' : 'timer',
        },
        state.deviceId,
      );
    entry('2018-04-01T10:00:00Z', '2018-04-01T11:00:00Z');
    const active = entry('2020-03-10T10:00:00Z', null);
    const saved = {
      format: 1,
      version: 'legacy',
      ...encodeDesktopState(state, null),
    };
    fs.writeFileSync(
      path.join(dir, 'timeflow/workspace.json'),
      JSON.stringify(saved),
    );
    const index = buildFileCatalog(w);
    const first = store.catalog(false);
    assert.equal(first.stamp, saved.version);
    assert.ok(
      !Object.keys(first.repair.files).some((key) =>
        key.startsWith('entries/'),
      ),
    );
    assert.deepEqual(
      await readFileIndex(first, new Set(), async ({ operation, args }) =>
        operation === 'indexPage'
          ? store.indexPage(args.stamp, args.month, args.offset)
          : store.index(args.stamp, args.month, args.body),
      ),
      index,
    );
    const header = () =>
      JSON.parse(
        fs.readFileSync(path.join(dir, 'timeflow/workspace.json'), 'utf8'),
      );
    assert.equal(header().format, 2);
    const cold = header().months['2018/04'];
    const coldBody = JSON.parse(
      fs.readFileSync(path.join(dir, 'timeflow/entry-objects', cold), 'utf8'),
    )['entries/2018/04/01.json'];
    assert.equal(
      reopen().read().files['entries/2018/04/01.json'],
      saved.files['entries/2018/04/01.json'],
    );
    assert.equal(store.catalog(false).repair, null);
    const selection = { folders: [], ids: [active.id] };
    reads.length = 0;
    const partial = store.select(saved.version, selection);
    assert.ok(!reads.includes(coldBody));
    assert.equal(
      Object.keys(partial.files).filter((name) => name.startsWith('entries/'))
        .length,
      1,
    );
    const before = decodeDesktopState(partial, initialState).workspace;
    const next = clone(before);
    next.entries[0].endedAt = '2020-03-10T10:05:00Z';
    next.entries[0].endTimeZone = 'UTC';
    const delta = entryPatch(index, before, next);
    const patch = {
      selection,
      stamp: saved.version,
      expected: saved.version,
      files: delta.files,
      removed: delta.removed,
      meta: { revision: 1, localRevision: 1, dirty: true },
      catalog: JSON.stringify(delta.catalog),
      monthCatalogs: delta.monthCatalogs,
      forceBackup: false,
    };
    failures.phase = 'rename';
    assert.throws(() => store.record(patch), /storage.write/);
    assert.equal(reopen().read().version, saved.version);
    assert.equal(header().months['2018/04'], cold);
    failures.phase = '';
    const version = store.record(patch);
    assert.notEqual(version, saved.version);
    assert.equal(store.record(patch), null);
    assert.equal(header().months['2018/04'], cold);
    assert.equal(store.select(saved.version, selection), null);
    const after = decodeDesktopState(reopen().read(), initialState);
    assert.equal(
      after.workspace.entries.find((e) => e.id === active.id).endedAt,
      next.entries[0].endedAt,
    );
    assert.equal(after.workspace.entries.length, 2);
    assert.equal(store.listBackups().length, 0);
    assert.equal(
      store.commit({
        expected: version,
        ...encodeDesktopState(after, null),
        forceBackup: true,
      }).format,
      1,
    );
    assert.equal(header().months['2018/04'], cold);
    assert.equal(store.catalog(false).repair, null);
    assert.equal(
      reopen().read().files['entries/2018/04/01.json'],
      saved.files['entries/2018/04/01.json'],
    );
  }));

void test('Harmony clears only abandoned document scratch pages, never on widget open', () =>
  fixture(({ store, dir, reopen }) => {
    const previous = commit(store);
    const id = crypto.randomUUID();
    const step = { id, op: 'put', slot: 0, body: 'synthetic' };
    store.transfer(step);
    const root = path.join(dir, 'timeflow');
    const page = path.join(root, `transfer-${id}-0.json`);
    const interrupted = `${page}.${crypto.randomUUID()}.tmp`;
    const other = `${page}.keep`;
    const incomplete = path.join(
      root,
      'entry-objects',
      `${crypto.randomUUID()}.json.${crypto.randomUUID()}.tmp`,
    );
    fs.writeFileSync(interrupted, 'partial');
    fs.writeFileSync(incomplete, 'partial');
    fs.writeFileSync(other, 'unrelated');
    assert.equal(reopen().transfer({ ...step, op: 'get' }), 'synthetic');
    store.discardDocumentTransfers();
    assert.equal(fs.existsSync(page), false);
    assert.equal(fs.existsSync(interrupted), false);
    assert.equal(fs.existsSync(incomplete), false);
    assert.equal(fs.readFileSync(other, 'utf8'), 'unrelated');
    assert.deepEqual(
      structuredClone(reopen().read()),
      structuredClone(previous),
    );
  }));

for (const interrupt of ['new document', 'widget update', 'corrupt page']) {
  void test(`Harmony staged day writes cannot publish after a ${interrupt}`, () =>
    fixture(async ({ store, dir, reopen, clock }) => {
      const id = crypto.randomUUID();
      let current = commit(store);
      const encoded = {};
      for (let n = 1; n <= 42; n++) {
        const startedAt = new Date(Date.UTC(2026, 0, n)).toISOString();
        encoded[
          'entries/' + startedAt.slice(0, 10).replaceAll('-', '/') + '.json'
        ] = JSON.stringify([{ id: crypto.randomUUID(), startedAt }]);
      }
      const root = path.join(dir, 'timeflow');
      const staged = { op: 'put', id, slot: 0, body: JSON.stringify(encoded) };
      const checksum = store.transfer(staged);
      if (interrupt === 'corrupt page')
        fs.writeFileSync(path.join(root, `transfer-${id}-0.json`), '{}');
      clock.now = 0;
      const pending = store.transfer({
        op: 'commit',
        id,
        expected: current.version,
        parts: { 0: checksum },
        files: current.files,
        meta: current.meta,
        entryIndex: { monthCatalogs: {} },
      });
      const objects = () => fs.readdirSync(path.join(root, 'entry-objects'));
      if (interrupt === 'corrupt page') {
        await assert.rejects(pending, /storage.journal/);
      } else {
        assert.ok(objects().length > 0 && objects().length < 42);
        assert.equal(reopen().read().version, current.version);
        if (interrupt === 'widget update') current = commit(reopen(), 'other');
        else store.discardDocumentTransfers();
        assert.equal(await pending, null);
      }
      assert.deepEqual(objects(), []);
      assert.deepEqual(
        structuredClone(reopen().read()),
        structuredClone(current),
      );
      await store.transfer({ op: 'dispose', id });
    }));
}

void test('Harmony transfer keeps the original header on publication failure and installs a complete month index on retry', async (t) => {
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  return fixture(async ({ store, failures, reopen }) => {
    const { createNativeStore } =
      await import('../../lib/platform/native-store.ts');
    const { fileTransfer } = await import('../../lib/platform/native-bulk.ts');
    const invoke = async (command, args) => {
      if (command === 'workspace_transfer') return store.transfer(args.step);
      if (command === 'workspace_catalog') return store.catalog(args.rebuild);
      if (command === 'workspace_select')
        return store.select(args.stamp, args.selection);
      if (command === 'workspace_index')
        return store.index(args.stamp, args.month, args.body);
      if (command === 'workspace_index_page')
        return store.indexPage(args.stamp, args.month, args.offset);
      throw new Error(command);
    };
    const original = commit(store);
    const client = createNativeStore(invoke, true, true);
    const session = await fileTransfer(invoke, () => client.readView());
    const source = await session.current();
    const state = structuredClone(source.state);
    const rows = session.table();
    for (const day of ['2024-02-29', '2024-03-01']) {
      const entry = addEntry(
        state.workspace,
        {
          description: 'fixture',
          timeZone: 'UTC',
          startedAt: day + 'T00:00Z',
          endedAt: day + 'T00:30Z',
        },
        'test',
      );
      await rows.append([[rows.count, entry]]);
    }
    state.workspace.entries = [];
    state.revision++;
    failures.phase = 'rename';
    await assert.rejects(
      session.commit(source, { state, entries: rows }),
      /storage.write/,
    );
    assert.equal(reopen().read().version, original.version);
    failures.phase = '';
    const result = await session.commit(source, { state, entries: rows });
    assert.equal(result.workspace.entryWindow.total, 2);
    await assert.rejects(
      session.check(source),
      (e) => e.code === 'backup.staleReview',
    );
    await session.dispose();
    const next = reopen();
    assert.equal(next.catalog(false).repair, null);
    const saved = decodeDesktopState(next.read(), initialState);
    assert.equal(saved.workspace.entries.length, 2);
    const again = await client.bulk();
    try {
      assert.equal((await again.current()).entries.count, 2);
    } finally {
      await again.dispose();
    }
  });
});
