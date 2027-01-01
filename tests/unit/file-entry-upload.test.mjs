import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture } from '../fixtures/harmony-files.mjs';
import { server, config } from '../fixtures/github-server.mjs';
import {
  initialState,
  readRecordingView,
  readState,
  mutateWorkspace,
  workspaceDirty,
  remoteKey,
} from '../../lib/browser-store.ts';
import {
  syncGithub,
  recoverSyncOwnership,
} from '../fixtures/approved-sync.mjs';
import {
  encodeDesktopState,
  decodeDesktopState,
} from '../../lib/desktop-state.ts';
import { addEntry, clone, updateEntry, uid, toFiles } from '../../lib/core.ts';
import { applyQuickAction } from '../../lib/quick-actions.ts';
import { expandRecovery, compactRecovery } from '../../lib/merge-base.ts';
import {
  fileBaseVersion,
  nextFileVersion,
} from '../../lib/file-base-version.ts';
import { entryPath } from '../../lib/entry-path.ts';

const send = () => syncGithub('synthetic', { automatic: true });
const add = (w, start, text) =>
  addEntry(
    w,
    {
      startedAt: new Date(start).toISOString(),
      endedAt: new Date(start + 60000).toISOString(),
      timeZone: 'UTC',
      description: text,
    },
    'synthetic-device',
  );
function native(
  run,
  { unlinked = false, crowded = false, autoSync = true } = {},
) {
  return fixture(async ({ store, reads, failures, reopen, dir }) => {
    const state = initialState(),
      w = state.workspace;
    const cold = add(w, Date.UTC(2005, 6, 2), 'cold');
    const recent = add(w, Date.now() - 300000, 'before');
    if (crowded) {
      add(w, Date.parse(recent.startedAt), 'source sibling');
      add(w, Date.parse(cold.startedAt), 'destination sibling');
      add(w, Date.UTC(2011, 5, 2), 'untouched');
    }
    w.manifest.requiredFeatures.sort();
    const api = server(clone(w));
    state.remote = config;
    state.autoSync = autoSync;
    if (!unlinked)
      Object.assign(state, {
        approvedTarget: { key: remoteKey(config), visibility: 'unknown' },
        baseline: clone(w),
        baselineHead: api.head(),
        linkedWorkspaceId: w.manifest.workspaceId,
        linkedRemoteKey: remoteKey(config),
        lastSyncedAt: new Date(Date.now() - 100000).toISOString(),
      });
    store.commit({
      expected: 'empty',
      ...encodeDesktopState(state, null),
      forceBackup: false,
    });
    let disk = store;
    const ops = [];
    const invoke = async (command, args) => {
      ops.push(command === 'workspace_entry_sync' ? args.step.action : command);
      switch (command) {
        case 'sync_acquire':
          return 'lease';
        case 'sync_release':
          return;
        case 'workspace_read':
          return disk.read();
        case 'workspace_commit':
          return disk.commit(args);
        case 'workspace_catalog':
          return disk.catalog(args.rebuild);
        case 'workspace_index_page':
          return disk.indexPage(args.stamp, args.month, args.offset);
        case 'workspace_index':
          return disk.index(args.stamp, args.month, args.body);
        case 'workspace_select':
          return disk.select(args.stamp, args.selection);
        case 'workspace_record':
          return disk.record(args.patch);
        case 'workspace_entry_sync':
          return disk.entrySync(args.step);
        case 'workspace_transfer':
          return disk.transfer(args.step);
        default:
          assert.fail('Unexpected ' + command);
      }
    };
    globalThis.window = new EventTarget();
    window.__TAURI_INTERNALS__ = { invoke };
    await readRecordingView();
    const header = join(dir, 'timeflow/workspace.json');
    const raw = () => JSON.parse(readFileSync(header, 'utf8'));
    const save = (obj) => writeFileSync(header, JSON.stringify(obj));
    // Seed an explicit backup to exercise storage with existing checkpoints.
    store.createBackup();
    const coldPage = raw().months['2005/07'];
    const coldObject = JSON.parse(
      readFileSync(join(dir, 'timeflow/entry-objects', coldPage), 'utf8'),
    )[entryPath(cold)];
    assert.ok(coldObject);
    assert.ok(coldPage);
    reads.length = 0;
    ops.length = 0;
    await run({
      ops,
      failures,
      reads,
      coldPage,
      coldObject,
      cold,
      recent,
      api,
      workspace: w,
      raw,
      save,
      header,
      invoke,
      restart: () => {
        disk = reopen();
        return decodeDesktopState(disk.read(), initialState);
      },
    });
  });
}
async function edit(id, description, recording) {
  return mutateWorkspace((w) => updateEntry(w, id, { description }), {
    recording: recording || (await readRecordingView()),
    scope: { ids: [id] },
  });
}
async function start() {
  const id = uid();
  const saved = await mutateWorkspace(
    (w, s) =>
      applyQuickAction(w, s, {
        workspaceId: w.manifest.workspaceId,
        kind: 'start',
        id,
        input: {
          source: 'timer',
          startedAt: new Date(Date.now() - 95000).toISOString(),
          endedAt: null,
          timeZone: 'UTC',
        },
      }),
    {
      recording: await readRecordingView(),
      scope: { running: true, probes: [id] },
    },
  );
  return { id, saved };
}
function noFull(ops) {
  assert.equal(ops.includes('workspace_read'), false);
  assert.equal(ops.includes('workspace_commit'), false);
  assert.equal(ops.includes('workspace_index'), false);
  assert.ok(ops.includes('claim') && ops.includes('confirm'));
}
function sameFiles(state, api) {
  assert.equal(state.baselineHead, api.head());
  assert.equal(workspaceDirty(state), false);
  assert.deepEqual(toFiles(state.workspace), api.files());
  assert.deepEqual(toFiles(state.baseline), api.files());
  assert.equal(state.flight, null);
}

