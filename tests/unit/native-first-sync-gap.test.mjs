import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { installWebLocks, server, config } from '../fixtures/github-server.mjs';
import { fixture } from '../fixtures/harmony-files.mjs';
import { syncGithub } from '../fixtures/approved-sync.mjs';
import {
  initialState,
  readState,
  workspaceDirty,
} from '../../lib/browser-store.ts';
import { encodeDesktopState } from '../../lib/desktop-state.ts';
import {
  addEntry,
  clone,
  createWorkspace,
  uid,
  workspaceFingerprint,
} from '../../lib/core.ts';
import { BATCH_BYTES } from '../../lib/sync-batches.ts';

installWebLocks();

// Spread synthetic rows across the last ~400 days: almost all of them fall
// outside the recent two-month window, so a first sync must fetch history in
// batches instead of treating the workspace as a single recent slice.
function syntheticRows(count, device = uid()) {
  const w = createWorkspace();
  const proto = addEntry(
    w,
    {
      startedAt: new Date(Date.now() - 86400_000).toISOString(),
      endedAt: new Date(Date.now() - 86400_000 + 600_000).toISOString(),
      description: 'seed',
      timeZone: 'UTC',
    },
    device,
  );
  const now = Date.now();
  w.entries = Array.from({ length: count }, (_, i) => {
    const at = now - Math.floor((i * 400 * 86400_000) / count) - 120_000;
    const running = i === 0;
    return {
      ...proto,
      id: `${device}-${i}`,
      createdOnDeviceId: device,
      description: `synthetic-${device.slice(0, 6)}-${i}`,
      startedAt: new Date(at).toISOString(),
      endedAt: running ? null : new Date(at + 600_000).toISOString(),
      deletedAt: i === 7 ? new Date(now - 1000).toISOString() : null,
    };
  });
  w.manifest.requiredFeatures.sort();
  return w;
}

function commitStore(store, state) {
  store.commit({
    expected: 'empty',
    ...encodeDesktopState(state, null),
    forceBackup: false,
  });
}

function attach(reopenOrStore, log) {
  const disk = reopenOrStore;
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const window = new EventTarget();
  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args = {}) => {
      log.ops.push(
        command === 'workspace_transfer' ? `transfer:${args.step.op}` : command,
      );
      if (command === 'workspace_transfer') {
        const size = args.step?.body ? Buffer.byteLength(args.step.body) : 0;
        log.maxStaged = Math.max(log.maxStaged, size);
      }
      if (command === 'workspace_commit')
        log.maxCommitFiles = Math.max(
          log.maxCommitFiles,
          Buffer.byteLength(JSON.stringify(args.files ?? {})),
        );
      switch (command) {
        case 'sync_acquire':
          return uid();
        case 'sync_release':
          return;
        case 'workspace_transfer':
          return disk.transfer(args.step);
        case 'workspace_manifest':
          return disk.manifest();
        case 'workspace_read':
          return disk.read(args.upgrade === true);
        case 'workspace_commit':
          return disk.commit(args);
        case 'workspace_catalog':
          return disk.catalog(args.rebuild === true);
        case 'workspace_index':
          return disk.index(args.stamp, args.month, args.body);
        case 'workspace_index_page':
          return disk.indexPage(args.stamp, args.month, args.offset);
        case 'workspace_select':
          return disk.select(args.stamp, args.selection);
        case 'workspace_entry_sync':
          return disk.entrySync(args.step);
        case 'workspace_record':
          return disk.record(args.patch);
        case 'backups_create':
          return disk.createBackup();
        case 'backups_list':
          return disk.listBackups();
        case 'backups_read':
          return disk.readBackup(args.id);
        default:
          throw new Error(`Unexpected desktop IPC ${command}`);
      }
    },
  };
  globalThis.window = window;
  return () => {
    if (saved) Object.defineProperty(globalThis, 'window', saved);
    else delete globalThis.window;
  };
}

const gitBlobSha = (content) =>
  createHash('sha1')
    .update(`blob ${Buffer.byteLength(content)}\0`)
    .update(content)
    .digest('hex');

