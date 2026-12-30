import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, uid } from '../../lib/core.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import {
  initialState,
  backup,
  parseBackup,
  readState,
  transact,
} from '../../lib/browser-store.ts';
import { applyRestore, previewRestore } from '../../lib/restore-workspace.ts';
import {
  editTemporaryTimer as edit,
  readTemporaryTimers,
  transferTemporaryTimers as transfer,
  waitingForRecent,
} from '../../lib/temporary-timers.ts';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
const platform = getPlatform();
const store = platform.temporaryTimers;
const read = () => store.update((value) => value);
const now = Date.parse('2022-09-30T23:59:30.325Z');
const start = () => edit({ kind: 'start' }, now, 'Asia/Tokyo');
const at = (offset) => new Date(now + offset).toISOString();
const running = (s) =>
  addEntry(
    s.workspace,
    {
      startedAt: at(-3000),
      endedAt: null,
      timeZone: 'UTC',
      source: 'timer',
      description: 'Synthetic task',
    },
    s.deviceId,
  );
async function fresh(t) {
  globalThis.indexedDB = new IDBFactory();
  const { webStore } = await import(
    '../../lib/platform/web-store.ts?temp=' + uid()
  );
  const previous = platform.workspace;
  platform.workspace = webStore;
  t.after(() => {
    platform.workspace = previous;
  });
  return (await readState()).workspace.manifest.workspaceId;
}

void test('first sync only offers a temporary timer until recent data is ready', () => {
  const s = initialState();
  assert.equal(waitingForRecent(s, true), false);
  s.remote = {
    provider: 'github',
    owner: 'example',
    repo: 'sample',
    branch: 'main',
  };
  assert.equal(waitingForRecent(s, true), true);
  assert.equal(waitingForRecent(s, false), false);
  s.baselineHead = 'known';
  assert.equal(waitingForRecent(s, true), false);
  s.historyProgress = { ready: false };
  assert.equal(waitingForRecent(s, true), true);
  s.historyProgress.ready = true;
  assert.equal(waitingForRecent(s, true), false);
});

void test('canceling preview changes no workspace data until adoption, both running timers survive', async (t) => {
  const id = await fresh(t);
  const original = await transact(running);
  const before = await previewRestore(
    parseBackup(backup(initialState())),
    true,
  );
  const timer = (await start()).timers[0];
  assert.deepEqual((await read()).timers, [timer]);
  assert.equal((await readState()).revision, before.original.revision);
  assert.equal(
    JSON.stringify(backup(await readState())).includes(timer.id),
    false,
  );
  const calls = [];
  const record = platform.workspace.record.bind(platform.workspace);
  t.mock.method(platform.workspace, 'record', (...args) => {
    calls.push(args[3]);
    return record(...args);
  });
  t.mock.method(platform.workspace, 'read', () =>
    assert.fail('full workspace read'),
  );
  assert.deepEqual(await transfer(id), { parallel: true });
  assert.deepEqual(calls, [{ running: true, probes: [timer.id] }]);
  assert.equal(await transfer(id), null);
  t.mock.restoreAll();
  const rows = (await readState()).workspace.entries;
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.find((e) => e.id !== timer.id),
    original.workspace.entries[0],
  );
  assert.equal(rows.find((e) => e.id === timer.id).endedAt, null);
  assert.equal((await read()).timers.length, 0);
});

void test('successful restore takes the timers offline, preserving each stop and zone', async (t) => {
  const old = await fresh(t);
  const data = initialState();
  const original = running(data);
  const preview = await previewRestore(parseBackup(backup(data)), true);
  const timer = (await start()).timers[0];
  await edit({ kind: 'stop', id: timer.id }, now + 61234, 'America/Chicago');
  const second = (await edit({ kind: 'start' }, now + 70000, 'UTC')).timers[1];
  const next = await applyRestore(preview);
  const id = next.workspace.manifest.workspaceId;
  assert.notEqual(id, old);
  assert.deepEqual(await transfer(id), { parallel: true });
  const result = await readState();
  assert.equal(result.remote, null);
  assert.equal(result.workspace.entries.length, 3);
  const entry = result.workspace.entries.find((e) => e.id === timer.id);
  assert.equal(entry.startedAt, at(0));
  assert.equal(entry.endedAt, at(61234));
  assert.equal(entry.startTimeZone, 'Asia/Tokyo');
  assert.equal(entry.endTimeZone, 'America/Chicago');
  assert.equal(entry.source, 'timer');
  assert.deepEqual(
    result.workspace.entries.find((e) => e.id === original.id),
    original,
  );
  assert.equal(
    result.workspace.entries.find((e) => e.id === second.id).endedAt,
    null,
  );
});