for (const [count, days] of [
  [101, 1],
  [221, 221],
  [1000, 20],
]) {
  void test(
    'file upload groups ' +
      count +
      ' pending IDs across ' +
      days +
      ' days under one receipt',
    () =>
      native(async ({ ops, reads, coldObject, coldPage, api, restart }) => {
        await mutateWorkspace(
          (w) => {
            for (let i = 0; i < count; i++)
              add(w, Date.UTC(2022, 5, 14 + (i % days)), 'offline ' + i);
          },
          { recording: await readRecordingView(), scope: { running: true } },
        );
        ops.length = reads.length = 0;
        await send();
        noFull(ops);
        assert.ok(ops.includes('page'));
        assert.equal(
          reads.includes(coldObject) || reads.includes(coldPage),
          false,
        );
        assert.equal(api.commits, 1);
        if (days > 100) {
          assert.equal(api.stages, 3);
          assert.equal(api.publications, 1);
          assert.ok(ops.includes('checkpoint'));
        }
        assert.equal(api.current().entries.length, count + 2);
        sameFiles(restart(), api);
      }),
  );
}
void test('file upload persists confirmed stages when a later page fails', () =>
  native(async ({ api, restart }) => {
    await mutateWorkspace(
      (w) => {
        for (let i = 0; i < 220; i++)
          add(w, Date.UTC(2022, 5, 14 + i), 'offline ' + i);
      },
      { recording: await readRecordingView(), scope: { running: true } },
    );
    api.beforeStage = () => {
      if (api.stages === 1) throw new TypeError('offline');
    };
    await assert.rejects(send());
    assert.equal(api.publications, 0);
    assert.equal(restart().flight.upload.next, 100);
    api.beforeStage = null;
    await syncGithub('synthetic');
    assert.equal(api.stages, 3);
    assert.equal(api.publications, 1);
    sameFiles(restart(), api);
  }));

