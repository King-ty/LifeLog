import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntry,
  clone,
  createWorkspace,
  fromFiles,
  toFiles,
  updateEntry,
} from '../../lib/core.ts';
import {
  buildFileCatalog,
  parseFileCatalog,
  entryPatch,
  selectFiles,
  selectionAgrees,
} from '../../lib/file-entries.ts';
import { createNativeStore } from '../../lib/platform/native-store.ts';
import { encodeDesktopState } from '../../lib/desktop-state.ts';
import { initialState } from '../../lib/local-state.ts';

const add = (w, startedAt, endedAt) =>
  addEntry(
    w,
    {
      startedAt,
      endedAt,
      timeZone: 'UTC',
      source: endedAt ? 'manual' : 'timer',
    },
    'synthetic-device',
  );
void test('the file index is per physical month and covers legacy paths and long spans without archiving tag text', () => {
  const w = createWorkspace();
  const cold = add(w, '2010-12-01T00:00:00Z', '2010-12-02T00:00:00Z');
  const bridge = add(w, '2014-12-01T00:00:00Z', '2020-03-02T01:00:00Z');
  const open = add(w, '2000-03-01T00:00:00Z', null);
  const files = toFiles(w);
  files['entries/2025/12/' + cold.id + '.json'] =
    files['entries/2010/12/' + cold.id + '.json'];
  delete files['entries/2010/12/' + cold.id + '.json'];
  const original = fromFiles(files);
  const index = buildFileCatalog(original);
  assert.deepEqual(parseFileCatalog(JSON.stringify(index)), index);
  assert.equal(parseFileCatalog('{'), null);
  assert.equal(parseFileCatalog(JSON.stringify({ ...index, count: 99 })), null);
  assert.equal(
    parseFileCatalog(JSON.stringify({ ...index, months: { '../bad': 3 } })),
    null,
  );
  assert.deepEqual(selectFiles(index, { running: true }), {
    folders: [],
    ids: [open.id],
  });
  const today = { start: Date.UTC(2000, 2, 1), end: Date.UTC(2000, 2, 2) };
  assert.deepEqual(selectFiles(index, { range: today, running: true }), {
    folders: ['2000/03'],
    ids: [],
  });
  assert.deepEqual(
    selectFiles(index, { range: today, running: true, probes: [open.id] }),
    { folders: ['2000/03'], ids: [open.id] },
  );
  const during = (iso) => {
    const start = Date.parse(iso);
    return selectFiles(index, {
      range: { start, end: start + 60000 },
    }).ids.sort();
  };
  assert.deepEqual(during('2010-12-01T10:00:00Z'), [open.id, cold.id].sort());
  assert.deepEqual(during('2020-03-02T00:59:59Z'), [open.id, bridge.id].sort());
  assert.deepEqual(during('2020-03-02T01:00:00Z'), [open.id]);
  const next = clone(original);
  updateEntry(next, cold.id, { description: 'synthetic note' });
  const first = entryPatch(index, original, next);
  assert.ok(first.files['entries/2025/12/' + cold.id + '.json']);
  assert.deepEqual(first.removed, []);
  updateEntry(next, cold.id, { startedAt: '2010-11-30T23:00:00Z' });
  const move = entryPatch(index, original, next);
  assert.deepEqual(move.removed, ['entries/2025/12/' + cold.id + '.json']);
  assert.ok(move.files['entries/2010/11/' + cold.id + '.json']);
  assert.deepEqual(move.catalog, buildFileCatalog(next));
  assert.ok(!JSON.stringify(move.catalog).includes('synthetic note'));
  const missing = { ...next, entries: next.entries.slice(1) };
  assert.throws(() => entryPatch(index, original, missing), {
    code: 'entryEdit.changed',
  });
  assert.equal(
    selectionAgrees(
      index,
      { ids: [open.id], folders: [] },
      { ...original, entries: [] },
    ),
    false,
  );
});

