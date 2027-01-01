import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { Writable } from 'node:stream';
import { createWorkspace, clone, uid, addEntry } from '../../lib/core.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
} from '../../lib/desktop-state.ts';
import { initialState } from '../../lib/local-state.ts';
import { sparse, compactRecovery } from '../../lib/merge-base.ts';
import { fileVersion } from '../../lib/file-base-version.ts';
import { DAY_FEATURE } from '../../lib/entry-path.ts';
import { writeArchive } from '../../lib/archive-backup.ts';

function dailyWorkspace(count = 12, preDay = false) {
  const workspace = createWorkspace();
  addEntry(
    workspace,
    {
      startedAt: '2025-03-02T08:00:00Z',
      endedAt: '2025-03-02T08:30:00Z',
      timeZone: 'UTC',
      description: 'base',
    },
    uid(),
  );
  if (preDay)
    workspace.manifest.requiredFeatures =
      workspace.manifest.requiredFeatures.filter((f) => f !== DAY_FEATURE);
  const base = clone(workspace);
  for (let i = 0; i < count; i++)
    addEntry(
      workspace,
      {
        startedAt: new Date(
          Date.UTC(2025, 3, 1 + (i % 28)) + Math.floor(i / 28) * 3600e3,
        ).toISOString(),
        endedAt: new Date(
          Date.UTC(2025, 3, 1 + (i % 28)) + Math.floor(i / 28) * 3600e3 + 600e3,
        ).toISOString(),
        timeZone: 'UTC',
        description: 'edit-' + i,
      },
      uid(),
    );
  return { workspace, base };
}

void test('day-file workspaces pack sparse merge bases with file-months-v2 for every target kind (pre-day stays legacy)', () => {
  const targets = [
    { provider: 'github', owner: 'example', repo: 'r', branch: 'main' },
    { provider: 'gitee', owner: 'example', repo: 'r', branch: 'main' },
    { kind: 'path', path: '/tmp/synthetic-bare.git', branch: 'main' },
    { kind: 'url', url: 'ssh://git@example.invalid/example/r', branch: 'main' },
  ];
  for (const remote of targets) {
    const { workspace, base } = dailyWorkspace(6);
    const key =
      remote.kind === 'path'
        ? `git-path:${remote.path}#main`
        : remote.kind === 'url'
          ? `git-url:${remote.url}#main`
          : `${remote.provider}:${remote.owner}/${remote.repo}:main`;
    const state = {
      ...initialState(),
      workspace,
      baseline: base,
      baselineHead: 'a'.repeat(40),
      remote,
      linkedRemoteKey: key,
      revision: 3,
    };
    const { files, meta } = encodeDesktopState(state, null);
    assert.ok(sparse(meta.baseline), JSON.stringify(remote));
    assert.equal(
      fileVersion(meta.baseline.checksum),
      true,
      `${JSON.stringify(remote)} uses file-months-v2 (${meta.baseline.checksum})`,
    );
    const decoded = decodeDesktopState(
      { files, meta, version: 'v1', path: '/tmp' },
      () => initialState(),
    );
    assert.equal(decoded.baseline.entries.length, base.entries.length);
    assert.equal(decoded.workspace.entries.length, workspace.entries.length);
  }
  // Pre-day layouts are rejected upstream of encodeDesktopState (must convert
  // first); compactRecovery without a file measure retains the legacy digest.
  const legacyPair = dailyWorkspace(4, true);
  const legacyMeta = {
    revision: 2,
    baseline: clone(legacyPair.base),
  };
  compactRecovery(legacyPair.workspace, legacyMeta);
  assert.ok(sparse(legacyMeta.baseline));
  assert.equal(fileVersion(legacyMeta.baseline.checksum), false);
});

const cli = resolve('cli/lifelog.mjs');
void test('regression: fresh and non-empty clients download >512 KiB initial sync from a local bare Git target and converge', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lifelog-bigdl-'));
  const env = { ...process.env, LIFELOG_HOST_EPHEMERAL_VAULT: '1' };
  const run = (ws, args) =>
    spawnSync(
      process.execPath,
      ['--experimental-strip-types', cli, '--path', ws, ...args, '--json'],
      { encoding: 'utf8', env },
    );
  const must = (ws, args) => {
    const r = run(ws, args);
    assert.equal(r.status, 0, `${args[0]}: ${r.stderr}`);
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  };
  try {
    const state = initialState();
    const t0 = Date.UTC(2021, 0, 1);
    const proto = addEntry(
      state.workspace,
      {
        startedAt: new Date(t0).toISOString(),
        endedAt: new Date(t0 + 10 * 60000).toISOString(),
        description: 'm',
        timeZone: 'UTC',
      },
      uid(),
    );
    // >512 KiB over multiple months (previously packed with legacy FNV measure and rejected by readBase).
    state.workspace.entries = Array.from({ length: 1200 }, (_, i) => ({
      ...proto,
      id: 'bigdl-' + String(i).padStart(6, '0'),
      startedAt: new Date(t0 + i * 48 * 60000).toISOString(),
      endedAt: new Date(t0 + i * 48 * 60000 + 10 * 60000).toISOString(),
      description: 'x'.repeat(300),
    }));
    const zip = join(root, 'seed.zip');
    await writeArchive(state, Writable.toWeb(createWriteStream(zip)));
    const a = join(root, 'a');
    must(a, ['init']);
    const pv = must(a, ['import', zip, '--replace', '--preview']);
    must(a, ['import', zip, '--replace', '--expect-review', pv.version]);
    const bare = join(root, 'remote.git');
    execFileSync('git', ['init', '--bare', bare], { stdio: 'ignore' });
    must(a, ['remote', 'set', bare]);
    must(a, ['sync', '--yes']);

    const b = join(root, 'b');
    must(b, ['init']);
    must(b, ['remote', 'set', bare]);
    must(b, ['sync', '--yes', '--merge-workspace']);
    must(b, ['doctor']);
    const tail = state.workspace.entries.at(-1);
    const daySh = new Date(Date.parse(tail.startedAt) + 8 * 3600e3)
      .toISOString()
      .slice(0, 10);
    const seen = [
      ...must(b, ['list', '--date', daySh]),
      ...must(b, ['list', '--date', tail.startedAt.slice(0, 10)]),
    ].map((e) => e.id);
    assert.ok(seen.includes(tail.id));

    const nb = must(b, [
      'add',
      '--from',
      '2026-05-04T01:00:00Z',
      '--to',
      '2026-05-04T01:20:00Z',
      '--text',
      'bigdl-from-b',
      '--timezone',
      'UTC',
    ]);
    must(b, ['sync', '--yes']);
    must(a, ['sync', '--yes']);
    const inA = must(a, ['list', '--date', '2026-05-04']).map((e) => e.id);
    assert.ok(inA.includes(nb.id));

    const c = join(root, 'c');
    must(c, ['init']);
    const own = must(c, [
      'add',
      '--from',
      '2026-06-01T09:00:00Z',
      '--to',
      '2026-06-01T09:30:00Z',
      '--text',
      'bigdl-local-c',
      '--timezone',
      'UTC',
    ]);
    must(c, ['remote', 'set', bare]);
    assert.notEqual(run(c, ['sync', '--yes']).status, 0);
    must(c, ['sync', '--yes', '--merge-workspace']);
    assert.ok(
      must(c, ['list', '--date', '2026-06-01']).some((e) => e.id === own.id),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
