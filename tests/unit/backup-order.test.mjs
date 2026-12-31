import { exportDoc } from '../fixtures/cli-export.mjs';
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { addNote } from '../../lib/notes.ts';
import { localBackup } from '../../lib/local-backup.ts';

globalThis.window = new EventTarget();
globalThis.BroadcastChannel = undefined;
const timestamp = 1_800_000_000_000;

void test('Web backups retain actual creation order within one millisecond and after clock rollback', async () => {
  globalThis.indexedDB = new IDBFactory();
  const store = await import('../../lib/platform/web-store.ts?backup-order');
  const actualNow = Date.now;
  let now = timestamp;
  Date.now = () => now;
  try {
    await store.readState();
    await store.transact((s) =>
      addNote(s.workspace, '2026-09-19', 'original', s.deviceId),
    );
    for (let i = 0; i < 31; i++) {
      await store.transact(
        (s) => {
          s.workspace.notes[0].text = `version ${i}`;
        },
        { forceBackup: true },
      );
    }
    let items = await store.listLocalBackups();
    assert.equal(items.length, 30);
    assert.equal(new Set(items.map((item) => item.id.slice(0, 13))).size, 30);
    assert.equal(
      JSON.parse(await store.readLocalBackup(items[0].id)).workspace.notes[0]
        .text,
      'version 29',
    );
    now -= 3600000;
    await store.createLocalBackup();
    items = await store.listLocalBackups();
    assert.equal(items.length, 30);
    assert.equal(
      JSON.parse(await store.readLocalBackup(items[0].id)).workspace.notes[0]
        .text,
      'version 30',
    );
    assert.equal(
      Date.parse(items[0].createdAt),
      Number(items[0].id.slice(0, 13)),
    );
    for (const item of items) assert.ok(await store.readLocalBackup(item.id));
  } finally {
    Date.now = actualNow;
  }
});

void test('CLI keeps a new recovery snapshot when the existing backup timestamps are ahead of the clock', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-clock-backup-'));
  const run = (args) => {
    const result = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/lifelog.mjs'),
        '--path',
        root,
        ...args,
        '--json',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  try {
    run(['init']);
    const workspace = (
      await exportDoc(async (a) => {
        run(a);
        return { status: 0 };
      })
    ).workspace;
    const directory = join(root, '.timeflow-local/backups');
    await mkdir(directory, { recursive: true });
    const future = Date.now() + 3600000;
    for (let i = 0; i < 30; i++) {
      const time = future + i;
      const id = `${time}-00000000-0000-0000-0000-000000000000.json`;
      await writeFile(
        join(directory, id),
        JSON.stringify(
          localBackup(workspace, {}, new Date(time).toISOString()),
        ),
      );
    }
    const created = run(['backup', 'create']);
    const items = run(['backup', 'list']);
    assert.equal(items.length, 30);
    assert.equal(items[0].id, created.id);
    const raw = JSON.parse(await readFile(join(directory, created.id), 'utf8'));
    assert.equal(Date.parse(raw.exportedAt), Number(created.id.slice(0, 13)));
    run(['doctor']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
