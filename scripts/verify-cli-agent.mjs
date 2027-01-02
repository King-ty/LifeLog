// A synthetic protocol client with no saved credentials or user workspace.
// Each preview is reviewed by the other implementation before confirmation.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fromFiles } from '../lib/core.ts';
import { prepare, simulate } from '../legacy/cli/agent-changes.mjs';
import { queryResult, queryScope } from '../legacy/cli/agent-read.mjs';
import { digest } from '../legacy/cli/agent-protocol.mjs';
import { actions } from '../cli/agent-spec.mjs';

if (!process.argv[2]) throw Error('Expected a packaged CLI executable');
const binary = resolve(process.argv[2]);
const previous = process.argv[3] ? resolve(process.argv[3]) : undefined;
const referenceCommand = process.argv[4] ?? 'preview';
if (!['preview', 'apply'].includes(referenceCommand))
  throw Error('Expected preview or apply');
const root = await mkdtemp(join(tmpdir(), 'lifelog-agent-'));
const zone = 'America/New_York';
const checked = new Set();
function run(command, input, err) {
  const executable =
    previous && command[0] === 'agent' && command[1] === referenceCommand
      ? previous
      : binary;
  const result = spawnSync(
    executable,
    ['--path', root, '--lang', 'en', '--timezone', zone, '--json', ...command],
    {
      input: input === undefined ? '' : JSON.stringify(input),
      encoding: 'utf8',
      env: {
        ...process.env,
        LIFELOG_HOST_EPHEMERAL_VAULT: '1',
        LIFELOG_HOST_TRACE: '1',
      },
    },
  );
  assert.equal(result.status, err ? 1 : 0, result.stderr || result.stdout);
  const data = JSON.parse(result.stdout);
  if (command[0] === 'agent') {
    if (executable === binary) {
      assert.ok(
        result.stderr.includes('[lifelog-cli] native'),
        command[1] + '\n' + result.stderr,
      );
      assert.doesNotMatch(
        result.stderr,
        /workspace_(?:read|commit|write|index)\b|credential_read/,
      );
    }
    assert.doesNotMatch(
      result.stdout,
      /"(?:path|createdOnDeviceId|extensions|deviceId|remote|baseline)":/,
    );
    assert.equal(data.ok, !err);
    if (err) assert.equal(data.error.code, err);
    const count = result.stderr.match(/-> workspace_record\b/g)?.length ?? 0;
    assert.equal(
      count,
      command[1] === 'apply' && data.applied && !data.replayed ? 1 : 0,
    );
  }
  return data;
}
const meta = async () =>
  JSON.parse(
    await readFile(join(root, '.timeflow-local', 'state.json'), 'utf8'),
  );
async function fixture() {
  const files = {};
  const names = (await readdir(root, { recursive: true }))
    .map((k) => k.replaceAll('\\', '/'))
    .sort();
  for (const k of names)
    if (k.endsWith('.json') && !k.startsWith('.'))
      files[k] = await readFile(join(root, k), 'utf8');
  return { workspace: fromFiles(files), meta: await meta() };
}
try {
  run(['init']);
  run(['status']);
  const context = run(['agent', 'context']);
  const { workspace } = context;
  const agent = (cmd, data, err) => run(['agent', cmd], data, err);
  const apply = (commit, err) =>
    agent('apply', { confirmed: true, commit }, err);
  const query = (data) => agent('query', { workspace, ...data });
  const review = async (items) => {
    const source = await fixture();
    const preview = agent('preview', { workspace, items });
    assert.equal(preview.applied, false);
    assert.deepEqual(await meta(), source.meta);
    const { review, ...proposal } = preview.commit;
    const at = Date.parse(proposal.at);
    assert.deepEqual(prepare(items, zone, at).items, proposal.items);
    const reference = simulate(source, proposal);
    assert.equal(
      review,
      reference.review,
      'review must agree for ' + items[0].op,
    );
    assert.deepEqual(preview.overlaps, reference.overlaps);
    return preview.commit;
  };
  async function save(...items) {
    const commit = await review(items);
    agent('apply', { confirmed: false, commit }, 'invalid_request');
    const result = apply(commit);
    checked.add(items[0].op);
    assert.deepEqual(apply(commit), { ...result, replayed: true });
    const receipt = agent('receipt', {
      workspace,
      requestId: commit.requestId,
    });
    assert.deepEqual(receipt, { ...result, replayed: true });
    assert.equal((await meta()).agentReceipts.rows.at(-1).hash, digest(commit));
    return result.results[0];
  }
  const date = '2026-03-08';
  const categoryId = query({ collection: 'categories' }).records[0].id;
  const projectId = (await save({ op: 'project.add', text: 'Synthetic' })).id;
  const taskId = (
    await save({
      op: 'task.add',
      text: 'Read',
      date,
      projectId,
      categoryId,
      tags: ['A,B', '单个'],
    })
  ).id;
  const task = query({ collection: 'tasks', id: taskId }).record;
  const plan = {
    op: 'plan.add',
    text: 'Reading',
    taskId,
    from: date + 'T01:40',
    to: date + 'T03:10',
  };
  const planId = (await save(plan)).id;
  assert.equal((await review([plan])).items[0].taskId, taskId);
  await save({ op: 'note.add', date, text: '字面值 $ echo "$(example)"' });
  const habit = (await save({ op: 'habit.add', text: 'Walk', date })).id;
  const habitData = query({ collection: 'habits', id: habit }).record;
  await save({
    op: 'habit.check',
    id: habit,
    version: habitData.version,
    date,
  });
  const manual = {
    op: 'add',
    from: '2026-03-07T23:45:00.100-05:00',
    to: date + 'T03:15',
    text: 'Synthetic',
    taskId,
  };
  const first = await save(
    manual,
    { op: 'add', from: date + 'T01:20', to: date + 'T03:20', planId },
    { op: 'add', from: date + 'T01:40', to: date + 'T04:10', tags: ['A,B'] },
  );
  const { id, startedAt, endedAt, version } = query({ id: first.id }).record;
  const update = {
    op: 'edit',
    id,
    startedAt,
    endedAt,
    version,
    text: 'Revised',
  };
  const stale = await review([update]);
  await save(update);
  apply(stale, 'stale');
  const linked = await review([manual]);
  await save({ op: 'task.done', id: taskId, version: task.version });
  apply(linked, 'stale');
  const ask = {
    workspace,
    from: '2026-03-07',
    to: date,
    include: ['entries', 'daily', 'gaps', 'overlaps'],
  };
  const now = Date.now();
  const reference = queryResult(
    await fixture(),
    ask,
    queryScope(ask, zone, now).period,
    zone,
    now,
  );
  assert.deepEqual(query(ask), {
    ...reference,
    timeZone: zone,
    ok: true,
    protocol: 1,
  });
  const timer = await save({ op: 'start', text: 'First' });
  const live = agent('context').running[0];
  const switched = await save({
    op: 'switch',
    id: timer.id,
    version: live.version,
    short: 'keep',
    text: 'Second',
  });
  const next = agent('context').running[0];
  assert.equal(switched.id, next.id);
  await save({ op: 'stop', id: next.id, version: next.version, short: 'keep' });
  assert.equal(agent('context').running.length, 0);
  assert.deepEqual(checked, new Set(actions));
  console.log(
    'Native protocol validated all ' +
      checked.size +
      ' actions, review hashes and receipts',
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
