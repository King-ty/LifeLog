import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import {
  addEntry,
  clone,
  fromFiles,
  toFiles,
  updateEntry,
} from '../../lib/core.ts';
import {
  buildFileCatalog,
  entryPatch,
  monthCatalogs,
} from '../../lib/file-entries.ts';
import { initialState } from '../../lib/local-state.ts';
import { encodeDesktopState } from '../../lib/desktop-state.ts';
import { readFileIndex } from '../../lib/monthly-index.ts';
import { archiveBlob, readArchive } from '../../lib/archive-backup.ts';
import { restoreBackupState } from '../../lib/browser-store.ts';
import { createNativeStore } from '../../lib/platform/native-store.ts';
import { fixture } from '../fixtures/harmony-files.mjs';

globalThis.window = new EventTarget();

function sample() {
  const s = initialState();
  const add = (start, end) =>
    addEntry(
      s.workspace,
      {
        startedAt: start,
        endedAt: end,
        source: end ? 'manual' : 'timer',
        timeZone: 'UTC',
        description: 'Synthetic private text',
      },
      s.deviceId,
    );
  const active = add('2001-01-01T00:00:00Z', null);
  const crossing = add('2010-08-31T23:30:00Z', '2010-09-01T00:30:00Z');
  const closed = add('2015-12-10T08:00:00Z', '2015-12-10T08:15:00Z');
  const deleted = add('2018-02-01T00:00:00Z', null);
  deleted.deletedAt = '2018-02-01T00:05:00Z';
  return { s, active, crossing, closed, deleted };
}

function connection(store, log = []) {
  return createNativeStore(async (command, args) => {
    switch (command) {
      case 'workspace_catalog':
        return store.catalog(args.rebuild);
      case 'workspace_index_page': {
        const page = store.indexPage(args.stamp, args.month, args.offset);
        if (page)
          log.push([args.month, args.offset, Object.keys(page.files).length]);
        return page;
      }
      case 'workspace_index':
        return store.index(args.stamp, args.month, args.body);
      case 'workspace_select':
        return store.select(args.stamp, args.selection);
      default:
        assert.fail('Unexpected full read or write: ' + command);
    }
  }, true);
}

void test('monthly checkpoints carry local ID lists and moves refresh only both affected months', async () => {
  const { s, closed } = sample();
  const original = fromFiles(toFiles(s.workspace));
  const catalog = buildFileCatalog(original);
  const parts = monthCatalogs(catalog, Object.keys(catalog.months));
  const months = Object.fromEntries(
    Object.entries(parts).map(([month, body]) => [
      month,
      { stamp: month, body },
    ]),
  );
  assert.deepEqual(JSON.parse(parts['2015/12']).members['10'], [closed.id]);
  const result = await readFileIndex(
    { stamp: 'initial', repair: { files: {}, months } },
    new Set(),
    async ({ operation, args }) => {
      assert.equal(operation, 'index');
      assert.equal(args.month, '');
      assert.doesNotMatch(args.body, /Synthetic private text/);
      assert(!args.body.includes(closed.id));
      return true;
    },
  );
  assert.deepEqual(result, catalog);
  const next = clone(original);
  updateEntry(next, closed.id, { startedAt: '2015-11-30T23:59:59Z' });
  const delta = entryPatch(catalog, original, next);
  assert.deepEqual(Object.keys(delta.monthCatalogs).sort(), [
    '2015/11',
    '2015/12',
  ]);
  assert.equal(JSON.parse(delta.monthCatalogs['2015/12']).count, 0);
  assert.equal(
    JSON.parse(delta.monthCatalogs['2015/11']).exceptions[closed.id][0],
    '2015/11',
  );
  assert.deepEqual(delta.catalog, buildFileCatalog(next));
});
function importingClient(store, beforeCommit) {
  return createNativeStore(async (command, args) => {
    if (command === 'workspace_read') return store.read();
    assert.equal(command, 'workspace_commit');
    assert.ok(args.entryIndex);
    assert.ok(
      !JSON.stringify(args.entryIndex).includes('Synthetic private text'),
    );
    assert.ok(!Object.hasOwn(args.meta, 'entryIndex'));
    beforeCommit?.(args);
    return store.commit(args);
  }, true);
}

