// node --experimental-strip-types scripts/verify-cli-host.mjs
// Real lifelog-host sidecar + shared TS store/sync/ZIP on isolated folders
// (ephemeral vault; no API calls).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startCliHost } from '../cli/shared/host-process.ts';
import { createCliContext } from '../cli/shared/cli-platform.ts';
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
  const { openCliSession } = await import('../cli/shared/session.ts');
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
