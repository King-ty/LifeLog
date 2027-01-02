// Exercise the packaged error channel. Rejected requests must not start a
// second writer, echo untrusted values or query real credentials.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { nativeWorkspace } from './fixtures/native-workspace.mjs';

const binary = resolve(process.argv[2]);
const test = await nativeWorkspace(binary);
const env = {
  ...process.env,
  LIFELOG_HOST_EPHEMERAL_VAULT: '1',
  LIFELOG_HOST_TRACE: '1',
};
const marker = 'not-a-real-setting';
function refusal(result, code) {
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /\[lifelog-cli\] native/);
  assert.doesNotMatch(
    result.stderr,
    /credential_|workspace_(?:record|commit)\b|-> git_/,
  );
  assert(!result.stderr.includes(marker));
  assert(!result.stderr.includes(test.root));
  const reply = JSON.parse(result.stderr.trim().split('\n').at(-1));
  assert.equal(reply.code, code);
  assert(reply.error.length > 0);
  return reply.error;
}

async function delayedLease() {
  // Hold a real lock across more than one short host wait. No fixed process
  // start delay. Begin the hold interval when the child reaches the lease.
  const path = join(test.path, '.timeflow-local', 'sync.lock');
  await mkdir(path);
  await writeFile(join(path, 'pid'), String(process.pid));
  const child = spawn(
    binary,
    ['--path', test.path, '--json', 'agent', 'context'],
    { env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let trace = '',
    output = '';
  const done = new Promise((yes, no) => {
    child.once('error', no);
    child.once('close', yes);
  });
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  const started = new Promise((resolveStart) => {
    child.stderr.on('data', (chunk) => {
      trace += chunk;
      if (trace.includes('-> sync_acquire')) resolveStart(true);
    });
  });
  try {
    assert.equal(await Promise.race([started, done]), true);
    await wait(480);
    await rm(path, { recursive: true, force: true });
    assert.equal(await done, 0);
    assert.equal(JSON.parse(output).ok, true);
    assert.match(trace, /\[lifelog-cli\] native/);
    assert.equal((trace.match(/-> sync_release/g) || []).length, 1);
    assert.doesNotMatch(trace, /workspace_(?:commit|record)\b/);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
}

try {
  refusal(test.run('list'), 'cli.uninitialized');
  test.call('init');
  const project = test.call('project', 'add', 'Studio');
  const task = test.call('task', 'add', 'Studio work');
  const period = ['--from', '2026-02-01T09:00', '--to', '2026-02-01T10:00'];
  test.call('plan', 'add', 'Studio', ...period);
  const before = await test.state();
  assert.match(
    refusal(test.run('project', 'edit', project.id, '--weekly-budget', '-1')),
    /budget/i,
  );
  assert.match(
    refusal(
      test.run(
        'task',
        'edit',
        task.id,
        '--remind',
        '1',
        '--remind-at',
        '2026-02-01T08:00',
      ),
    ),
    /reminder/i,
  );
  assert.match(
    refusal(test.run('plan', 'add', 'Second plan', ...period)),
    /--allow-overlap/,
  );
  /** @type {Array<[string[], string?]>} */
  const cases = [
    [['note', 'add']],
    [['init']],
    [[marker]],
    [['list', '--date', '2026-02-30']],
    [['report', '--date', '2026-02-30']],
    [['search']],
    [['search', 'x', '--type', marker]],
    [['search', 'x', '--limit', 'bad']],
    [['search', 'x', '--offset', '-1']],
    [['task', 'start', marker]],
    [
      [
        'plan',
        'add',
        'example',
        '--from',
        '2026-02-02T03:00',
        '--to',
        '2026-02-02T02:00',
      ],
    ],
    [['note', 'add', '--text', '  ']],
    [['project', 'edit', marker, '--weekly-budget', '-1']],
    [['task', 'add']],
    [['habit', marker]],
    [['backup', marker]],
    [['remote', marker]],
    [['conflicts', marker]],
    [['category', 'list']],
    [['stop']],
    [['add']],
    [['convert-backup', marker], 'file.compactUsage'],
    [['import'], 'cli.invalidOption'],
    [['backup', 'restore'], 'cli.invalidOption'],
    [['start', '--path', marker], 'cli.invalidOption'],
    [
      ['list', '--date', '2026-02-01', '--date', '2026-02-01'],
      'cli.invalidOption',
    ],
    [['export', '--output'], 'cli.invalidOption'],
    [['cache', marker], 'cache.usage'],
    [['migrate-paths'], 'sync.unsupportedEndpoint'],
  ];
  for (const [args, code] of cases) {
    const en = refusal(test.invoke('en', ...args), code);
    const zh = refusal(test.invoke('zh-CN', ...args), code);
    assert.match(zh, /\p{Script=Han}/u);
    assert.doesNotMatch(en, /\p{Script=Han}/u);
    assert.notEqual(en, zh);
  }
  const invoke = (...args) =>
    spawnSync(binary, args, { cwd: test.root, env, encoding: 'utf8' });
  refusal(
    invoke(
      '--path',
      test.path,
      'list',
      '--lang',
      'en',
      '--date',
      '2026-05-01',
      '--timezone',
      marker,
    ),
  );
  refusal(invoke('init', '--path'), 'cli.invalidOption');
  for (const args of [
    ['agent', marker],
    ['agent', 'context', '--json'],
  ]) {
    const result = test.run(...args);
    assert.equal(result.status, 1);
    const response = JSON.parse(result.stdout);
    assert.deepEqual(
      [response.protocol, response.ok, response.error.code],
      [1, false, 'invalid_request'],
    );
    assert.doesNotMatch(result.stderr, /-> /);
  }
  assert.equal(await test.state(), before);
  await delayedLease();
  assert.equal(await test.state(), before);
  console.log(
    'Checked localized failures, private inputs, agent schema, lease contention and unchanged state.',
  );
} finally {
  await test.close();
}
