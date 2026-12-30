import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { installWebLocks, server, config } from '../fixtures/github-server.mjs';
import { syncGithub } from '../fixtures/approved-sync.mjs';
import {
  addEntry,
  createWorkspace,
  clone,
  updateEntry,
  toFiles,
} from '../../lib/core.ts';
import { addNote, updateNote } from '../../lib/notes.ts';
import {
  applyConflict,
  readState,
  transact,
  mutateWorkspace,
  initialState,
  workspaceDirty,
} from '../../lib/browser-store.ts';
import { isolatedCapture } from '../../lib/conflict-scope.ts';
import { fileChanges } from '../../lib/github-upload.ts';
installWebLocks();
const sync = (automatic = true) => syncGithub('test-token', { automatic });
async function restoreDevice(data) {
  await transact((s) => {
    for (const key of Object.keys(s)) delete s[key];
    Object.assign(s, initialState(), clone(data));
  });
}
function start(w, categoryId = null) {
  return addEntry(
    w,
    {
      startedAt: '2026-01-01T10:00:00Z',
      endedAt: null,
      description: 'independent timer',
      timeZone: 'UTC',
      categoryId,
    },
    'synthetic',
  );
}
async function collision(timer = false) {
  const w = createWorkspace();
  const note = addNote(w, '2026-01-01', 'original', 'synthetic');
  const api = server(w);
  const initial = {
    workspace: w,
    remote: config,
    baseline: clone(w),
    baselineHead: api.head(),
  };
  await restoreDevice(initial);
  await mutateWorkspace((work) =>
    updateNote(work, note.id, { text: 'desktop' }),
  );
  await sync();
  const desktop = await readState();
  await restoreDevice(initial);
  await mutateWorkspace((work) => updateNote(work, note.id, { text: 'phone' }));
  if (timer) await mutateWorkspace((work) => start(work));
  await sync();
  const phone = await readState();
  assert.equal(phone.conflicts.length, 1);
  assert(!phone.autoBlocked);
  assert.deepEqual(
    [
      phone.conflicts[0].base.text,
      phone.conflicts[0].local.text,
      phone.conflicts[0].remote.text,
    ],
    ['original', 'phone', 'desktop'],
  );
  return { api, desktop, phone };
}

void test('unresolved offline note survives timer handoff, restart and final resolution on both devices', async () => {
  const { api, desktop, phone } = await collision();
  await mutateWorkspace((work) => start(work));
  await sync();
  assert.equal(api.current().entries[0].endedAt, null);
  assert.equal(api.current().notes[0].text, 'desktop');
  const started = await readState();
  assert.deepEqual(started.conflicts, phone.conflicts);
  assert.equal(started.workspace.notes[0].text, 'phone');
  await restoreDevice(desktop);
  await sync();
  const timer = (await readState()).workspace.entries[0];
  assert.equal(timer.endedAt, null);
  await mutateWorkspace((work) =>
    updateEntry(work, timer.id, {
      endedAt: '2026-01-01T10:05:00.000Z',
      endTimeZone: 'UTC',
    }),
  );
  await sync();
  const stopped = await readState();
  await restoreDevice(JSON.parse(JSON.stringify(started)));
  await sync();
  const resumed = await readState();
  assert.deepEqual(resumed.conflicts, phone.conflicts);
  assert.equal(
    resumed.workspace.entries[0].endedAt,
    '2026-01-01T10:05:00.000Z',
  );
  assert.equal(resumed.workspace.notes[0].text, 'phone');
  const commits = api.commits;
  await sync();
  assert.equal(api.commits, commits);
  await transact((s) => applyConflict(s, s.conflicts[0].id, 'local'));
  await sync();
  assert.equal((await readState()).conflicts.length, 0);
  assert.equal(api.current().notes[0].text, 'phone');
  await restoreDevice(stopped);
  await sync();
  const finished = await readState();
  assert.equal(finished.conflicts.length, 0);
  assert.equal(workspaceDirty(finished), false);
  assert.deepEqual(toFiles(finished.workspace), toFiles(api.current()));
});

void test('an accepted unrelated commit with a lost response preserves all conflict candidates', async () => {
  const { api, phone } = await collision();
  await mutateWorkspace((work) => start(work));
  api.afterCommit = () => {
    api.afterCommit = null;
    throw new TypeError('lost response');
  };
  await assert.rejects(sync(false));
  const lost = await readState(),
    count = api.commits;
  assert(lost.flight);
  await restoreDevice(JSON.parse(JSON.stringify(lost)));
  await sync(false);
  assert.equal(api.commits, count);
  assert.equal(api.current().notes[0].text, 'desktop');
  const recovered = await readState();
  assert(!recovered.flight);
  assert.equal(recovered.workspace.notes[0].text, 'phone');
  assert.deepEqual(recovered.conflicts, phone.conflicts);
});

void test('a third edit of a held version, unknown references or global preferences stop publication', async () => {
  const { api, phone } = await collision();
  await mutateWorkspace((work) => start(work));
  const newer = api.current();
  updateNote(newer, newer.notes[0].id, { text: 'third version' });
  api.advance(newer);
  const count = api.commits;
  await assert.rejects(sync(), { code: 'sync.conflictScope' });
  assert.equal(api.commits, count);
  assert.equal(api.current().notes[0].text, 'third version');
  const saved = await readState();
  assert.deepEqual(saved.conflicts, phone.conflicts);
  assert(saved.autoBlocked);
  const base = saved.baseline;
  for (const c of [
    { ...phone.conflicts[0], collection: 'preferences' },
    { ...phone.conflicts[0], entityId: 'unknown-id' },
  ])
    assert.throws(() => isolatedCapture([c], base, saved.workspace, base), {
      code: 'sync.conflictScope',
    });
});

void test('only dependent additions and changes are held, even if a link was removed locally', () => {
  const base = createWorkspace(),
    category = base.categories[0];
  const linked = start(base, category.id);
  const local = clone(base);
  local.categories[0].name = 'phone';
  local.entries[0].categoryId = null;
  start(local, category.id);
  const safe = start(local, base.categories[1].id);
  const conflict = {
    collection: 'categories',
    entityId: category.id,
    base: { ...category, name: 'base' },
    local: local.categories[0],
    remote: category,
  };
  const captured = isolatedCapture([conflict], base, local, clone(base));
  assert.equal(captured.entries.length, 2);
  assert.deepEqual(captured.entries[0], linked);
  assert.equal(local.entries.length, 3);
  assert.equal(local.entries[0].categoryId, null);
  const changes = fileChanges(base, captured);
  assert.equal(changes.length, 1);
  assert.deepEqual(
    JSON.parse(changes[0].content).map((e) => e.id),
    [linked.id, safe.id].sort(),
  );
});

void test('the automatic batch discovering a note conflict also sends its independent timer', async () => {
  const { api, phone } = await collision(true);
  assert.equal(api.current().entries.length, 1);
  assert.equal(api.current().entries[0].endedAt, null);
  assert.equal(api.current().notes[0].text, 'desktop');
  assert.equal(phone.conflicts.length, 1);
  assert.equal(phone.workspace.notes[0].text, 'phone');
});
