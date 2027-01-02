// node --experimental-strip-types scripts/verify-cli-host.mjs
// Real lifelog-host sidecar + shared TS store/sync/ZIP on isolated folders
// (ephemeral vault; no API calls).
import './test-core.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startCliHost } from '../legacy/cli/shared/host-process.ts';
import { createCliContext } from '../legacy/cli/shared/cli-platform.ts';
import { addEntry, createWorkspace, clone, uid } from '../lib/core.ts';
import { readState, transact, workspaceDirty } from '../lib/browser-store.ts';
import { initialState } from '../lib/browser-store.ts';
import { writeArchive } from '../lib/archive-backup.ts';
import { readArchive } from '../lib/archive-backup.ts';
import { syncGithub } from '../lib/github.ts';

const root = mkdtempSync(join(tmpdir(), 'lifelog-cli-host-'));
execFileSync(
  'cargo',
  ['build', '--locked', '--manifest-path', 'native/cli-host/Cargo.toml'],
  { stdio: 'inherit' },
);
const binary = join(
  'native',
  'cli-host',
  'target',
  'debug',
  process.platform === 'win32' ? 'lifelog-host.exe' : 'lifelog-host',
);
let apiCalls = 0;
globalThis.fetch = async () => {
  apiCalls++;
  throw new Error('no API expected');
};
const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
const add = (w, description, day) => {
  const at = Date.UTC(2024, 3, 1 + day, 8);
  addEntry(
    w,
    {
      startedAt: new Date(at).toISOString(),
      endedAt: new Date(at + 1_800_000).toISOString(),
      timeZone: 'UTC',
      description,
      categoryId: w.categories[0].id,
      tags: [],
    },
    uid(),
  );
};
const repo = join(root, 'shared.git');
const remote = { kind: 'path', path: repo, branch: 'main' };
const sync = (review = async () => {}) => syncGithub('', { review });

async function openDevice(name) {
  const dir = join(root, name);
  const cache = join(root, `cache-${name}`);
  mkdirSync(dir, { recursive: true });
  const host = await startCliHost({
    binary,
    dir,
    cacheDir: cache,
    ephemeralVault: true,
  });
  const ctx = await createCliContext(host, cache);
  return ctx;
}

const a = await openDevice('device-a');
const seed = createWorkspace();
add(seed, 'a-1', 1);
await transact((s) => {
  for (const k of Object.keys(s)) delete s[k];
  Object.assign(s, clone(initialState()), { workspace: seed, remote });
});
await syncGithub('', {
  review: async () => {
    throw new Error('declined');
  },
}).then(
  () => assert.fail('expected rejection'),
  () => {},
);
const prompts = [];
await sync(async (r) => {
  prompts.push(r.kind);
});
assert.deepEqual(prompts, ['init-local']);
assert.equal(workspaceDirty(await readState()), false);
assert.ok(
  git(repo, 'ls-tree', '-r', '--name-only', 'main').includes('manifest.json'),
);
await transact((s) => {
  add(s.workspace, 'a-2', 2);
});
await sync(async () => {
  throw new Error('no re-prompt');
});
const zip = join(root, 'out', 'export.zip');
const state = await readState();
await a.archives.exportTo(zip, (stream) => writeArchive(state, stream));
const opened = await a.archives.open(zip);
try {
  const { workspace: restored } = await readArchive(opened.input);
  assert.deepEqual(restored.entries.map((e) => e.description).sort(), [
    'a-1',
    'a-2',
  ]);
} finally {
  await opened.dispose();
}
console.log(
  'PASS host store + shared sync (confirm/decline/idempotent) + ZIP roundtrip',
);

// Device B (fresh folder) pulls via shared engine, pushes its edit, A converges after host restart.
await a.close();
const b = await openDevice('device-b');
await transact((s) => {
  for (const k of Object.keys(s)) delete s[k];
  Object.assign(s, clone(initialState()), { remote });
});
await sync();
await transact((s) => {
  add(s.workspace, 'b-1', 3);
});
await sync();
assert.deepEqual(
  (await readState()).workspace.entries.map((e) => e.description).sort(),
  ['a-1', 'a-2', 'b-1'],
);
await b.close();
const a2 = await openDevice('device-a');
await sync();
assert.deepEqual(
  (await readState()).workspace.entries.map((e) => e.description).sort(),
  ['a-1', 'a-2', 'b-1'],
);
const savedText = join(root, 'note.json');
await a2.writeText(savedText, '{"ok":true}');
assert.equal(await a2.readText(savedText), '{"ok":true}');
const cred = {
  key: 'github:a/b:main',
  token: 'synthetic-only',
  remembered: true,
  generation: 'g1',
};
await a2.host.invoke('credential_write', { value: cred });
assert.deepEqual((await a2.host.invoke('credential_read')).token, cred.token);
await a2.host.invoke('credential_write', {
  value: { ...cred, token: '', remembered: false },
});
assert.equal(await a2.host.invoke('credential_read'), null);
await a2.close();
assert.equal(apiCalls, 0);
console.log(
  'PASS cross-device convergence via real host, restart persistence (0 API calls)',
);

