// node --experimental-strip-types scripts/verify-lifelog-cli.mjs
// End-to-end shared-backend lifelog CLI smoke over an isolated folder & vault.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

execFileSync(
  'cargo',
  ['build', '--locked', '--manifest-path', 'native/cli-host/Cargo.toml'],
  { stdio: 'inherit' },
);
const hostBin = resolve(
  'native/cli-host/target/debug',
  process.platform === 'win32' ? 'lifelog-host.exe' : 'lifelog-host',
);
const root = mkdtempSync(join(tmpdir(), 'lifelog-cli-shell-'));
const env = {
  ...process.env,
  LIFELOG_HOST_BIN: hostBin,
  LIFELOG_HOST_EPHEMERAL_VAULT: '1',
  TIMEFLOW_LANG: 'en',
};
const cli = resolve('cli/lifelog.mjs');
function call(dir, args, ok = true) {
  const r = spawnSync(
    process.execPath,
    ['--experimental-strip-types', cli, '--path', dir, ...args],
    { encoding: 'utf8', env, timeout: 60_000 },
  );
  if (ok && r.status !== 0) {
    console.error(
      'FAIL:',
      args.join(' '),
      '\n',
      r.stderr,
      '\n',
      r.stdout.slice(0, 300),
    );
    assert.equal(r.status, 0);
  }
  return r;
}
const json = (dir, ...args) =>
  JSON.parse(call(dir, [...args, '--json']).stdout);