void test('a file upload proves recent months, commits only one change, retags the catalog, and remains CLI-readable', () =>
  native(async ({ ops, reads, coldPage, coldObject, api, restart, raw }) => {
    const { id, saved } = await start();
    assert.equal(reads.includes(coldObject), false);
    reads.length = 0;
    await send();
    assert.equal(reads.includes(coldPage), false);
    assert.equal(api.requests, 3);
    assert.equal(api.commits, 1);
    await edit(id, 'after receipt', saved);
    await send();
    const latest = await readRecordingView();
    await mutateWorkspace(
      (w, s) =>
        applyQuickAction(w, s, {
          kind: 'stop',
          entryId: id,
          workspaceId: w.manifest.workspaceId,
          id: uid(),
          at: new Date().toISOString(),
          timeZone: 'UTC',
        }),
      { recording: latest, scope: { ids: [id], running: true } },
    );
    await send();
    assert.equal(api.commits, 3);
    noFull(ops);
    assert.equal(reads.includes(coldObject), false);
    assert.equal(raw().months['2005/07'], coldPage);
    assert.ok(!Object.keys(raw().files).some((p) => p.startsWith('entries/')));
    const persisted = restart();
    sameFiles(persisted, api);
    const meta = raw().meta;
    expandRecovery(persisted.workspace, meta);
    assert.deepEqual(toFiles(meta.baseline), api.files());
    compactRecovery(persisted.workspace, meta);
    expandRecovery(persisted.workspace, meta);
    assert.deepEqual(toFiles(meta.baseline), api.files());
  }));
void test('moving one ID between occupied days reads both under the same guard and only queues that ID', () =>
  native(
    async ({ recent, cold, ops, api, raw, restart }) => {
      const initial = api.files();
      let calls = 0;
      const recording = await readRecordingView();
      await mutateWorkspace(
        (w) => {
          calls++;
          updateEntry(w, recent.id, {
            startedAt: cold.startedAt,
            endedAt: cold.endedAt,
          });
        },
        { recording, scope: { ids: [recent.id] } },
      );
      assert.equal(calls, 1);
      const state = raw().meta;
      assert.deepEqual(Object.keys(state.pendingEntries), [recent.id]);
      assert.deepEqual(Object.keys(state.baseline.originals), [
        'entries/' + recent.id,
      ]);
      assert.deepEqual(
        state.baseline.originals['entries/' + recent.id],
        recent,
      );
      await send();
      noFull(ops);
      const current = api.files();
      const left = entryPath(recent),
        right = entryPath(cold);
      assert.deepEqual(
        Object.keys(initial)
          .filter((p) => current[p] !== initial[p])
          .sort(),
        [right, left],
      );
      assert.deepEqual(
        JSON.parse(current[left]),
        JSON.parse(initial[left]).filter((e) => e.id !== recent.id),
      );
      assert.deepEqual(
        JSON.parse(current[right]).filter((e) => e.id !== recent.id),
        JSON.parse(initial[right]),
      );
      assert.equal(JSON.parse(current[right]).length, 3);
      sameFiles(restart(), api);
    },
    { crowded: true },
  ));

void test('moving the last record out of a historical month retires its file without loading the entire workspace', () =>
  native(async ({ recent, cold, ops, api, restart }) => {
    const recording = await readRecordingView();
    await mutateWorkspace(
      (w) =>
        updateEntry(w, cold.id, {
          startedAt: recent.startedAt,
          endedAt: recent.endedAt,
        }),
      { recording, scope: { ids: [cold.id] } },
    );
    await send();
    noFull(ops);
    assert.equal(api.files()[entryPath(cold)], undefined);
    assert.equal(JSON.parse(api.files()[entryPath(recent)]).length, 2);
    sameFiles(restart(), api);
  }));

void test('a second native edit during upload is rebased on the accepted value and still needs a separate push', () =>
  native(async ({ recent, api, restart }) => {
    const first = await edit(recent.id, 'first');
    api.beforeCommit = async () => {
      api.beforeCommit = null;
      await edit(recent.id, 'second', first);
    };
    await send();
    const saved = restart();
    assert.equal(workspaceDirty(saved), true);
    assert.equal(
      saved.baseline.entries.find((e) => e.id === recent.id).description,
      'first',
    );
    assert.equal(
      saved.workspace.entries.find((e) => e.id === recent.id).description,
      'second',
    );
    await send();
    assert.equal(api.commits, 2);
    sameFiles(restart(), api);
  }));
void test('a lost native acknowledgement retains exact sent content and confirms it without another commit', () =>
  native(async ({ api, restart, recent }) => {
    await edit(recent.id, 'new');
    api.afterCommit = () => {
      api.afterCommit = null;
      throw Error('lost receipt');
    };
    await assert.rejects(send());
    const pending = restart();
    assert.equal(api.commits, 1);
    assert.deepEqual(toFiles(pending.flight.sent), api.files());
    assert.equal(pending.baselineHead, 'h0');
    await syncGithub('synthetic');
    sameFiles(restart(), api);
    assert.equal(api.commits, 1);
  }));
