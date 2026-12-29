// Synthetic only. No HTTP, browser profile or device data is used.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { mixedWorkspace } from './fixtures/mixed-workspace.mjs';
import { workspaceFingerprint, uid } from '../lib/core.ts';
import {
  backup,
  exportBackup,
  initialState,
  readState,
  restoreBackupState,
  transact,
  readRecordingView,
  mutateWorkspace,
} from '../lib/browser-store.ts';
import { MAX_IMPORT_BYTES, readBackupImport } from '../lib/backup-import.ts';
import { applyQuickAction } from '../lib/quick-actions.ts';
globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;

const root = await mkdtemp(join(tmpdir(), 'lifelog-synthetic-'));
const report = {
  node: process.version,
  platform: process.platform,
  store: 'fake-indexeddb',
};
async function largeBackup() {
  const s = initialState();
  const tiny = JSON.stringify(backup(s));
  for (const bytes of [
    MAX_IMPORT_BYTES - 1,
    MAX_IMPORT_BYTES,
    MAX_IMPORT_BYTES + 1,
  ]) {
    const file = new Blob([tiny, ' '.repeat(bytes - Buffer.byteLength(tiny))]);
    assert.equal(file.size, bytes);
    if (bytes > MAX_IMPORT_BYTES)
      await assert.rejects(readBackupImport(file), {
        code: 'file.importTooLarge',
      });
    else
      assert.deepEqual((await readBackupImport(file)).workspace, s.workspace);
  }
  s.workspace = mixedWorkspace(40000);
  s.baseline = s.workspace;
  s.baselineHead = 'synthetic';
  s.linkedRemoteKey = 'github:example/synthetic:main';
  const raw = JSON.stringify(backup(s), null, 2);
  const original = join(root, 'pretty.json'),
    output = join(root, 'compact.json');
  await writeFile(original, raw);
  const blank = await readState();
  await assert.rejects(readBackupImport(new Blob([raw])), {
    code: 'file.importTooLarge',
  });
  assert.deepEqual(await readState(), blank);
  const result = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      resolve('cli/timeflow.mjs'),
      '--path',
      join(root, 'unused'),
      'backup',
      'compact',
      original,
      '--output',
      output,
      '--json',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  const contents = await readFile(output);
  assert.ok(contents.length < MAX_IMPORT_BYTES);
  const parsed = await readBackupImport(new Blob([contents]));
  const fingerprint = workspaceFingerprint(s.workspace);
  assert.equal(workspaceFingerprint(parsed.recovery.baseline), fingerprint);
  await transact(
    (state) =>
      restoreBackupState(state, {
        ...parsed,
        format: 'timeflow-backup',
        version: 1,
      }),
    { forceBackup: true },
  );
  const reopened = await import('../lib/platform/web-store.ts?after=restore');
  const saved = await reopened.readState();
  assert.equal(workspaceFingerprint(saved.workspace), fingerprint);
  assert.equal(saved.remote, null);
  assert.equal(await readFile(original, 'utf8'), raw);
  report.import = {
    boundaries: [MAX_IMPORT_BYTES - 1, MAX_IMPORT_BYTES, MAX_IMPORT_BYTES + 1],
    legacyBytes: Buffer.byteLength(raw),
    compactBytes: contents.length,
    entries: saved.workspace.entries.length,
    offlineRestart: true,
  };
}
async function recording() {
  const workspace = mixedWorkspace(1000);
  workspace.entries.pop();
  for (let i = 1000; i < 50000; i++) {
    const end = Date.UTC(2022, 0, 1) - i * 3600000;
    workspace.entries.push({
      ...workspace.entries[i % 1000],
      id: 'history-' + i,
      startedAt: new Date(end - 900000).toISOString(),
      endedAt: new Date(end).toISOString(),
    });
  }
  const now = Date.parse('2026-09-02T01:00:02Z');
  const clock = Date.now;
  Date.now = () => now;
  try {
    await transact(
      (s) => {
        Object.assign(s, initialState(), {
          workspace,
          autoSync: false,
          deviceId: 'bench-device-0001',
        });
      },
      { forceBackup: true },
    );
    const view = await readRecordingView();
    const id = uid(),
      workspaceId = workspace.manifest.workspaceId;
    const record = async (prior, command) =>
      mutateWorkspace((w, s) => applyQuickAction(w, s, command), {
        recording: prior,
      });
    const start = performance.now();
    const running = await record(view, {
      kind: 'start',
      id,
      workspaceId,
      input: {
        startedAt: new Date(now).toISOString(),
        endedAt: null,
        timeZone: 'Asia/Shanghai',
        source: 'timer',
      },
    });
    const started = performance.now();
    const ended = now + 65000;
    Date.now = () => ended;
    await record(running, {
      kind: 'stop',
      id: uid(),
      workspaceId,
      entryId: id,
      at: new Date(ended).toISOString(),
      timeZone: 'Asia/Shanghai',
    });
    const stopped = performance.now();
    const reopened = await import('../lib/platform/web-store.ts?after=stop');
    const saved = await reopened.readState();
    assert.equal(saved.workspace.entries.length, 50001);
    const last = saved.workspace.entries.at(-1);
    assert.equal(last.id, id);
    assert.equal(Date.parse(last.endedAt) - Date.parse(last.startedAt), 65000);
    assert.equal(
      workspaceFingerprint({
        ...saved.workspace,
        entries: saved.workspace.entries.slice(0, -1),
      }),
      workspaceFingerprint(workspace),
    );
    assert.equal((await exportBackup()).workspace.entries.length, 50001);
    report.recording = {
      before: 50000,
      loaded: view.workspace.entries.length,
      after: 50001,
      elapsedSeconds: 65,
      startMs: +(started - start).toFixed(2),
      stopMs: +(stopped - started).toFixed(2),
      unchangedHistory: true,
      offlineRestart: true,
    };
  } finally {
    Date.now = clock;
  }
}
try {
  // Execute the timing sample before any forced backup with a later clock.
  if (process.argv.includes('--record')) await recording();
  else await largeBackup();
  console.log(
    JSON.stringify({
      ...report,
      peakProcessMiB: +(process.resourceUsage().maxRSS / 1024).toFixed(1),
    }),
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
