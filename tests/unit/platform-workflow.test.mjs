import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { provideEnglishCatalog } from '../../lib/i18n/index.ts';
import { en as englishCatalog } from '../../locales/en.ts';
import {
  clone,
  createWorkspace,
  uid,
  addEntry,
  updateEntry,
  toFiles,
} from '../../lib/core.ts';

provideEnglishCatalog(englishCatalog);
import {
  initialState,
  readState,
  transact,
  mutateWorkspace,
  applyConflict,
  workspaceDirty,
  restoreBackupState,
  createLocalBackup,
  listLocalBackups,
  readLocalBackup,
} from '../../lib/browser-store.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
} from '../../lib/desktop-state.ts';
import { localBackup } from '../../lib/local-backup.ts';
import { syncGithub } from '../fixtures/approved-sync.mjs';
import { getPlatform } from '../../lib/platform/index.ts';
import { createI18n } from '../../lib/i18n/index.ts';
import { syntheticRepository } from '../fixtures/synthetic-repository.mjs';
import { createNativeTransfer } from '../fixtures/native-transfer.mjs';

// Exercise the actual web/desktop adapters and shared sync service. Only the
// native IPC host and GitHub HTTP responses are simulated. Rust and real UI
// acceptance remain separate checks.
void test('Web ↔ desktop: record, restart-read, sync, offline recovery, conflict and backup restore', async () => {
  const old = Object.fromEntries(
    ['window', 'navigator', 'fetch', 'BroadcastChannel'].map((k) => [
      k,
      Object.getOwnPropertyDescriptor(globalThis, k),
    ]),
  );
  const workspace = createWorkspace();
  const remote = {
    provider: 'github',
    owner: 'synthetic',
    repo: 'platform-qa',
    branch: 'main',
  };
  globalThis.BroadcastChannel = undefined;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      locks: { request: async (_name, _options, fn) => fn({}) },
    },
  });
  const browser = new EventTarget(),
    desktop = new EventTarget();
  let disk = encodeDesktopState(
      { ...initialState(), workspace: clone(workspace), remote },
      null,
    ),
    version = 0,
    lease = null;
  const snapshots = new Map();
  const snapshot = () =>
    clone({
      ...disk,
      version: String(version),
      path: '/synthetic/platform-qa',
    });
  const saveBackup = () => {
    const state = decodeDesktopState(snapshot(), initialState);
    const id = `${Date.now()}-${uid()}.json`;
    snapshots.set(id, JSON.stringify(localBackup(state.workspace, state)));
  };
  const transfer = createNativeTransfer({
    read: () => ({ files: disk.files, meta: disk.meta }),
    writeMeta: (meta) => {
      disk = { files: disk.files, meta };
      version++;
    },
    replace: (files, meta) => {
      disk = clone({ files, meta });
      version++;
    },
  });
  desktop.__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      if (command === 'workspace_transfer') return transfer(args.step);
      if (command === 'workspace_catalog') return null;
      if (command === 'workspace_read') return snapshot();
      if (command === 'workspace_commit') {
        if (args.expected !== String(version)) return null;
        if (args.forceBackup) saveBackup();
        disk = clone({ files: args.files, meta: args.meta });
        version++;
        return snapshot();
      }
      if (command === 'sync_acquire') {
        assert.equal(lease, null);
        return (lease = uid());
      }
      if (command === 'sync_release') {
        assert.equal(args.token, lease);
        lease = null;
        return;
      }
      if (command === 'backups_create') {
        saveBackup();
        return;
      }
      if (command === 'backups_read') return snapshots.get(args.id);
      if (command === 'backups_list')
        return [...snapshots].map(([id, raw]) => ({
          id,
          createdAt: new Date(Number(id.slice(0, 13))).toISOString(),
          bytes: raw.length,
          entries: JSON.parse(raw).workspace.entries.length,
        }));
      throw Error('Unexpected IPC ' + command);
    },
  };
  const select = (kind) => {
    globalThis.window = kind === 'web' ? browser : desktop;
    assert.equal(getPlatform().kind, kind);
  };
  try {
    select('web');
    const api = syntheticRepository(workspace);
    await transact((s) =>
      Object.assign(s, initialState(), { workspace: clone(workspace), remote }),
    );
    let id;
    await mutateWorkspace((w, s) => {
      id = addEntry(
        w,
        {
          startedAt: '2026-01-01T08:00:00Z',
          endedAt: null,
          timeZone: 'UTC',
          description: 'QA timer',
        },
        s.deviceId,
      ).id;
    });
    assert.equal(
      (await readState()).workspace.entries.find((e) => e.id === id).endedAt,
      null,
    );
    await mutateWorkspace((w) =>
      updateEntry(w, id, {
        endedAt: '2026-01-01T09:00:00Z',
        endTimeZone: 'UTC',
        description: 'QA completed',
      }),
    );
    await syncGithub('synthetic-token');
    assert.equal(workspaceDirty(await readState()), false);
    select('desktop');
    await syncGithub('synthetic-token');
    assert.equal(
      (await readState()).workspace.entries.find((e) => e.id === id)
        .description,
      'QA completed',
    );
    // Offline changes stay local and are delivered on the next successful run.
    await mutateWorkspace((w) =>
      updateEntry(w, id, { description: 'offline desktop edit' }),
    );
    api.offline = true;
    await assert.rejects(
      syncGithub('synthetic-token'),
      (e) => e.code === 'sync.network' && e.kind === 'retry',
    );
    assert.equal(
      (await readState()).workspace.entries[0].description,
      'offline desktop edit',
    );
    assert.equal(lease, null);
    api.offline = false;
    await syncGithub('synthetic-token');
    select('web');
    await syncGithub('synthetic-token');
    assert.equal(
      (await readState()).workspace.entries[0].description,
      'offline desktop edit',
    );
    // Divergent edits retain both candidates; an explicit resolution converges.
    await mutateWorkspace((w) =>
      updateEntry(w, id, { description: 'web candidate' }),
    );
    select('desktop');
    await mutateWorkspace((w) =>
      updateEntry(w, id, { description: 'desktop candidate' }),
    );
    await syncGithub('synthetic-token');
    select('web');
    await assert.rejects(
      syncGithub('synthetic-token'),
      (e) => e.code === 'sync.conflicts',
    );
    const conflict = (await readState()).conflicts[0];
    assert.ok(conflict);
    assert.deepEqual(
      new Set([conflict.local.description, conflict.remote.description]),
      new Set(['web candidate', 'desktop candidate']),
    );
    await transact((s) => applyConflict(s, conflict.id, 'local'));
    await syncGithub('synthetic-token');
    select('desktop');
    await syncGithub('synthetic-token');
    assert.equal(
      (await readState()).workspace.entries[0].description,
      'web candidate',
    );
    const converged = toFiles((await readState()).workspace);
    select('web');
    assert.deepEqual(toFiles((await readState()).workspace), converged);
    // A structured permission failure survives persistence and language changes.
    api.status = 401;
    await assert.rejects(
      syncGithub('synthetic-token'),
      (e) => e.code === 'sync.unauthorized',
    );
    const blocked = await readState();
    assert.equal(blocked.autoBlockedError.code, 'sync.unauthorized');
    assert.match(createI18n('en').message(blocked.autoBlockedError), /expired/);
    assert.match(createI18n('zh-CN').message(blocked.autoBlockedError), /令牌/);
    assert.deepEqual(toFiles(blocked.workspace), converged);
    api.status = 200;
    await syncGithub('synthetic-token');
    // Both storage implementations provide usable snapshots and retain the
    // replaced state when restore requests a forced pre-change backup.
    for (const kind of ['web', 'desktop']) {
      select(kind);
      await createLocalBackup();
      const backups = await listLocalBackups();
      const raws = await Promise.all(backups.map((b) => readLocalBackup(b.id)));
      const raw = raws
        .map(JSON.parse)
        .find((b) =>
          b.workspace.entries.some(
            (e) => e.id === id && e.description === 'web candidate',
          ),
        );
      assert.ok(raw);
      await mutateWorkspace((w) =>
        updateEntry(w, id, { description: 'before restore ' + kind }),
      );
      await transact((s) => restoreBackupState(s, raw), { forceBackup: true });
      assert.equal(
        (await readState()).workspace.entries[0].description,
        'web candidate',
      );
      assert.equal((await readState()).remote, null);
      const recovery = await Promise.all(
        (await listLocalBackups()).map((b) => readLocalBackup(b.id)),
      );
      assert.ok(recovery.some((r) => r.includes('before restore ' + kind)));
    }
    assert.equal(lease, null);
  } finally {
    for (const [key, value] of Object.entries(old)) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  }
});