const a = join(root, 'ws-a');
const b = join(root, 'ws-b');
json(a, 'init');
const old = json(
  a,
  'add',
  '--from',
  '2024-02-10T08:00',
  '--to',
  '2024-02-10T09:00',
  '--timezone',
  'UTC',
  '--text',
  'past-entry',
);
const recentStart = new Date(Date.now() - 3600_000).toISOString();
const recentEnd = new Date(Date.now() - 1800_000).toISOString();
const recent = json(
  a,
  'add',
  '--from',
  recentStart,
  '--to',
  recentEnd,
  '--timezone',
  'UTC',
  '--text',
  'recent-entry',
);
json(
  a,
  'edit',
  old.id.slice(0, 8),
  '--text',
  'past-edited',
  '--timezone',
  'UTC',
);
const list = json(a, 'list');
assert.ok(
  list.some((e) => e.description === 'past-edited') &&
    list.some((e) => e.description === 'recent-entry'),
);
assert.equal(
  json(
    a,
    'report',
    '--from',
    '2024-02-10',
    '--to',
    '2024-02-10',
    '--timezone',
    'UTC',
  ).totalMs,
  3600_000,
);
json(a, 'category', 'add', 'QA');
json(a, 'note', 'add', '--text', 'hello note');
json(a, 'task', 'add', 'qa task', '--estimate', '30');
json(a, 'plan', 'add', 'qa plan', '--date', '2026-12-31');
json(a, 'habit', 'add', 'qa habit');
json(a, 'project', 'add', 'qa proj');
const edited = json(
  a,
  'edit',
  recent.id,
  '--text',
  'recent-edited',
  '--category',
  'QA',
  '--timezone',
  'UTC',
);
assert.equal(edited.description, 'recent-edited');
const search = json(a, 'search', 'past-edited');
assert.ok(search.total >= 1 && search.items[0].kind === 'entry');
json(a, 'delete', old.id);
assert.ok(json(a, 'list', '--deleted').some((e) => e.id === old.id));
json(a, 'restore', old.id);
assert.ok(!json(a, 'list', '--deleted').some((e) => e.id === old.id));
const exported = join(root, 'export.zip');
json(a, 'export', '--format', 'zip', '--output', exported);
const exportedCsv = join(root, 'export.csv');
json(a, 'export', '--format', 'csv', '--output', exportedCsv);
assert.equal(existsSync(exported) && existsSync(exportedCsv), true);
// Restore replace with r2- preview; legacy codes and JSON import rejected.
assert.notEqual(
  call(b, ['import', exported, '--replace', '--json'], false).status,
  0,
);
json(b, 'init');
json(
  b,
  'add',
  '--from',
  recentStart,
  '--to',
  recentEnd,
  '--timezone',
  'UTC',
  '--text',
  'b-own',
);
const preview = json(b, 'import', exported, '--replace', '--preview');
assert.ok(preview.version.startsWith('r2-'));
const legacyAttempt = call(
  b,
  [
    'import',
    exported,
    '--replace',
    '--expect-review',
    'a'.repeat(64),
    '--json',
  ],
  false,
);
assert.notEqual(legacyAttempt.status, 0);
json(
  b,
  'import',
  exported,
  '--replace',
  '--expect-review',
  preview.version,
  '--backup',
  join(root, 'protect.zip'),
);
const bList = json(b, 'list');
assert.ok(
  bList.some((e) => e.description === 'past-edited') &&
    !bList.some((e) => e.description === 'b-own'),
);
// Bounded merge import requires the same workspace identity (shared merge
// semantics); cross-identity import fails clearly and leaves local rows intact.
const c = join(root, 'ws-c');
json(c, 'init');
json(
  c,
  'add',
  '--from',
  recentStart,
  '--to',
  recentEnd,
  '--timezone',
  'UTC',
  '--text',
  'c-own',
);
assert.notEqual(call(c, ['import', exported, '--json'], false).status, 0);
assert.ok(json(c, 'list').some((e) => e.description === 'c-own'));
// Same identity (restored from exported): local additions survive, archive-only
// rows are merged back in, and bounded batch merge writes complete cleanly.
const m = join(root, 'ws-m');
json(m, 'init');
const mp = json(m, 'import', exported, '--replace', '--preview');
json(m, 'import', exported, '--replace', '--expect-review', mp.version);
json(
  m,
  'add',
  '--from',
  recentStart,
  '--to',
  recentEnd,
  '--timezone',
  'UTC',
  '--text',
  'm-local-only',
);
json(m, 'delete', recent.id);
const mres = json(m, 'import', exported);
assert.ok(mres.entries >= 2);
const mList = json(m, 'list');
assert.ok(mList.some((e) => e.description === 'm-local-only'));
assert.ok(mList.some((e) => e.description === 'past-edited'));
// Legacy JSON convert-backup (no workspace required).
const legacyJson = join(root, 'legacy.json');
{
  const { createWorkspace, addEntry, uid } = await import('../lib/core.ts');
  const { localBackup } = await import('../lib/local-backup.ts');
  const { writeFileSync } = await import('node:fs');
  const w = createWorkspace();
  addEntry(
    w,
    {
      startedAt: '2025-05-05T08:00:00Z',
      endedAt: '2025-05-05T09:00:00Z',
      timeZone: 'UTC',
      description: 'legacy-converted',
    },
    uid(),
  );
  writeFileSync(
    legacyJson,
    JSON.stringify(localBackup(w, null, '2026-01-01T00:00:00Z'), null, 2),
  );
}
const convZip = join(root, 'conv.zip');
assert.equal(
  json(
    join(root, 'empty-dir'),
    'convert-backup',
    legacyJson,
    '--output',
    convZip,
  ).entries,
  1,
);
const doc = json(b, 'import', convZip, '--replace', '--preview');
json(b, 'import', convZip, '--replace', '--expect-review', doc.version);
assert.ok(json(b, 'list').some((e) => e.description === 'legacy-converted'));
assert.notEqual(
  call(b, ['import', legacyJson, '--replace', '--preview', '--json'], false)
    .status,
  0,
);
// Snapshot backup + restore (r2-).
json(a, 'backup', 'create');
const snaps = json(a, 'backup', 'list');
assert.ok(snaps.length >= 1);
json(
  a,
  'add',
  '--from',
  '2024-03-01T08:00',
  '--to',
  '2024-03-01T08:30',
  '--timezone',
  'UTC',
  '--text',
  'after-snap',
);
const snapPrev = json(a, 'backup', 'restore', snaps[0].id, '--preview');
assert.ok(snapPrev.version.startsWith('r2-'));
json(a, 'backup', 'restore', snaps[0].id, '--expect-review', snapPrev.version);
assert.ok(!json(a, 'list').some((e) => e.description === 'after-snap'));
// Shared sync to a local Git folder; second device joins & converges.
const repo = join(root, 'sync.git');
json(a, 'remote', 'set', repo, '--branch', 'main');
json(a, 'sync', '--yes');
json(
  a,
  'add',
  '--from',
  '2024-04-01T08:00',
  '--to',
  '2024-04-01T08:20',
  '--timezone',
  'UTC',
  '--text',
  'a-sync',
);
json(a, 'sync', '--yes');
const d = join(root, 'ws-d');
json(d, 'init');
json(d, 'remote', 'set', repo);
json(d, 'sync', '--yes');
assert.ok(json(d, 'list').some((e) => e.description === 'a-sync'));
json(
  d,
  'add',
  '--from',
  '2024-04-02T08:00',
  '--to',
  '2024-04-02T08:20',
  '--timezone',
  'UTC',
  '--text',
  'd-sync',
);
json(d, 'sync', '--yes');
json(a, 'sync', '--yes');
assert.ok(json(a, 'list').some((e) => e.description === 'd-sync'));
// Timer lifecycle + short-choice guard.
const started = json(a, 'start', '--text', 'running');
assert.equal(started.endedAt, null);
assert.notEqual(
  call(a, ['stop', '--json'], false).status,
  0,
  'short timer without --keep/--discard must fail',
);
json(a, 'stop', '--keep');
const doctor = json(a, 'doctor');
assert.equal(doctor.valid, true);
// Agent protocol (bounded reads/writes + ledger replay).
const agent = (dir, payload) => {
  const r = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      cli,
      '--path',
      dir,
      'agent',
      payload.command,
    ],
    {
      input:
        payload.command === 'context'
          ? undefined
          : JSON.stringify(
              payload.command === 'apply'
                ? {
                    commit: payload.commit,
                    confirmed: payload.confirmed ?? true,
                  }
                : Object.fromEntries(
                    Object.entries(payload).filter(([k]) => k !== 'command'),
                  ),
            ),
      encoding: 'utf8',
      env,
    },
  );
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  return parsed;
};
const ctxRes = agent(a, { command: 'context' });
const previewRes = agent(a, {
  command: 'preview',
  workspace: ctxRes.workspace,
  items: [
    {
      op: 'add',
      text: 'agent-add',
      from: '2026-10-10T08:00:00Z',
      to: '2026-10-10T08:30:00Z',
    },
  ],
});
const applied = agent(a, { command: 'apply', commit: previewRes.commit });
assert.equal(applied.applied, true);
const replayed = agent(a, { command: 'apply', commit: previewRes.commit });
assert.equal(replayed.replayed, true);
const queryRes = agent(a, {
  command: 'query',
  workspace: ctxRes.workspace,
  collection: 'entries',
  from: '2026-10-10',
  to: '2026-10-10',
  include: ['entries'],
});
assert.ok(JSON.stringify(queryRes).includes('agent-add'));
console.log('ALL SHARED-CLI SMOKE CHECKS PASSED');