void test('full native imports prepare the selected physical months while serializing, including moved and deleted rows', () =>
  fixture(async ({ store, reopen, dir, failures }) => {
    const { s, active, crossing, closed, deleted } = sample();
    const client = importingClient(store);
    const imported = await readArchive(await archiveBlob(s));
    await client.transact((d) => restoreBackupState(d, imported));
    const root = join(dir, 'timeflow');
    const table = join(root, 'entry-catalog.json');
    const part = join(root, 'entry-months/2001-01.json');
    const original = fs.statSync(part).ino;
    const first = store.catalog(false);
    assert.equal(first.repair, null);
    assert.deepEqual(JSON.parse(first.body), buildFileCatalog(s.workspace));
    const pages = [];
    const current = await connection(reopen(), pages).readView(true);
    assert.equal(current.workspace.entryWindow.total, 4);
    assert(current.workspace.entries.some((e) => e.id === active.id));
    assert(!current.workspace.entries.some((e) => e.id === deleted.id));
    assert.deepEqual(pages, []);
    failures.phase = 'rename';
    await assert.rejects(
      client.transact((d) => {
        d.workspace.entries = [];
      }),
      /storage.write/,
    );
    failures.phase = '';
    assert.equal(store.catalog(false).body, first.body);
    const saved = await client.transact((d) => {
      const w = d.workspace;
      w.entries = w.entries.filter((e) => e.id !== crossing.id);
      updateEntry(w, closed.id, {
        startedAt: '2017-02-01T08:00:00Z',
        endedAt: '2017-02-01T08:15:00Z',
      });
    });
    assert.equal(fs.statSync(part).ino, original);
    assert.deepEqual(
      JSON.parse(store.catalog(false).body),
      buildFileCatalog(saved.workspace),
    );
    fs.unlinkSync(table);
    await connection(reopen(), pages).readView(true);
    assert.deepEqual(pages, []);
    assert.equal(JSON.parse(store.catalog(false).body).months['2017/02'], 1);
  }));

void test('a retry rebuilds the import index from the winner and preserves noncanonical file locations', () =>
  fixture(async ({ store, reopen }) => {
    const { s, active } = sample();
    const before = encodeDesktopState(s, null);
    updateEntry(s.workspace, active.id, { startedAt: '1999-12-31T23:45:00Z' });
    Object.assign(before, encodeDesktopState(s, null));
    const attempts = [];
    const client = importingClient(store, (args) => {
      attempts.push(JSON.parse(args.entryIndex.catalog).count);
      if (attempts.length === 1)
        assert.ok(
          store.commit({ expected: 'empty', forceBackup: false, ...before }),
        );
    });
    const committed = await client.transact((d) => {
      d.localRevision = (d.localRevision || 0) + 1;
    });
    assert.deepEqual(attempts, [0, 4]);
    const current = store.catalog(false);
    assert.equal(current.repair, null);
    assert.equal(JSON.parse(current.body).exceptions[active.id][0], '1999/12');
    assert.deepEqual(
      JSON.parse(current.body),
      buildFileCatalog(committed.workspace),
    );
    const pages = [];
    const view = await connection(reopen(), pages).readView(true);
    assert(view.workspace.entries.some((e) => e.id === active.id));
    assert.deepEqual(pages, []);
  }));

void test('a range repairs an externally edited interval even with an unchanged directory token', () =>
  fixture(async ({ store, dir, reopen }) => {
    const { s, closed, active } = sample();
    store.commit({
      expected: 'empty',
      ...encodeDesktopState(s, null),
      forceBackup: false,
    });
    const log = [];
    const client = connection(store, log);
    const prior = await client.readView(true);
    const directory = join(dir, 'timeflow/entry-objects');
    const read = (path) => JSON.parse(fs.readFileSync(path, 'utf8'));
    const header = read(join(dir, 'timeflow/workspace.json'));
    const page = read(join(directory, header.months['2015/12']));
    const file = join(directory, page['entries/2015/12/10.json']);
    const entry = {
      ...read(file)[0],
      source: 'timer',
      endedAt: null,
      endTimeZone: null,
    };
    fs.writeFileSync(file, JSON.stringify([entry]));
    log.length = 0;
    const rows = await client.range(
      {
        start: Date.UTC(2015, 11, 10),
        end: Date.UTC(2015, 11, 11),
      },
      prior,
    );
    assert.ok(rows.some((e) => e.id === closed.id && !e.endedAt));
    assert.deepEqual(log, [['2015/12', 0, 1]]);
    const after = await connection(reopen(), log).readView(true);
    assert.deepEqual(
      after.workspace.entries.map((e) => e.id).sort(),
      [closed.id, active.id].sort(),
    );
    assert.equal(log.length, 1);
  }));

