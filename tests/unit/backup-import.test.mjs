import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  configure,
  BlobReader,
  BlobWriter,
  Uint8ArrayReader,
  ZipReader,
  ZipWriter,
} from '@zip.js/zip.js/index-native.js';
import { readBackupImport } from '../../lib/backup-import.ts';
import {
  archiveBlob,
  readArchive,
  writeArchive,
} from '../../lib/archive-backup.ts';
import { nativeArchives } from '../../lib/platform/archive-files.ts';
import { mixedWorkspace } from '../../scripts/fixtures/mixed-workspace.mjs';
import { initialState } from '../../lib/local-state.ts';
import { restoreBackupState } from '../../lib/browser-store.ts';
import { clone } from '../../lib/core.ts';

const fixture = (n = 100) => ({
  ...initialState(),
  workspace: mixedWorkspace(n),
});
void test('ZIP export and restore also work without the native deflate streams', async () => {
  configure({ useCompressionStream: false });
  try {
    const state = fixture();
    const restored = await readArchive(await archiveBlob(state));
    assert.deepEqual(restored.workspace, state.workspace);
  } finally {
    configure({ useCompressionStream: true });
  }
});
async function unpack(blob) {
  const zip = new ZipReader(new BlobReader(blob), {
    useWebWorkers: false,
    checkCrc32: true,
  });
  const result = new Map();
  try {
    for (const entry of await zip.getEntries())
      result.set(entry.filename, new Uint8Array(await entry.arrayBuffer()));
  } finally {
    await zip.close();
  }
  return result;
}
async function pack(parts) {
  const out = new ZipWriter(new BlobWriter('application/zip'), {
    useWebWorkers: false,
  });
  for (const [name, bytes] of parts)
    await out.add(name, new Uint8ArrayReader(bytes));
  return out.close();
}

void test('single standard ZIP keeps UTC month grouping, order, deleted rows, common base and unconfirmed upload but excludes connection and device settings', async () => {
  const state = fixture(1000);
  const w = state.workspace;
  w.entries[0].startedAt = '1999-12-31T23:59:00.000Z';
  w.entries[0].timeZone = 'Asia/Shanghai';
  w.entries[0].endedAt = '2000-01-01T02:59:00.000Z';
  w.entries[1].deletedAt = '2026-01-01T00:00:00Z';
  state.baseline = clone(w);
  state.baselineHead = 'synthetic-commit';
  state.deviceId = 'private-local-value';
  state.nativeRemoteUrl = 'private-native-value';
  state.remote = {
    provider: 'github',
    owner: 'example',
    repo: 'sample',
    branch: 'main',
    credential: 'sensitive-setting',
  };
  state.flight = {
    batchId: 'synthetic-upload',
    expectedHead: 'synthetic-commit',
    captured: w,
    sent: w,
    upload: { internal: 'private-upload-value' },
  };
  state.widgetSettings = { internal: 'private-widget-value' };
  state.joinBackups = [
    {
      id: 'join',
      createdAt: '2026-01-01T00:00:00Z',
      workspace: w,
      baseline: null,
      targetWorkspaceId: w.manifest.workspaceId,
    },
  ];
  const file = await archiveBlob(state);
  const parts = await unpack(file);
  const manifest = JSON.parse(
    new TextDecoder().decode(parts.get('manifest.json')),
  );
  assert.equal(manifest.version, 2);
  assert.equal(manifest.parts.length, parts.size - 1);
  assert.ok(
    manifest.parts.some((p) => p.path.startsWith('workspace/entries/1999/12/')),
  );
  for (const bytes of parts.values())
    assert.doesNotMatch(
      new TextDecoder().decode(bytes),
      /private-(?:native|upload|widget|local)-value|sensitive-setting/,
    );
  const parsed = await readBackupImport(file);
  assert.deepEqual(parsed.workspace, w);
  assert.deepEqual(parsed.recovery.flight.captured, w);
  assert.equal(parsed.recovery.flight.upload, undefined);
  assert.deepEqual(parsed.recovery.joinBackups, state.joinBackups);
  const restored = initialState();
  restoreBackupState(restored, {
    format: 'timeflow-backup',
    version: 1,
    ...parsed,
  });
  assert.equal(restored.remote, null);
  assert.equal(restored.recoveryPending, true);
  assert.deepEqual(restored.baseline, w);
});