void test('a failed file-header rename after a remote commit preserves the recoverable flight', () =>
  native(async ({ failures, recent, api, restart }) => {
    await edit(recent.id, 'committed');
    api.afterCommit = () => {
      failures.phase = 'rename';
      api.afterCommit = null;
    };
    await assert.rejects(send());
    failures.phase = '';
    assert.ok(restart().flight);
    await recoverSyncOwnership();
    await syncGithub('synthetic');
    sameFiles(restart(), api);
    assert.equal(api.commits, 1);
  }));
void test('a damaged original or mismatched month summary cannot authorize an incremental push', () =>
  native(async ({ recent, api, raw, save }) => {
    await edit(recent.id, 'pending');
    const correct = raw();
    for (const tamper of ['original', 'checksum']) {
      const item = structuredClone(correct);
      if (tamper === 'original')
        item.meta.baseline.originals['entries/' + recent.id].description =
          'modified';
      else item.meta.baseline.checksum += '0';
      save(item);
      await assert.rejects(send());
      assert.equal(api.commits, 0);
    }
    save(correct);
    await send();
    sameFiles(await readState(), api);
  }));
void test('a historic edit proves only its month, and a different head keeps both candidates', () =>
  native(async ({ cold, recent, api, ops, restart }) => {
    await edit(cold.id, 'past');
    await send();
    noFull(ops);
    sameFiles(restart(), api);
    await edit(recent.id, 'here');
    const remote = api.current();
    updateEntry(remote, recent.id, { description: 'there' });
    api.advance(remote);
    const result = await send();
    assert.equal(result.conflicts.length, 1);
    assert(!result.autoBlocked);
    const current = restart();
    assert.equal(current.conflicts.length, 1);
    assert.equal(current.conflicts[0].entityId, recent.id);
    assert.equal(api.commits, 1);
  }));
void test('a first native join builds a reusable version and recovers if authorization changes before the receipt', () =>
  native(
    async ({ recent, api, ops, restart, raw }) => {
      await syncGithub('synthetic');
      assert.equal(raw().meta.baseline.order, undefined);
      await readRecordingView();
      ops.length = 0;
      await edit(recent.id, 'new');
      await send();
      noFull(ops);
      await edit(recent.id, 'another');
      let live = true;
      api.afterCommit = () => {
        live = false;
        api.afterCommit = null;
      };
      await assert.rejects(
        syncGithub('synthetic', {
          automatic: true,
          credentialValid: () => live,
        }),
      );
      assert.ok(restart().flight);
      await syncGithub('synthetic');
      sameFiles(restart(), api);
      assert.equal(api.commits, 2);
    },
    { unlinked: true },
  ));
void test('file version totals agree with a full UTF-8 encoding, independent of key or collection order', () => {
  const w = initialState().workspace;
  const old = add(w, Date.UTC(2025, 4, 2), '前🌒');
  add(w, Date.UTC(2025, 3, 3), 'other');
  const before = fileBaseVersion(w);
  const prior = clone(old);
  updateEntry(w, old.id, { description: '编辑 ✨' });
  const current = w.entries.find((e) => e.id === old.id);
  const folder = entryPath(old).slice(8, 15);
  const full = toFiles(w);
  assert.deepEqual(
    nextFileVersion(
      before,
      w,
      [{ entry: current, original: prior }],
      [folder],
      w.entries.length,
    ),
    {
      files: Object.keys(full).length,
      bytes: Object.values(full).reduce((n, v) => n + Buffer.byteLength(v), 0),
      checksum: fileBaseVersion(w),
    },
  );
  assert.equal(
    nextFileVersion(
      before,
      w,
      [{ entry: current, original: prior }],
      [],
      w.entries.length,
    ),
    null,
  );
  const expected = fileBaseVersion(w);
  w.entries.reverse();
  w.categories.reverse();
  assert.equal(fileBaseVersion(w), expected);
});