void test('native UI requests only active rows for stop and uses guarded, cancellable history and restart', async (t) => {
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: new EventTarget(),
  });
  t.after(() => {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const now = Date.parse('2025-03-14T09:00:37Z');
  t.mock.method(Date, 'now', () => now);
  const local = initialState();
  const cold = add(
    local.workspace,
    '2010-02-05T09:01:00Z',
    '2010-02-05T10:01:00Z',
  );
  const active = add(local.workspace, '2025-03-14T08:00:37Z', null);
  const disk = encodeDesktopState(local, null);
  let version = '1',
    body = JSON.stringify(buildFileCatalog(local.workspace));
  const selections = [];
  const invoke = async (command, args) => {
    if (command === 'workspace_catalog') return { stamp: version, body };
    if (command === 'workspace_select') {
      if (args.stamp !== version) return null;
      const { ids, folders } = args.selection;
      const files = Object.fromEntries(
        Object.entries(disk.files).filter(
          ([path]) =>
            !path.startsWith('entries/') ||
            folders.includes(path.slice(8, 15)) ||
            ids.includes(path.slice(16, -5)),
        ),
      );
      selections.push(
        Object.keys(files).filter((p) => p.startsWith('entries/')),
      );
      return { files, meta: clone(disk.meta), version, path: '' };
    }
    if (command === 'workspace_record') {
      const patch = args.patch;
      assert.equal(patch.expected, version);
      assert.equal(patch.stamp, version);
      assert.equal(
        Object.keys(patch.files).filter((p) => p.startsWith('entries/')).length,
        1,
      );
      Object.assign(disk.files, patch.files);
      Object.assign(disk.meta, patch.meta);
      for (const path of patch.removed) delete disk.files[path];
      body = patch.catalog;
      version = String(Number(version) + 1);
      return version;
    }
    assert.fail('unexpected full load: ' + command);
  };
  const client = createNativeStore(invoke, true);
  const view = await client.readView();
  assert.equal(view.workspace.entryWindow.total, 2);
  assert.deepEqual(
    view.workspace.entries.map((e) => e.id),
    [active.id],
  );
  assert.throws(() => toFiles(view.workspace), { code: 'storage.incomplete' });
  const earlier = {
    start: Date.parse('2010-02-05T08:00:00Z'),
    end: Date.parse('2010-02-05T10:00:00Z'),
  };
  assert.deepEqual(
    (await client.range(earlier, view)).map((e) => e.id),
    [cold.id],
  );
  assert.deepEqual(selections.at(-1), ['entries/2010/02/' + cold.id + '.json']);
  const persisted = await client.record(
    view,
    (s) => {
      updateEntry(s.workspace, active.id, {
        endedAt: new Date(now).toISOString(),
        endTimeZone: 'UTC',
      });
    },
    false,
  );
  assert.deepEqual(selections.at(-1), [
    'entries/2025/03/' + active.id + '.json',
  ]);
  assert.equal(
    persisted.workspace.entries[0].endedAt,
    new Date(now).toISOString(),
  );
  await assert.rejects(
    client.record(view, () => {}, false),
    { code: 'entryEdit.changed' },
  );
  await assert.rejects(client.range(earlier, view), {
    code: 'entryEdit.changed',
  });
  assert.equal((await client.entry(persisted, cold.id)).id, cold.id);
  const signal = new AbortController(),
    hits = [];
  for await (const rows of client.history(persisted, signal.signal))
    hits.push(...rows);
  assert.deepEqual(
    hits.map((e) => e.id),
    [cold.id],
  );
  signal.abort();
  for await (const _rows of client.history(persisted, signal.signal))
    assert.fail('aborted');
  const reopened = await createNativeStore(invoke, true).readView();
  assert.equal(
    reopened.workspace.entries[0].endedAt,
    new Date(now).toISOString(),
  );
  assert.equal(reopened.localRevision, 1);
});