void test('native first sync with many unsynced local rows reviews, merges in pages and uploads only after approval', async () => {
  const savedFetch = globalThis.fetch;
  const remoteW = syntheticRows(2400, 'remote-device');
  const localW = syntheticRows(2400, 'local-device');
  try {
    await fixture(async ({ store, reopen }) => {
      const state = initialState();
      state.workspace = clone(localW);
      state.remote = config;
      commitStore(store, state);
      const api = server(remoteW);
      const log = { ops: [], maxStaged: 0, maxCommitFiles: 0 };
      let detach = attach(store, log);
      try {
        const totalBytes =
          Buffer.byteLength(JSON.stringify(localW.entries)) +
          Buffer.byteLength(JSON.stringify(remoteW.entries));
        const kinds = [];
        let rejectFirst = true;
        const review = async (prompt) => {
          kinds.push(prompt.kind);
          if (rejectFirst) {
            rejectFirst = false;
            throw new Error('declined');
          }
        };
        await assert.rejects(
          syncGithub('synthetic-token', { review }),
          /declined/,
        );
        assert.equal(api.commits, 0);
        assert.equal(api.publications, 0);
        await syncGithub('synthetic-token', { review });
        assert.ok(kinds.includes('merge'));
        // No single staged body or legacy full-file commit spans the library.
        assert.ok(log.maxStaged <= 2 * BATCH_BYTES, `${log.maxStaged}`);
        assert.ok(log.maxCommitFiles < totalBytes / 2, `${log.maxCommitFiles}`);
        const unsent = localW.entries.find((e) => e.id === 'local-device-23');
        let current = await readState();
        assert.equal(current.conflicts.length, 0);
        assert.equal(current.workspace.entries.length, 4800);
        assert.ok(workspaceDirty(current) || current.dirty);
        const mergedUnsent = current.workspace.entries.find(
          (e) => e.id === unsent.id,
        );
        assert.equal(mergedUnsent?.description, unsent.description);
        if (workspaceDirty(current) || current.dirty)
          await syncGithub('synthetic-token', { automatic: true, review });
        detach();
        detach = attach(reopen(), { ops: [], maxStaged: 0, maxCommitFiles: 0 });
        current = await readState();
        assert.equal(workspaceDirty(current), false);
        assert.equal(api.commits, 1);
        assert.ok(
          api.current().entries.some((e) => e.id === unsent.id),
          'remote receives the local-only row once',
        );
        const running = current.workspace.entries.find(
          (e) => e.id === 'local-device-0',
        );
        assert.equal(running?.endedAt, null);
        const tombstone = current.workspace.entries.find(
          (e) => e.id === 'local-device-7',
        );
        assert.ok(tombstone?.deletedAt);
      } finally {
        detach();
      }
    });
  } finally {
    globalThis.fetch = savedFetch;
  }
});