void test('short confirmation survives startup and keeps the click instant, including zero and reversed time', async (t) => {
  const workspaceId = await fresh(t);
  const { id } = (await start()).timers[0];
  const stop = (ms) => edit({ kind: 'stop', id }, now + ms, 'UTC');
  const choose = (kind) => edit({ kind, id }, now + 200000, 'America/Chicago');
  await stop(-1);
  assert.equal((await read()).confirm.at, now - 1);
  await assert.rejects(choose('keep'), { code: 'timer.reversed' });
  await choose('resume');
  await stop(0);
  await assert.rejects(choose('keep'), { code: 'timer.reversed' });
  await choose('resume');
  await stop(4000);
  assert.equal(await transfer(workspaceId), null);
  assert.equal((await read()).confirm.at, now + 4000);
  await choose('keep');
  assert.deepEqual(await transfer(workspaceId), { parallel: false });
  const [entry] = (await readState()).workspace.entries;
  assert.equal(entry.endedAt, at(4000));
  assert.equal(entry.endTimeZone, 'UTC');
  const next = (await start()).timers[0];
  await edit({ kind: 'stop', id: next.id }, now + 35000);
  await edit({ kind: 'discard', id: next.id });
  assert.equal(await transfer(workspaceId), null);
});

void test('a rollback on relaunch lets the user correct both endpoints before adopting', async (t) => {
  const workspaceId = await fresh(t);
  const { id } = (await start()).timers[0];
  t.mock.method(Date, 'now', () => now - 100000);
  assert.equal((await readTemporaryTimers(false)).confirm, undefined);
  const saved = await readTemporaryTimers(true);
  assert.equal(saved.confirm.at, now - 100000);
  assert.equal(await transfer(workspaceId), null);
  assert.equal((await readState()).workspace.entries.length, 0);
  const correct = (a, b) =>
    edit({ kind: 'correct', id, startedAt: at(a), endedAt: at(b) });
  await assert.rejects(correct(-10000, -20000), { code: 'timer.reversed' });
  await assert.rejects(correct(-300000, 90000), { code: 'timer.reversed' });
  assert.equal((await read()).timers[0].startedAt, at(0));
  await correct(-300000, -150000);
  assert.deepEqual(await transfer(workspaceId), { parallel: false });
  const [entry] = (await readState()).workspace.entries;
  assert.equal(entry.id, id);
  assert.equal(entry.startedAt, at(-300000));
  assert.equal(entry.endedAt, at(-150000));
});

void test('a crash after commit cannot duplicate a moved, edited, or deleted timer', async (t) => {
  const workspaceId = await fresh(t);
  const { id } = (await start()).timers[0];
  const remove = Object.getOwnPropertyDescriptor(
    IDBObjectStore.prototype,
    'delete',
  ).value;
  const blocked = t.mock.method(
    IDBObjectStore.prototype,
    'delete',
    function (key) {
      if (key === 'batch') throw new Error('interrupted');
      return remove.call(this, key);
    },
  );
  await assert.rejects(transfer(workspaceId), /interrupted/);
  blocked.mock.restore();
  assert.equal((await read()).workspaceId, workspaceId);
  await assert.rejects(transfer(uid()), { code: 'timer.stale' });
  const changed = await transact((s) => {
    const [row] = s.workspace.entries;
    assert.equal(row.id, id);
    row.deletedAt = at(500);
    row.description = 'Synthetic revision';
    row.startedAt = at(-900000000);
  });
  await transfer(workspaceId);
  assert.equal((await read()).timers.length, 0);
  const result = await readState();
  assert.deepEqual(result.workspace.entries, changed.workspace.entries);
  assert.equal(result.revision, changed.revision);
});

void test('racing starts and stale stops are serialized, failed writes can be retried', async (t) => {
  const id = await fresh(t);
  const starts = await Promise.allSettled([start(), start()]);
  assert.equal(starts.filter((r) => r.status === 'fulfilled').length, 1);
  await assert.rejects(edit({ kind: 'stop', id: uid() }), {
    code: 'timer.stale',
  });
  const fail = t.mock.method(platform.workspace, 'record', async () => {
    throw new Error('failed');
  });
  await assert.rejects(transfer(id), /failed/);
  assert.equal((await read()).timers.length, 1);
  fail.mock.restore();
  const results = await Promise.all([transfer(id), transfer(id)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal((await readState()).workspace.entries.length, 1);
  assert.equal((await read()).timers.length, 0);
});