// Shared CLI session facade: windowed reads vs historical range/history, scoped writes, shared sync.
{
  const { openCliSession } = await import('../legacy/cli/shared/session.ts');
  const { addEntry: addE, uid: makeId } = await import('../lib/core.ts');
  const sdir = join(root, 'session');
  const sess = await openCliSession({
    dir: sdir,
    hostBinary: binary,
    ephemeralVault: true,
  });
  const { createWorkspace: mkWs } = await import('../lib/core.ts');
  await sess.transact((s) => {
    const w = mkWs();
    s.workspace = w;
    s.remote = {
      kind: 'path',
      path: join(root, 'session.git'),
      branch: 'main',
    };
    const addAt = (daysAgo, text) => {
      const end = Date.now() - daysAgo * 86400_000;
      const start = end - 1_800_000;
      addE(
        w,
        {
          startedAt: new Date(start).toISOString(),
          endedAt: new Date(end).toISOString(),
          timeZone: 'UTC',
          description: text,
          categoryId: w.categories[0].id,
          tags: [],
        },
        makeId(),
      );
      return w.entries.at(-1).id;
    };
    addAt(1, 'recent');
    addAt(200, 'old-edit');
    for (let i = 0; i < 12; i++) addAt(120 + i, `old-${i}`);
  });
  const view = await sess.readView();
  assert.ok(
    view.workspace.entryWindow && view.workspace.entryWindow.total === 14,
  );
  const descriptions = view.workspace.entries.map((e) => e.description);
  assert.ok(
    descriptions.includes('recent') && !descriptions.includes('old-edit'),
    JSON.stringify(descriptions),
  );
  const all14 = (await sess.readAll()).workspace.entries;
  const targetId = all14.find((e) => e.description === 'old-edit').id;
  await sess.write({ ids: [targetId] }, (s) => {
    s.workspace.entries.find((e) => e.id === targetId).description =
      'old-edited';
  });
  const start = Date.now() - 140 * 86400_000,
    end = Date.now() - 118 * 86400_000;
  const rows = await sess.range({ start, end }, await sess.readView());
  assert.equal(rows.length, 12);
  const pages = [];
  for await (const page of sess.history(await sess.readView()))
    pages.push(...page);
  const collected = new Set([
    ...pages.map((e) => e.id),
    ...(await sess.readView()).workspace.entries.map((e) => e.id),
  ]);
  assert.equal(collected.size, 14);
  // Soft-delete one old row and check scoped reads / monthly streaming keep tombstones.
  await sess.write({ ids: [targetId] }, (s) => {
    const row = s.workspace.entries.find((e) => e.id === targetId);
    row.deletedAt = new Date().toISOString();
  });
  const scoped = await sess.readScope({ ids: [targetId] });
  assert.equal(
    scoped.workspace.entries.find((e) => e.id === targetId)?.deletedAt !==
      undefined,
    true,
  );
  assert.equal(
    scoped.workspace.entries.find((e) => e.id === targetId)?.deletedAt,
    (await sess.readAll()).workspace.entries.find((e) => e.id === targetId)
      .deletedAt,
  );
  const byMonth = [];
  for await (const rows of sess.months()) byMonth.push(...rows);
  assert.equal(byMonth.length, 14);
  assert.ok(byMonth.find((e) => e.id === targetId)?.deletedAt);
  await sess.sync({ review: async () => {} });
  const after = await sess.readAll();
  assert.equal(
    after.workspace.entries.find((e) => e.id === targetId).description,
    'old-edited',
  );
  assert.equal(workspaceDirty(after), false);
  await sess.close();
  assert.equal(apiCalls, 0);
  console.log(
    'PASS shared CLI session (windowed view, scoped write, range/history streams, sync)',
  );
}