void test('an accepted native receipt between selection and save never replays the edit callback', () =>
  native(async ({ recent, invoke, api, restart, ops }) => {
    const before = await edit(recent.id, 'first');
    let once = false,
      edits = 0;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (!once && command === 'workspace_record') {
        once = true;
        await send();
      }
      return invoke(command, args);
    };
    await mutateWorkspace(
      (w) => {
        edits++;
        updateEntry(w, recent.id, { description: 'next' });
      },
      { recording: before, scope: { ids: [recent.id] } },
    );
    assert.equal(edits, 1);
    assert.equal(api.commits, 1);
    assert.equal(
      api.current().entries.find((row) => row.id === recent.id).description,
      'first',
    );
    assert.equal(
      restart().workspace.entries.find((row) => row.id === recent.id)
        .description,
      'next',
    );
    await send();
    noFull(ops);
    assert.equal(api.commits, 2);
    sameFiles(restart(), api);
  }));

void test('a native expected-head rejection falls back to a full merge and keeps simultaneous remote additions', () =>
  native(async ({ api, recent, restart }) => {
    await edit(recent.id, 'local change');
    api.beforeCommit = () => {
      api.beforeCommit = null;
      const remote = api.current();
      add(remote, Date.UTC(2007, 0, 12), 'another device');
      api.advance(remote);
    };
    await send();
    const accepted = restart();
    assert.equal(accepted.workspace.entries.length, 3);
    assert.equal(
      accepted.workspace.entries.find((row) => row.id === recent.id)
        .description,
      'local change',
    );
    assert.equal(api.commits, 1);
    sameFiles(accepted, api);
  }));

void test('manual file sync works when background sync is off and never opens untouched months', () =>
  native(
    async ({ ops, reads, coldPage, coldObject, api, restart }) => {
      await start();
      reads.length = 0;
      ops.length = 0;
      await send();
      assert.equal(api.commits, 0);
      await syncGithub('synthetic');
      await syncGithub('synthetic');
      assert.equal(api.commits, 1);
      noFull(ops);
      assert.equal(reads.includes(coldPage), false);
      assert.equal(reads.includes(coldObject), false);
      sameFiles(restart(), api);
    },
    { autoSync: false },
  ));

void test('a multi-month pull checks a page at a time and installs all changed days together', () =>
  native(async ({ ops, api, reads, coldObject, restart }) => {
    const peer = api.current();
    for (let i = 0; i < 206; i++)
      add(peer, Date.UTC(2022, 0, i + 1), 'peer ' + i);
    api.advance(peer);
    await send();
    assert.equal(
      ops.includes('workspace_read') || ops.includes('workspace_commit'),
      false,
    );
    assert.equal(ops.filter((op) => op === 'workspace_record').length, 1);
    assert.ok(ops.filter((op) => op === 'pull').length > 1);
    assert.equal(reads.includes(coldObject), false);
    sameFiles(restart(), api);
  }));

void test('a remote-only day is installed with its baseline and indexes, without reading cold bodies', () =>
  native(
    async ({ ops, reads, coldObject, recent, api, restart }) => {
      const peer = api.current();
      updateEntry(peer, recent.id, { description: 'remote' });
      api.advance(peer);
      await syncGithub('synthetic');
      assert.equal(ops.includes('workspace_read'), false);
      assert.equal(ops.includes('workspace_commit'), false);
      assert.ok(ops.includes('pull') && ops.includes('workspace_record'));
      assert.equal(reads.includes(coldObject), false);
      sameFiles(restart(), api);
    },
    { crowded: true, autoSync: false },
  ));

void test('a file pull can move a record across occupied months and retain a tombstone', () =>
  native(
    async ({ ops, recent, cold, api, restart }) => {
      const peer = api.current();
      updateEntry(peer, recent.id, {
        startedAt: cold.startedAt,
        endedAt: cold.endedAt,
      });
      updateEntry(peer, cold.id, { deletedAt: new Date().toISOString() });
      api.advance(peer);
      await send();
      assert.equal(ops.includes('workspace_read'), false);
      assert.ok(ops.includes('pull') && ops.includes('workspace_record'));
      const view = await readRecordingView();
      await edit(recent.id, 'after pull', view);
      await send();
      noFull(ops);
      sameFiles(restart(), api);
    },
    { crowded: true },
  ));