void test('an interrupted native first sync keeps checkpoints, resumes after reopen and publishes nothing spurious', async () => {
  const savedFetch = globalThis.fetch;
  const remoteW = syntheticRows(2400, 'remote-device');
  try {
    await fixture(async ({ store, reopen }) => {
      const state = initialState();
      state.remote = config;
      commitStore(store, state);
      const api = server(remoteW);
      const shaToPath = new Map(
        Object.entries(api.files()).map(([p, c]) => [gitBlobSha(c), p]),
      );
      const recentCutoff = Date.UTC(
        new Date().getUTCFullYear(),
        new Date().getUTCMonth() - 1,
        1,
      );
      let historySeen = 0;
      let dropped = false;
      api.beforeBlob = async (sha) => {
        const path = shaToPath.get(sha) ?? '';
        if (!path.startsWith('entries/')) return;
        const month = path.slice(8, 15);
        if (
          Date.parse(month.replace('/', '-') + '-01T00:00:00Z') >= recentCutoff
        )
          return;
        historySeen++;
        if (!dropped && historySeen >= 6) {
          dropped = true;
          throw new Error('simulated network drop');
        }
      };
      const log = { ops: [], maxStaged: 0, maxCommitFiles: 0 };
      let detach = attach(store, log);
      let failed = null;
      try {
        await syncGithub('synthetic-token').catch((error) => (failed = error));
        assert.ok(dropped, 'interruption hook fired');
        assert.equal(api.commits, 0);
        assert.equal(api.publications, 0);
        const mid = await readState();
        assert.ok(failed, 'first sync surfaces the interrupted download');
        // Recent rows stay usable after the drop; verified checkpoints record
        // exactly what history remains, and nothing is published to the remote.
        assert.ok(mid.historyProgress?.ready);
        const remaining = mid.historyRemaining;
        // Total ordered data blobs tracked by history download for this repo
        // (dataset-derived; day-file count shifts slightly across UTC year/month edges).
        const totalTracked = Object.keys(api.files()).length;
        assert.ok(remaining > 0 && remaining < totalTracked, `${remaining}`);
        assert.equal(mid.historyProgress.downloaded + remaining, totalTracked);
        assert.ok(mid.workspace.entries.length > 0);
        assert.ok(
          mid.workspace.entries.every((e) =>
            remoteW.entries.some((r) => r.id === e.id),
          ),
          'preview rows come from the remote, nothing invented',
        );
        // Reopen the app (fresh store over the same files) and retry.
        detach();
        detach = attach(reopen(), { ops: [], maxStaged: 0, maxCommitFiles: 0 });
        const blobsBefore = api.blobs;
        await syncGithub('synthetic-token');
        const fetchedAfterReopen = api.blobs - blobsBefore;
        assert.equal(
          fetchedAfterReopen,
          remaining,
          'reopened sync fetches only remaining blobs from verified checkpoints',
        );
        const done = await readState();
        // None of the downloaded preview rows is dropped as an unfetched
        // deletion while finishing the join.
        for (const e of mid.workspace.entries)
          assert.ok(done.workspace.entries.some((x) => x.id === e.id));
        assert.equal(done.historyRemaining, undefined);
        assert.equal(done.baselineHead, api.head());
        assert.equal(api.commits, 0);
        assert.equal(api.publications, 0);
        assert.equal(
          workspaceFingerprint(done.workspace),
          workspaceFingerprint(remoteW),
        );
        assert.equal(
          workspaceFingerprint(done.baseline),
          workspaceFingerprint(remoteW),
        );
        assert.equal(done.workspace.entries.length, remoteW.entries.length);
        assert.equal(
          done.workspace.entries.find((e) => e.id === 'remote-device-0')
            ?.endedAt,
          null,
        );
        assert.ok(
          done.workspace.entries.find((e) => e.id === 'remote-device-7')
            ?.deletedAt,
        );
      } finally {
        detach();
      }
    });
  } finally {
    globalThis.fetch = savedFetch;
  }
});

void test('first API upload from file storage streams daily files and confirms through a header write', async () => {
  const savedFetch = globalThis.fetch;
  const synthetic = syntheticRows(2300, 'first-upload');
  try {
    await fixture(async ({ store, reopen }) => {
      const state = initialState();
      state.workspace = clone(synthetic);
      state.remote = config;
      commitStore(store, state);
      const api = server(null);
      const log = { ops: [], maxStaged: 0, maxCommitFiles: 0 };
      const detach = attach(store, log);
      try {
        let pages = 0;
        api.beforeStage = ({ tree }) => {
          assert.ok(tree.length <= 100);
          assert.ok(
            Buffer.byteLength(JSON.stringify(tree)) < BATCH_BYTES + 256,
          );
          assert.equal(api.publications, 0);
          pages++;
        };
        await syncGithub('test-token');
        assert.ok(pages > 1);
        assert.equal(api.publications, 1);
        assert.equal(log.ops.includes('workspace_read'), false);
        assert.equal(log.ops.includes('workspace_commit'), false);
        assert.ok(log.ops.includes('transfer:firstUpload'));
        assert.ok(log.ops.includes('transfer:confirmFirst'));
        assert.equal(log.ops.includes('transfer:commit'), false);
        assert.ok(log.maxStaged <= BATCH_BYTES);
        const after = reopen().read();
        assert.equal(after.meta.baselineHead, api.head());
        assert.equal(after.meta.initialUpload, undefined);
        assert.equal(after.meta.dirty, false);
        const files = api.files();
        assert.deepEqual(
          Object.keys(after.files).sort(),
          Object.keys(files).sort(),
        );
        for (const [path, body] of Object.entries(files))
          assert.equal(after.files[path], body, path);
        assert.equal(
          workspaceFingerprint(api.current()),
          workspaceFingerprint(synthetic),
        );
      } finally {
        detach();
      }
    });
  } finally {
    globalThis.fetch = savedFetch;
  }
});
