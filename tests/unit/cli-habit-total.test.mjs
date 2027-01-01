import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliProgram, cliArgs } from '../fixtures/cli-command.mjs';

void test('setting a past habit total includes linked minutes on both sides of UTC midnight', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-total-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  function run(args, zone = 'UTC', expected = 0) {
    const r = spawnSync(
      cliProgram,
      [
        ...cliArgs,
        '--path',
        dir,
        '--lang',
        'en',
        '--json',
        '--timezone',
        zone,
        ...args,
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          LIFELOG_HOST_EPHEMERAL_VAULT: '1',
          LIFELOG_HOST_TRACE: '1',
        },
      },
    );
    assert.equal(r.status, expected, r.stderr);
    if (args[0] === 'habit' && args[1] === 'set') {
      assert.doesNotMatch(r.stderr, /workspace_(?:read|commit)\b/);
      assert.equal(
        (r.stderr.match(/workspace_record\b/g) || []).length,
        expected ? 0 : 1,
      );
    }
    if (expected) return;
    return JSON.parse(r.stdout);
  }
  run(['init']);
  const category = run(['category', 'add', 'practice']);
  const day = '2024-02-29';
  const habit = run([
    'habit',
    'add',
    'Focus',
    '--kind',
    'duration',
    '--target',
    '20',
    '--date',
    day,
    '--match',
    'category',
    '--match-id',
    category.id,
  ]);
  const during = (from, to, zone) =>
    run(
      [
        'add',
        '--from',
        from,
        '--to',
        to,
        '--text',
        'session',
        '--category',
        'practice',
      ],
      zone,
    );
  // The target date is 29 February in each entry's own time zone.
  during('2024-02-29T00:05', '2024-02-29T00:15', 'Pacific/Kiritimati');
  during('2024-02-29T23:40', '2024-03-01T00:05', 'America/Los_Angeles');
  const report = () =>
    run(['habit', 'report', habit.id, '--from', day, '--to', day])[0].total;
  const set = (amount, code = 0) =>
    run(
      ['habit', 'set', habit.id, '--amount', String(amount), '--date', day],
      'UTC',
      code,
    );
  assert.equal(report(), 30);
  const state = join(dir, '.timeflow-local', 'state.json');
  const before = await readFile(state, 'utf8');
  set(29, 2);
  assert.equal(await readFile(state, 'utf8'), before);
  assert.equal(report(), 30);
  const changes = set(36.5);
  assert.equal(changes.at(-1).after.amount, 6.5);
  assert.equal(report(), 36.5);
  set(30);
  assert.equal(report(), 30);
});
