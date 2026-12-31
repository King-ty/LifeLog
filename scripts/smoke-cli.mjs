import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
if (!process.argv[2])
  throw new Error('Usage: node scripts/smoke-cli.mjs PATH_TO_EXECUTABLE');
const executable = resolve(process.argv[2]);
const scratch = await mkdtemp(join(tmpdir(), 'timeflow-compiled-cli-'));
const a = join(scratch, '中文 path A'),
  b = join(scratch, '中文 path B');
function run(path, ...args) {
  const result = spawnSync(executable, ['--path', path, ...args, '--json'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim() ? JSON.parse(result.stdout) : null;
}
function agent(command, data) {
  const r = spawnSync(
    executable,
    ['agent', command, '--path', a, '--timezone', 'Asia/Shanghai'],
    {
      encoding: 'utf8',
      input: data && JSON.stringify(data),
    },
  );
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const result = JSON.parse(r.stdout);
  assert.equal(result.protocol, 1);
  assert.equal(result.ok, true);
  return result;
}
try {
  run(a, 'init');
  const entry = run(
    a,
    'add',
    '--from',
    '2026-01-01T09:00:00Z',
    '--to',
    '2026-01-01T10:30:00Z',
    '--text',
    '原生 CLI 归档',
  );
  assert.equal(
    run(a, 'report', '--date', '2026-01-01', '--timezone', 'UTC').totalMs,
    90 * 60000,
  );
  const backup = join(scratch, '备份.zip');
  run(a, 'export', '--format', 'zip', '--output', backup);
  assert.ok(!(await readFile(backup, 'latin1')).includes('token'));
  run(b, 'init');
  const restoreArgs = ['import', backup, '--replace'];
  for (const extra of [[], ['--preveiw']]) {
    const rejected = spawnSync(
      executable,
      ['--path', b, ...restoreArgs, ...extra],
      { encoding: 'utf8' },
    );
    assert.equal(rejected.status, 2, rejected.stderr);
    assert.deepEqual(run(b, 'list'), []);
  }
  const preview = run(b, ...restoreArgs, '--preview');
  assert.equal(preview.preview, true);
  run(b, ...restoreArgs, '--expect-review', preview.version);
  assert.equal(run(b, 'list')[0].id, entry.id);
  const remote = join(scratch, 'remote.git');
  const git = spawnSync('git', ['init', '--bare', remote], {
    encoding: 'utf8',
  });
  assert.equal(git.status, 0, git.stderr);
  run(a, 'remote', 'set', remote);
  run(a, 'sync', '--yes');
  run(b, 'remote', 'set', remote);
  run(b, 'sync', '--yes');
  run(a, 'edit', entry.id, '--text', '同步后的中文记录');
  run(a, 'sync', '--yes');
  run(b, 'sync', '--yes');
  assert.equal(run(b, 'list')[0].description, '同步后的中文记录');
  const { workspace } = agent('context');
  const text = '读书 "Review" -- $(literal) & 🏷';
  const { commit } = agent('preview', {
    workspace,
    items: [
      { op: 'add', from: '2026-01-02T23:40', to: '2026-01-03T00:20', text },
    ],
  });
  assert.equal(agent('query', { workspace, from: '2026-01-02' }).count, 0);
  const { results } = agent('apply', { confirmed: true, commit });
  assert.equal(agent('apply', { confirmed: true, commit }).replayed, true);
  assert.equal(
    agent('query', { workspace, id: results[0].id }).record.text,
    text,
  );
  assert.equal(
    agent('query', { workspace, from: '2026-01-03' }).coveredMs,
    1200000,
  );
  run(a, 'sync', '--yes');
  run(b, 'sync', '--yes');
  assert.equal(run(b, 'list').filter((r) => r.id === results[0].id).length, 1);
  assert.deepEqual(
    agent('receipt', { workspace, requestId: commit.requestId }).results,
    results,
  );
  run(a, 'doctor');
  run(b, 'doctor');
  console.log(
    'Compiled CLI passed Unicode paths, recording, analysis, restore, agent retries and two-client Git sync.',
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