void test('damaged members, forged index, truncation, wrong version and old JSON fail before replacement', async () => {
  const state = fixture();
  const blob = await archiveBlob(state);
  const parts = await unpack(blob);
  const data = [...parts.keys()].find((name) => name.includes('/entries/'));
  const corrupt = new Map(parts);
  corrupt.set(data, new TextEncoder().encode('[]'));
  const invalid = { code: 'file.backupInvalid' };
  await assert.rejects(readBackupImport(await pack(corrupt)), invalid);
  const index = JSON.parse(
    new TextDecoder().decode(parts.get('manifest.json')),
  );
  for (const change of [
    (i) => {
      i.version = 7;
    },
    (i) => {
      i.parts[1].sha256 = 'a'.repeat(64);
    },
    (i) => {
      i.parts.pop();
    },
    (i) => {
      i.parts[1].path = '../escaped.json';
    },
  ]) {
    const next = clone(index);
    change(next);
    const modified = new Map(parts);
    modified.set(
      'manifest.json',
      new TextEncoder().encode(JSON.stringify(next)),
    );
    await assert.rejects(readBackupImport(await pack(modified)), invalid);
  }
  await assert.rejects(readBackupImport(blob.slice(0, -15)), invalid);
  await assert.rejects(
    readBackupImport(new Blob([JSON.stringify(state.workspace)])),
    invalid,
  );
});

void test('staging errors and cancellation clean up without editing the active workspace', async () => {
  const state = fixture();
  const before = clone(state);
  const blob = await archiveBlob(state);
  for (const failure of ['quota', 'cancel', 'corrupt']) {
    let disposed = false;
    const stop = new AbortController();
    const stage = {
      async put() {
        if (failure === 'quota')
          throw new DOMException('synthetic', 'QuotaExceededError');
        if (failure === 'cancel') stop.abort();
      },
      async get() {
        return new Uint8Array([0]);
      },
      async dispose() {
        disposed = true;
      },
    };
    await assert.rejects(
      readArchive(blob, stage, stop.signal),
      failure === 'cancel'
        ? { name: 'AbortError' }
        : {
            code: failure === 'quota' ? 'storage.write' : 'file.backupInvalid',
          },
    );
    assert.equal(disposed, true);
    assert.deepEqual(state, before);
  }
  await assert.rejects(
    writeArchive(
      state,
      new WritableStream({
        write() {
          throw new Error('disk full');
        },
      }),
    ),
    /disk full/,
  );
  await assert.rejects(archiveBlob({ ...state, historyRemaining: 1 }), {
    code: 'storage.incomplete',
  });
});

void test('native bridge pages are bounded and all handles close on success or picker cancellation', async () => {
  const state = fixture(2500);
  let binary = Buffer.alloc(0),
    disposed = 0,
    cancel = false;
  const files = nativeArchives(async (command, args) => {
    if (command === 'archive_create') return 'test-file';
    if (command === 'archive_append') {
      const chunk = Buffer.from(args.data, 'base64');
      assert.ok(chunk.length <= 192 * 1024);
      binary = Buffer.concat([binary, chunk]);
    } else if (command === 'archive_save') {
      if (cancel) throw new Error('cancel');
    } else if (command === 'archive_choose')
      return { size: binary.length, id: 'picked' };
    else if (command === 'archive_read') {
      assert.ok(args.length <= 192 * 1024);
      return binary
        .subarray(args.offset, args.offset + args.length)
        .toString('base64');
    } else if (command === 'archive_discard') disposed++;
    else assert.fail(command);
  }, true);
  await files.save('test.zip', (s) => writeArchive(state, s));
  const selected = await files.choose();
  try {
    assert.deepEqual(
      (await readArchive(selected.input)).workspace,
      state.workspace,
    );
  } finally {
    await selected.dispose();
  }
  assert.equal(disposed, 2);
  cancel = true;
  await assert.rejects(
    files.save('test.zip', (s) => writeArchive(state, s)),
    /cancel/,
  );
  assert.equal(disposed, 3);
});