// Backup conversion, exclusive ZIP export and batched (r2-) restore review on the real host.
{
  const { openCliSession } = await import('../legacy/cli/shared/session.ts');
  const { localBackup } = await import('../lib/local-backup.ts');
  const { writeFile, readFile } = await import('node:fs/promises');
  const {
    createWorkspace: mkWs,
    addEntry: addE,
    uid: makeId,
  } = await import('../lib/core.ts');
  const {
    convertLegacyJsonToZip,
    exportWorkspaceZip,
    previewRestoreFromZip,
    previewDiffPage,
    computeRestoreSummaryCode,
    applyRestorePreview,
    assertBackupImportSupported,
    verifyRestoreCode,
  } = await import('../legacy/cli/shared/backup-ops.ts');
  const { transact: tx } = await import('../lib/browser-store.ts');
  const fill = (w, n, prefix) => {
    for (let i = 0; i < n; i++) {
      const s = Date.UTC(2025, 5, 1, 0) + i * 3600_000;
      addE(
        w,
        {
          startedAt: new Date(s).toISOString(),
          endedAt: new Date(s + 900_000).toISOString(),
          timeZone: 'UTC',
          description: `${prefix}-${i}`,
        },
        makeId(),
      );
    }
  };
  const src = mkWs();
  fill(src, 60, 'legacy');
  const legacyJson = join(root, 'legacy.json');
  await writeFile(
    legacyJson,
    JSON.stringify(localBackup(src, null, '2026-01-01T00:00:00.000Z'), null, 2),
  );
  const sessDir = join(root, 'restore-dev');
  const sess = await openCliSession({
    dir: sessDir,
    hostBinary: binary,
    ephemeralVault: true,
  });
  await tx((s) => {
    const w = mkWs();
    fill(w, 5, 'keep-old');
    s.workspace = w;
  });
  const converted = join(root, 'converted.zip');
  const info = await convertLegacyJsonToZip(
    sess.context,
    legacyJson,
    converted,
  );
  assert.equal(info.entries, 60);
  await assert.rejects(
    convertLegacyJsonToZip(sess.context, legacyJson, converted),
    (e) => e.code === 'backup.destination',
  );
  {
    const opened = await sess.context.archives.open(converted);
    const { workspace: ws } = await readArchive(opened.input);
    await opened.dispose();
    assert.equal(ws.entries.length, 60);
    assert.equal(ws.entries[0].description, 'legacy-0');
  }
  assert.throws(
    () => assertBackupImportSupported(legacyJson),
    (e) => e.code === 'backup.legacyJsonImport',
  );
  const exported = join(root, 'exported.zip');
  await exportWorkspaceZip(sess.context, exported);
  await assert.rejects(
    exportWorkspaceZip(sess.context, exported),
    (e) => e.code === 'backup.destination',
  );
  let item = await previewRestoreFromZip(sess.context, converted);
  const code = await computeRestoreSummaryCode(item);
  assert.ok(code.startsWith('r2-'));
  const page0 = await previewDiffPage(item, 0);
  const page1 = await previewDiffPage(item, 50);
  assert.equal(page0.length, 50);
  assert.ok(page1.length >= 10);
  assert.throws(
    () => verifyRestoreCode('a'.repeat(64), code),
    (e) => e.code === 'backup.confirmRequired',
  );
  // The confirmation digest can legitimately end in zero. Flip the last
  // digit so this negative test never submits the correct review by chance.
  const wrong = code.slice(0, -1) + (code.endsWith('0') ? '1' : '0');
  await assert.rejects(
    applyRestorePreview(item, wrong),
    (e) =>
      e.code === 'sync.branchStateChanged' ||
      e.code === 'backup.staleReview' ||
      e.code === 'backup.confirmRequired',
  );
  // Local edit after preview invalidates the code (stale review), with no write.
  await tx((s) => {
    addE(
      s.workspace,
      {
        startedAt: '2025-07-01T00:00:00Z',
        endedAt: '2025-07-01T00:10:00Z',
        timeZone: 'UTC',
        description: 'edited',
      },
      makeId(),
    );
  });
  await assert.rejects(
    applyRestorePreview(item, code),
    (e) => e.code === 'backup.staleReview',
  );
  assert.equal((await sess.readAll()).workspace.entries.length, 6);
  await item.dispose();
  item = await previewRestoreFromZip(sess.context, converted);
  const code2 = await computeRestoreSummaryCode(item);
  const protect = join(root, 'protect.zip');
  const saved = await applyRestorePreview(item, code2, protect);
  // Shared apply returns a bounded window view; persisted state holds all rows.
  assert.equal(
    saved.workspace.entryWindow?.total ?? saved.workspace.entries.length,
    60,
  );
  assert.equal(
    (await sess.readAll()).workspace.entries.filter((e) => !e.deletedAt).length,
    60,
  );
  await item.dispose();
  const opened = await sess.context.archives.open(protect);
  const { workspace: protectedWs } = await readArchive(opened.input);
  await opened.dispose();
  assert.ok(protectedWs.entries.some((e) => e.description === 'edited'));
  assert.ok((await readFile(protect)).length > 0);
  await sess.close();
  console.log(
    'PASS legacy JSON → ZIP conversion, exclusive export, paged r2- restore review (rejects legacy/stale codes, protect backup)',
  );
}
