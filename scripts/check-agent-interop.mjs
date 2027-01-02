// Shared desktop Rust store plus two CLI clients and a disposable local Git remote.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, realpathSync, readFileSync } from 'node:fs';
import { tmpdir, devNull } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import {
  cliProgram,
  cliArgs,
  cliMode,
} from '../tests/fixtures/cli-command.mjs';
import { createNativeStore } from '../lib/platform/native-store.ts';
import { dateKey, shiftDate, updateEntry, report } from '../lib/core.ts';

assert.equal(process.argv.length, 2);
const zone = 'Asia/Shanghai';
const date = shiftDate(dateKey(Date.now(), zone), -2),
  tomorrow = shiftDate(date, 1);
const scratch = mkdtempSync(join(tmpdir(), 'lifelog-agent-'));
const driver = resolve(
  'work/recording-sync-target/release/examples/recording_sync',
);
const proc = spawn(driver, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const done = once(proc, 'exit');
const reader = createInterface({ input: proc.stdout, crlfDelay: Infinity })[
  Symbol.asyncIterator
]();
globalThis.window = new EventTarget();
const env = {
  ...process.env,
  LIFELOG_HOST_EPHEMERAL_VAULT: '1',
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
};
delete env.LIFELOG_SYNC_TOKEN;
const git = (...args) =>
  execFileSync('git', args, {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const counts = {};
async function invoke(command, args = {}) {
  counts[command] = (counts[command] || 0) + 1;
  proc.stdin.write(JSON.stringify({ command, args }) + '\n');
  const { value } = await reader.next();
  const result = JSON.parse(value);
  assert.ok(!('Err' in result), result.Err);
  return result.Ok;
}
function cli(root, args, input, status = 0) {
  const result = spawnSync(
    cliProgram,
    [
      ...cliArgs,
      ...args,
      '--json',
      '--path',
      root,
      '--timezone',
      zone,
      '--lang',
      'en',
    ],
    { env, encoding: 'utf8', input: JSON.stringify(input) },
  );
  assert.equal(result.status, status, result.stderr);
  return result.stdout.trim() ? JSON.parse(result.stdout) : null;
}
try {
  console.log('CLI mode:', cliMode);
  const blank = await invoke('workspace_read');
  const a = blank.path,
    b = join(scratch, 'second'),
    remote = join(scratch, 'repo.git');
  assert.equal(realpathSync(join(a, '..')), realpathSync(tmpdir()));
  assert.deepEqual(blank.files, {});
  const desktop = createNativeStore(invoke, true);
  await desktop.read();
  const agent = (cmd, input, status) => cli(a, ['agent', cmd], input, status);
  const { workspace } = agent('context');
  const query = (input) => agent('query', { workspace, ...input });
  const preview = (item) =>
    agent('preview', { workspace, items: [item] }).commit;
  const apply = (commit, status) =>
    agent('apply', { commit, confirmed: true }, status);
  const commit = preview({
    op: 'add',
    from: date + 'T23:40',
    to: tomorrow + 'T00:20',
    text: 'Reading',
  });
  const id = apply(commit).results[0].id;
  const initial = await desktop.readView();
  for (const d of [date, tomorrow])
    assert.equal(report(initial.workspace, d, d, zone).totalMs, 1200000);
  const { version, startedAt, endedAt } = query({ id }).record;
  const edit = preview({
    op: 'edit',
    id,
    version,
    startedAt,
    endedAt,
    text: 'stale',
  });
  await desktop.record(
    initial,
    (s) => updateEntry(s.workspace, id, { description: 'Desk edit' }),
    false,
    { ids: [id] },
  );
  assert.equal(apply(edit, 1).error.code, 'stale');
  assert.equal(query({ id }).record.text, 'Desk edit');
  assert.ok(apply(commit).replayed);
  assert.equal(counts.workspace_index_page ?? 0, 0);
  await desktop.transact((s) => {
    s.workspace.preferences.timezoneMode = 'fixed';
    s.workspace.preferences.fixedTimeZone = zone;
  });
  assert.ok(apply(commit).replayed);
  console.log(
    'PASS Native app read, per-day report, edit, stale preview, shared index and receipt after full transaction',
  );
  git('init', '--bare', remote);
  cli(a, ['remote', 'set', remote]);
  cli(a, ['sync', '--yes']);
  cli(b, ['init']);
  cli(b, ['remote', 'set', remote]);
  cli(b, ['sync', '--yes']);
  const peer = cli(b, ['agent', 'context']);
  assert.notEqual(peer.workspace, workspace);
  assert.equal(
    cli(b, ['agent', 'apply'], { commit, confirmed: true }, 1).error.code,
    'wrong_workspace',
  );
  const other = apply(
    preview({
      op: 'add',
      from: date + 'T18:00',
      to: date + 'T18:30',
      text: 'Second row',
      tags: ['Walk'],
    }),
  ).results[0];
  apply(preview({ op: 'note.add', date, text: 'Demo note' }));
  cli(b, ['edit', id, '--text', 'Peer']);
  cli(a, ['sync', '--yes']);
  cli(b, ['sync', '--yes']);
  cli(a, ['sync', '--yes']);
  const both = cli(b, ['list']);
  assert.equal(both.length, 2);
  assert.equal(both.find((x) => x.id === other.id).description, 'Second row');
  assert.equal(query({ id }).record.text, 'Peer');
  assert.equal(
    cli(b, ['agent', 'query'], {
      collection: 'notes',
      workspace: peer.workspace,
      from: date,
    }).records[0].text,
    'Demo note',
  );
  assert.equal(
    cli(b, ['agent', 'query'], { workspace: peer.workspace, from: tomorrow })
      .coveredMs,
    1200000,
  );
  const tracked = git(
    '--git-dir',
    remote,
    'ls-tree',
    '-r',
    '--name-only',
    'main',
  )
    .trim()
    .split('\n');
  assert.equal(tracked.filter((path) => path.startsWith('entries/')).length, 1);
  assert.ok(!tracked.some((path) => path.includes('.timeflow-local')));
  for (const path of tracked) {
    const raw = git('--git-dir', remote, 'show', 'main:' + path);
    assert.ok(
      !raw.includes(commit.requestId) && !raw.includes('agentReceipts'),
    );
  }
  const backup = join(scratch, 'export.zip');
  cli(a, ['export', '--format', 'zip', '--output', backup]);
  {
    const { readArchive } = await import('../lib/archive-backup.ts');
    const parsed = await readArchive(new Blob([readFileSync(backup)]));
    assert.ok(!JSON.stringify(parsed).includes('agentReceipts'));
  }
  console.log(
    'PASS Offline Git peer, stable IDs, independent same-day changes, notes, one remote day and local-only receipts',
  );
  const current = query({ id }).record;
  apply(
    preview({
      op: 'edit',
      id,
      version: current.version,
      startedAt,
      endedAt,
      text: 'Agent edit',
    }),
  );
  cli(b, ['edit', id, '--text', 'Peer edit']);
  cli(a, ['sync', '--yes']);
  cli(b, ['sync', '--yes'], undefined, 6);
  const conflicts = cli(b, ['conflicts', 'list']);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].remote.description, 'Agent edit');
  assert.equal(conflicts[0].local.description, 'Peer edit');
  assert.equal(
    agent('receipt', { workspace, requestId: commit.requestId }).results[0].id,
    id,
  );
  assert.equal(cli(a, ['list']).length, 2);
  console.log(
    'PASS Both conflict candidates preserved, original request verifiable, no duplicate',
  );
} finally {
  proc.stdin.end();
  rmSync(scratch, { recursive: true, force: true });
  await done;
}