void test('cache write failure preserves selected data, and a racing change retries from the new guard', () =>
  fixture(async ({ store, dir, reopen }) => {
    const { s, closed } = sample();
    const saved = store.commit({
      expected: 'empty',
      ...encodeDesktopState(s, null),
      forceBackup: false,
    });
    const local = join(dir, 'timeflow');
    const target = join(local, 'entry-months');
    // Block the optional cache directory, never an authoritative object.
    fs.writeFileSync(target, 'not a directory');
    fs.mkdirSync(join(local, 'entry-catalog.json'));
    const view = await connection(store).readView(true);
    assert.equal(view.workspace.entryWindow.total, 4);
    assert.equal(reopen().read().version, saved.version);
    fs.rmSync(target);
    fs.rmdirSync(join(local, 'entry-catalog.json'));
    const concurrent = reopen();
    const original = store.indexPage.bind(store);
    let writes = 0;
    store.indexPage = (stamp, month, offset) => {
      if (month === '2015/12' && !writes) {
        updateEntry(s.workspace, closed.id, {
          description: 'Concurrent replacement',
        });
        s.revision++;
        assert.ok(
          concurrent.commit({
            expected: saved.version,
            ...encodeDesktopState(s, null),
            forceBackup: false,
          }),
        );
        writes++;
      }
      return original(stamp, month, offset);
    };
    const client = connection(store);
    const latest = await client.readView(true);
    assert.equal(writes, 1);
    assert.equal(latest.revision, s.revision);
    assert.equal(
      (await client.entry(latest, closed.id)).description,
      'Concurrent replacement',
    );
  }));

void test('bounded recovery resumes after the last complete month and retains old timers, tombstones and cross-month rows', () =>
  fixture(async ({ store, reopen, dir, reads }) => {
    const { s, active, crossing, closed, deleted } = sample();
    for (let i = 0; i < 256; i++)
      s.workspace.entries.push({
        ...closed,
        startedAt: new Date(Date.UTC(2015, 11, 1 + (i % 9), 8)).toISOString(),
        endedAt: new Date(Date.UTC(2015, 11, 1 + (i % 9), 9)).toISOString(),
        id: 'synthetic-' + String(i).padStart(5, '0'),
      });
    const saved = store.commit({
      expected: 'empty',
      ...encodeDesktopState(s, null),
      forceBackup: false,
    });
    const header = JSON.parse(
      fs.readFileSync(join(dir, 'timeflow/workspace.json')),
    );
    const index = join(dir, 'timeflow/entry-catalog.json');
    const shard = (month) =>
      join(dir, 'timeflow/entry-months', month + '.json');
    const first = store.catalog(false);
    assert.equal(first.stamp, saved.version);
    assert.equal(
      Object.keys(first.repair.files).some((p) => p.startsWith('entries/')),
      false,
    );
    const order = [];
    const cancelled = await readFileIndex(
      first,
      new Set(),
      async ({ operation, args }) => {
        if (operation === 'index')
          return store.index(args.stamp, args.month, args.body);
        order.push([args.month, args.offset]);
        if (args.offset) return null;
        return store.indexPage(args.stamp, args.month, args.offset);
      },
    );
    assert.equal(cancelled, null);
    assert.deepEqual(order, [
      ['2018/02', 0],
      ['2015/12', 0],
      ['2015/12', 8],
    ]);
    assert.ok(fs.existsSync(shard('2018-02')));
    assert.ok(!fs.existsSync(shard('2015-12')));
    assert.ok(!fs.existsSync(index));
    const log = [];
    const progress = [];
    const view = await connection(reopen(), log).readView(true, (value) =>
      progress.push(value),
    );
    assert.deepEqual(
      progress.map((p) => [p.done, p.total]),
      [
        [1, 4],
        [2, 4],
        [3, 4],
        [4, 4],
      ],
    );
    await connection(reopen(), log).readView(true, () =>
      assert.fail('Warm open showed repair progress'),
    );
    assert.deepEqual(log, [
      ['2015/12', 0, 8],
      ['2015/12', 8, 2],
      ['2010/08', 0, 1],
      ['2001/01', 0, 1],
    ]);
    assert.equal(view.workspace.entryWindow.total, 260);
    assert.deepEqual(
      view.workspace.entries.map((e) => e.id),
      [active.id],
    );
    const expected = buildFileCatalog(s.workspace);
    assert.equal(expected.exceptions[deleted.id][3], false);
    assert.deepEqual(JSON.parse(store.catalog(false).body), expected);
    assert.ok(expected.exceptions[crossing.id]);
    log.length = 0;
    fs.writeFileSync(index, 'bad');
    await connection(reopen(), log).readView(true);
    assert.deepEqual(log, []);
    const untouched = fs.statSync(shard('2015-12'), { bigint: true }).ino;
    fs.writeFileSync(shard('2010-08'), 'truncated');
    fs.unlinkSync(index);
    const cold = JSON.parse(
      fs.readFileSync(
        join(dir, 'timeflow/entry-objects', header.months['2015/12']),
      ),
    );
    reads.length = 0;
    await connection(reopen(), log).readView(true);
    assert.deepEqual(log, [['2010/08', 0, 1]]);
    assert.ok(!Object.values(cold).some((name) => reads.includes(name)));
    assert.equal(
      fs.statSync(shard('2015-12'), { bigint: true }).ino,
      untouched,
    );
    assert.deepEqual(JSON.parse(store.catalog(false).body), expected);
    assert.equal(store.read().version, saved.version);
  }));

void test('a whole-workspace change keeps unchanged pages and invalidates stale recovery checkpoints', () =>
  fixture(async ({ store, reopen }) => {
    const { s, closed } = sample();
    const saved = store.commit({
      expected: 'empty',
      ...encodeDesktopState(s, null),
      forceBackup: false,
    });
    const stale = store.catalog(false);
    const key = stale.repair.months['2015/12'].stamp;
    await connection(store).readView(true);
    updateEntry(s.workspace, closed.id, { description: 'New value' });
    const next = store.commit({
      expected: saved.version,
      ...encodeDesktopState(s, null),
      forceBackup: false,
    });
    assert.equal(store.indexPage(key, '2015/12', 0), null);
    assert.equal(store.index(key, '2015/12', 'stale'), false);
    assert.equal(store.index(stale.stamp, '', 'stale'), false);
    const log = [];
    await connection(reopen(), log).readView(true);
    assert.deepEqual(log, [['2015/12', 0, 1]]);
    assert.equal(store.read().version, next.version);
    assert.deepEqual(
      JSON.parse(store.catalog(false).body),
      buildFileCatalog(s.workspace),
    );
  }));

void test('invalid page contents, missing progress, mismatched paths and duplicate IDs cannot publish an aggregate', async () => {
  const { s, closed } = sample();
  const files = toFiles({ ...s.workspace, entries: [] });
  const months = { '2015/12': { stamp: 'a' }, '2016/01': { stamp: 'b' } };
  for (const problem of [
    'path',
    'invalid',
    'stuck',
    'duplicate',
    'reference',
  ]) {
    let published = false;
    await assert.rejects(
      readFileIndex(
        { stamp: 'test', repair: { files, months } },
        new Set(),
        async ({ operation, args }) => {
          if (operation === 'index') {
            if (!args.month) published = true;
            return true;
          }
          if (problem === 'stuck') return { files: {}, more: true };
          const path =
            'entries/' +
            args.month +
            '/' +
            (problem === 'path' ? 'wrong-file' : '10') +
            '.json';
          const date = args.month.replace('/', '-') + '-10';
          const row = {
            ...closed,
            startedAt: date + 'T08:00:00Z',
            endedAt: date + 'T08:15:00Z',
            ...(problem === 'reference' ? { categoryId: 'missing-id' } : {}),
          };
          return {
            files: {
              [path]: problem === 'invalid' ? '{' : JSON.stringify([row]),
            },
            more: false,
          };
        },
      ),
    );
    assert.equal(published, false);
  }
  const catalog = buildFileCatalog(s.workspace);
  const parts = monthCatalogs(catalog, Object.keys(catalog.months));
  const repaired = [];
  const result = await readFileIndex(
    {
      stamp: 'test',
      repair: {
        files,
        months: Object.fromEntries(
          Object.entries(parts).map(([k, body]) => [
            k,
            { stamp: k, body: k === '2015/12' ? parts['2001/01'] : body },
          ]),
        ),
      },
    },
    new Set(['2018/02']),
    async ({ operation, args }) => {
      if (operation === 'index') return !!args.month;
      repaired.push(args.month);
      return {
        files: Object.fromEntries(
          Object.entries(toFiles(s.workspace)).filter(([path]) =>
            path.startsWith('entries/' + args.month + '/'),
          ),
        ),
        more: false,
      };
    },
  );
  assert.deepEqual(repaired, ['2018/02', '2015/12']);
  assert.equal(result, null);
});
