import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  existsSync,
  rmSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliProgram, cliArgs } from '../fixtures/cli-command.mjs';
import { execFile, spawnSync } from 'node:child_process';

const add = {
  op: 'add',
  from: '2024-01-01T23:40',
  to: '2024-01-02T00:20',
  text: '读书 📚 "Read" --path $(literal)',
};
const start = { op: 'start', text: 'Focus' };
const address = ({ id, version }) => ({ id, version });
function edit(row, patch) {
  return {
    op: 'edit',
    ...address(row),
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    ...patch,
  };
}
function fixture(t, zone = 'Asia/Shanghai', init = true) {
  const temp = mkdtempSync(join(tmpdir(), 'timeflow CLI '));
  t.after(() => rmSync(temp, { force: true, recursive: true }));
  const dir = join(temp, '记录 data');
  const path = (...items) => join(dir, ...items);
  const state = path('.timeflow-local', 'state.json');
  const args = (cmd) => [
    ...cliArgs,
    ...cmd,
    '--path',
    dir,
    '--lang',
    'en',
    '--timezone',
    zone,
    '--json',
  ];
  function run(cmd, input, code) {
    const r = spawnSync(cliProgram, args(cmd), {
      encoding: 'utf8',
      input: typeof input === 'string' ? input : JSON.stringify(input),
    });
    assert.equal(r.status, code ? 1 : 0, r.stderr || r.stdout);
    const data = JSON.parse(r.stdout);
    if (cmd[0] === 'agent') {
      assert.equal(data.ok, !code);
      assert.equal(data.protocol, 1);
      if (code) assert.ok(!Object.hasOwn(data, 'applied'));
      else if (cmd[1] === 'preview') assert.equal(data.applied, false);
      else if (['apply', 'receipt'].includes(cmd[1]))
        assert.equal(data.applied, true);
      if (code) {
        assert.equal(data.error.code, code);
        assert.ok(data.error.action);
      }
      assert.ok(!r.stdout.includes('timeflow CLI '));
      assert.doesNotMatch(
        r.stdout,
        /"(?:deviceId|createdOnDeviceId|remote|path|baseline|extensions|linkedRemoteKey)":/,
      );
    }
    return data;
  }
  const legacy = (...cmd) => run(cmd);
  if (init) legacy('init');
  const agent = (command, ...args) => run(['agent', command], ...args);
  const context = () => agent('context');
  const workspace = init ? context().workspace : null;
  const query = (input, code) => agent('query', { workspace, ...input }, code);
  const preview = (items, code) => agent('preview', { workspace, items }, code);
  const apply = (commit, code) =>
    agent('apply', { commit, confirmed: true }, code);
  const save = (...items) => apply(preview(items).commit).results[0];
  function concurrent(commit) {
    return new Promise((resolve, reject) => {
      const proc = execFile(cliProgram, args(['agent', 'apply']), (err, out) =>
        err ? reject(err) : resolve(JSON.parse(out)),
      );
      proc.stdin.end(JSON.stringify({ commit, confirmed: true }));
    });
  }
  return {
    dir,
    path,
    state,
    legacy,
    agent,
    workspace,
    context,
    query,
    preview,
    apply,
    save,
    concurrent,
  };
}

void test('Agent capability discovery and failures cannot initialize a missing workspace or echo input', (t) => {
  const f = fixture(t, 'UTC', false);
  const help = f.agent('help');
  assert.ok(help.commands.includes('receipt'));
  assert.match(help.usage, /applied=false.*applied=true/);
  f.agent('context', undefined, 'uninitialized');
  f.agent('preview', '{broken', 'invalid_request');
  f.agent('query', {}, 'invalid_request');
  assert.equal(existsSync(f.dir), false);
});

void test('Preview and cancellation are read-only. Midnight is split in reports, never on disk', (t) => {
  const f = fixture(t);
  const before = readFileSync(f.state);
  const { commit, overlaps, localTimes } = f.preview([add]);
  assert.deepEqual(localTimes, [
    {
      from: '2024-01-01T23:40:00+08:00',
      to: '2024-01-02T00:20:00+08:00',
      durationMs: 2400000,
    },
  ]);
  assert.equal(commit.items[0].from, '2024-01-01T15:40:00.000Z');
  assert.ok(!Object.hasOwn(commit, 'localTimes'));
  assert.deepEqual(overlaps, []);
  assert.equal(f.query({ from: '2024-01-01' }).count, 0);
  for (const confirmed of [undefined, false, 'true'])
    f.agent('apply', { commit, confirmed }, 'invalid_request');
  f.apply({ ...commit, workspace: 'another-workspace' }, 'wrong_workspace');
  f.apply(
    { ...commit, items: [{ ...commit.items[0], text: 'different' }] },
    'stale',
  );
  assert.deepEqual(readFileSync(f.state), before);
  const { results } = f.apply(commit);
  const record = f.query({ id: results[0].id }).record;
  assert.equal(record.text, add.text);
  assert.equal(
    f.query({ id: record.id, startedAt: record.startedAt }).record.id,
    record.id,
  );
  const totals = f.query({
    from: '2024-01-01',
    to: '2024-01-02',
    include: ['daily', 'entries', 'gaps'],
  });
  assert.equal(totals.entries.length, 1);
  assert.equal(totals.coveredMs, 2400000);
  assert.deepEqual(
    totals.daily.map((d) => d.totalMs),
    [1200000, 1200000],
  );
  assert.equal(totals.gaps.length, 2);
  assert.deepEqual(readdirSync(f.path('entries', '2024', '01')), ['01.json']);
  const status = f.legacy('status');
  assert.equal(status.entryCount, 1);
  assert.ok(status.path && 'dirty' in status);
});

void test('Two processes applying the same request receive the original IDs, including after a lost response', async (t) => {
  const f = fixture(t);
  const second = { ...add, from: '2010-02-01T00:30', to: '2010-02-01T01:00' };
  const { commit } = f.preview([add, second]);
  const lookup = { workspace: f.workspace, requestId: commit.requestId };
  f.agent('receipt', lookup, 'unknown_result');
  const replies = await Promise.all([
    f.concurrent(commit),
    f.concurrent(commit),
  ]);
  assert.deepEqual(
    replies.map((r) => r.replayed).sort((a, b) => Number(a) - Number(b)),
    [false, true],
  );
  assert.deepEqual(replies[0].results, replies[1].results);
  const saved = f.agent('receipt', lookup);
  assert.deepEqual(saved.results, replies[0].results);
  f.legacy('edit', saved.results[0].id, '--text', 'elsewhere');
  assert.deepEqual(f.apply(commit).results, saved.results);
  assert.equal(f.legacy('list').length, 2);
  f.apply({ ...commit, items: commit.items.slice(1) }, 'stale');
  assert.ok(
    !JSON.stringify(JSON.parse(readFileSync(f.state)).agentReceipts).includes(
      '读书',
    ),
  );
});

void test('Shared-backend commits are crash-consistent and replay atomically after interruption', async (t) => {
  const f = fixture(t, 'UTC');
  const { commit } = f.preview([
    add,
    { ...add, from: '2023-01-01T00:05', to: '2023-01-01T00:20' },
  ]);
  // Legacy Node-store rename injection cannot observe the shared Rust host; kill
  // the CLI process mid-apply instead (sidecar included) and assert atomicity:
  // records + receipt are either both visible (replay) or neither (re-apply).
  const { spawn } = await import('node:child_process');
  const child = spawn(
    cliProgram,
    [
      ...cliArgs,
      'agent',
      'apply',
      '--path',
      f.dir,
      '--lang',
      'en',
      '--timezone',
      'UTC',
      '--json',
    ],
    {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, LIFELOG_HOST_EPHEMERAL_VAULT: '1' },
    },
  );
  child.stdin.end(JSON.stringify({ commit, confirmed: true }));
  const earlyExit = new Promise((res) => child.once('exit', res));
  setTimeout(() => child.kill('SIGKILL'), 20).unref();
  await earlyExit;
  child.kill('SIGKILL');
  const applied = f.apply(commit);
  assert.equal(applied.applied, true);
  assert.equal(f.apply(commit).replayed, true);
  const rows = f.legacy('list');
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((r) => r.id).sort(),
    applied.results.map((r) => r.id).sort(),
  );
  assert.equal(
    existsSync(f.path('.timeflow-local', 'transaction.json')),
    false,
  );
  assert.equal(f.legacy('doctor').valid, true);
});
void test('Overlapping rows and linked records are versioned. Unrelated edits do not cancel a review', (t) => {
  const f = fixture(t);
  const all = f.preview([add, { ...add, text: 'parallel' }]);
  assert.deepEqual(all.overlaps, [{ item: 1, otherItem: 0 }]);
  const one = f.preview([add]);
  const unrelated = f.save({
    ...add,
    from: '2024-01-01T10:00',
    to: '2024-01-01T11:00',
  });
  const id = f.apply(one.commit).results[0].id;
  f.apply(all.commit, 'stale');
  const again = f.preview([add]);
  assert.equal(again.overlaps[0].id, id);
  const original = f.query({ id }).record;
  const correction = f.preview([edit(original, { to: '2024-01-02T01:00' })]);
  f.legacy('edit', id, '--text', 'revised by another client');
  f.apply(correction.commit, 'stale');
  f.apply(again.commit, 'stale');
  f.preview([edit(original, { text: 'overwritten' })], 'stale');
  const updated = f.query({ id }).record;
  assert.equal(updated.text, 'revised by another client');
  f.save(edit(updated, { from: '2024-01-02T08:30', to: '2024-01-02T09:30' }));
  assert.equal(f.query({ id }).record.id, id);
  assert.equal(f.query({ id: unrelated.id }).record.text, add.text);
  const oneMore = f.save(add);
  const another = f.save(add);
  assert.notEqual(oneMore.id, another.id);
  const summary = f.query({
    from: '2024-01-02',
    include: ['overlaps', 'daily'],
    search: 'Read',
  });
  assert.deepEqual(
    [
      summary.totalMs,
      summary.coveredMs,
      summary.overlapMs,
      summary.overlaps[0].ms,
    ],
    [2400000, 1200000, 1200000, 1200000],
  );
});

void test('Nonexistent and ambiguous wall times need correction. Offset-qualified instants preserve DST', (t) => {
  const f = fixture(t, 'America/Los_Angeles');
  for (const from of [
    '2024-03-10T02:30',
    '2024-11-03T01:30',
    '2024-02-31T00:00Z',
    'bad',
  ])
    f.preview([{ ...add, from, to: '2024-11-04T03:00' }], 'invalid_time');
  const repeated = {
    ...add,
    from: '2024-11-03T01:30:00-07:00',
    to: '2024-11-03T01:30:00-08:00',
  };
  const { commit, localTimes } = f.preview([repeated]);
  assert.deepEqual(localTimes, [
    { from: repeated.from, to: repeated.to, durationMs: 3600000 },
  ]);
  f.apply(commit);
  const fall = f.query({ from: '2024-11-03', include: ['gaps'] });
  assert.equal(fall.totalMs, 3600000);
  assert.equal(
    fall.gaps.reduce((n, g) => n + g.ms, 0),
    24 * 3600000,
  );
  assert.equal(f.query({ from: '2024-03-10' }).unrecordedMs, 23 * 3600000);
});

void test('Local preview preserves UTC, fractional seconds and non-hour offsets', (t) => {
  const from = '2024-01-01T23:45:10.050Z';
  const to = '2024-01-01T23:50:10.200Z';
  for (const [zone, display] of [
    ['UTC', '2024-01-01T23:45:10.050+00:00'],
    ['Asia/Kathmandu', '2024-01-02T05:30:10.050+05:45'],
  ]) {
    const f = fixture(t, zone);
    const {
      localTimes: [preview],
    } = f.preview([{ ...add, from, to }]);
    assert.equal(preview.from, display);
    assert.equal(Date.parse(preview.to), Date.parse(to));
    assert.equal(preview.durationMs, 300150);
  }
});

void test('Explicit parallel start, switch and scoped short stops preserve other timers', (t) => {
  const f = fixture(t);
  const first = f.save(start);
  f.preview([start], 'running');
  const second = f.save({ ...start, parallel: true });
  f.preview([{ op: 'stop' }], 'ambiguous');
  const row = f.context().running.find((e) => e.id === first.id);
  f.preview([{ op: 'stop', ...address(row) }], 'short_timer');
  const third = f.save({
    op: 'switch',
    ...address(row),
    short: 'keep',
    text: 'switched',
  });
  assert.equal(third.stoppedId, first.id);
  const active = f.context().running;
  assert.deepEqual(
    active.map((r) => r.id).sort((a, b) => a.localeCompare(b)),
    [second.id, third.id].sort((a, b) => a.localeCompare(b)),
  );
  const selected = active.find((e) => e.id === third.id);
  f.save({ op: 'stop', ...address(selected), short: 'discard' });
  assert.equal(f.context().running[0].id, second.id);
  const { commit } = f.preview([{ op: 'stop', short: 'keep' }]);
  f.save({ ...start, parallel: true });
  f.apply(commit, 'stale');
  assert.equal(f.context().running.length, 2);
});

void test('A receipt outside the local window blocks stale delivery even when dates have changed', (t) => {
  const f = fixture(t);
  const { commit } = f.preview([add]);
  const ledger = JSON.parse(readFileSync(f.state, 'utf8'));
  ledger.agentReceipts = { sequence: f.agent('help').receiptWindow, rows: [] };
  writeFileSync(f.state, JSON.stringify(ledger));
  f.apply(commit, 'expired');
  assert.equal(f.legacy('list').length, 0);
});

void test('Only selected dates are required, including a multi-year backfill and linked task', (t) => {
  const f = fixture(t, 'UTC');
  const hidden = { ...add, from: '2016-02-02T01:00', to: '2016-02-02T01:45' };
  f.save(hidden);
  const task = f.save({ op: 'task.add', text: 'Read', date: '2024-01-01' });
  const first = {
    ...add,
    from: '2010-01-01T02:00',
    to: '2010-01-01T03:00',
    taskId: task.id,
  };
  const file = f.path('entries', '2016', '02', '02.json');
  const before = readFileSync(file);
  // Keep the directory stamp unchanged. Any attempt to parse the cold day fails.
  writeFileSync(file, '{');
  const { commit } = f.preview([first, add]);
  f.apply(commit);
  const entry = f.query({ from: '2010-01-01', include: ['entries'] })
    .entries[0];
  assert.equal(entry.taskId, task.id);
  f.save(edit(entry, { text: 'Revised' }));
  const running = f.save(start);
  assert.equal(f.context().running[0].id, running.id);
  f.save({ op: 'stop', short: 'keep' });
  assert.equal(readFileSync(file, 'utf8'), '{');
  writeFileSync(file, before);
  assert.equal(f.legacy('doctor').valid, true);
});

void test('Versioned references, projects, schedules, notes and habit check-ins share the file transaction', (t) => {
  const f = fixture(t);
  const date = '2024-01-01';
  const category = f.query({ collection: 'categories' }).records[0];
  const project = f.save({ op: 'project.add', text: 'Research' });
  const plan = f.save({
    op: 'plan.add',
    text: 'Meeting',
    from: date + 'T10:00',
    to: date + 'T11:00',
    projectId: project.id,
  });
  assert.equal(
    f.query({ collection: 'plans', from: date }).records[0].id,
    plan.id,
  );
  assert.equal(
    f.preview([
      {
        op: 'plan.add',
        text: 'Overlap',
        from: date + 'T10:30',
        to: date + 'T11:30',
      },
    ]).overlaps[0].id,
    plan.id,
  );
  const task = f.save({
    op: 'task.add',
    text: 'Review',
    date,
    categoryId: category.id,
    tags: ['Work'],
    projectId: project.id,
  });
  const linked = f.preview([{ ...add, taskId: task.id }]);
  const row = f.query({ collection: 'tasks', id: task.id }).record;
  f.save({ op: 'task.done', ...address(row) });
  f.apply(linked.commit, 'stale');
  const note = f.save({
    op: 'note.add',
    date,
    text: '--help\n"Do not execute" | $env:VALUE',
  });
  assert.equal(
    f.query({ collection: 'notes', from: date }).records[0].id,
    note.id,
  );
  const habit = f.save({ op: 'habit.add', date, text: 'Walk' });
  const habitRow = f.query({ collection: 'habits', id: habit.id }).record;
  const check = { op: 'habit.check', date, ...address(habitRow) };
  const outdated = f.preview([check]);
  const log = f.save(check);
  f.apply(outdated.commit, 'stale');
  assert.equal(
    f.query({ collection: 'habitLogs', from: date }).records[0].id,
    log.id,
  );
  const entry = f.save({
    ...add,
    categoryId: category.id,
    tags: ['Work'],
    projectId: project.id,
  });
  const stored = f.query({ id: entry.id }).record;
  assert.equal(stored.categoryId, category.id);
  assert.equal(stored.projectId, project.id);
  assert.deepEqual(stored.tagIds, [
    f.query({ collection: 'tags', search: 'Work' }).records[0].id,
  ]);
  assert.equal(f.legacy('doctor').valid, true);
});

void test('Active conflicts, malformed proposals and implicit changes of workspace are rejected', (t) => {
  const f = fixture(t);
  for (const bad of [
    { ...add, unexpected: true },
    { ...add, tags: [''] },
    { op: 'delete' },
    null,
  ])
    f.preview([bad], 'invalid_request');
  f.query({ search: 'subset', include: ['gaps'] }, 'invalid_request');
  f.preview([add, start], 'invalid_request');
  const row = f.save(add);
  const original = f.query({ id: row.id }).record;
  const { commit } = f.preview([edit(original, { text: 'new' })]);
  const meta = JSON.parse(readFileSync(f.state, 'utf8'));
  meta.conflicts = [{ collection: 'entries', entityId: row.id }];
  writeFileSync(f.state, JSON.stringify(meta));
  f.apply(commit, 'conflict');
  f.query({ id: row.id }, 'conflict');
  assert.equal(f.query({ from: '2024-01-01' }).excludedCount, 1);
  const other = fixture(t);
  other.apply(commit, 'wrong_workspace');
  assert.equal(other.legacy('list').length, 0);
});

void test('An agent can insert into a new UTC day in a nonempty month and move it without losing siblings', (t) => {
  const f = fixture(t, 'Pacific/Kiritimati');
  const first = f.save({
    ...add,
    from: '2024-01-02T06:00',
    to: '2024-01-02T06:15',
  });
  const day = (n) => f.path('entries', '2024', '01', n + '.json');
  const sibling = readFileSync(day('01'));
  const { commit } = f.preview([
    { ...add, from: '2024-01-03T06:00', to: '2024-01-03T06:30' },
  ]);
  assert(!existsSync(day('02')));
  const {
    results: [saved],
  } = f.apply(commit);
  assert.equal(JSON.parse(readFileSync(day('02'), 'utf8'))[0].id, saved.id);
  assert.equal(f.apply(commit).replayed, true);
  const original = f.query({ id: saved.id }).record;
  const edited = f.save(
    edit(original, { from: '2024-01-06T06:00', to: '2024-01-06T06:30' }),
  );
  assert.equal(edited.id, saved.id);
  assert(!existsSync(day('02')));
  assert.equal(JSON.parse(readFileSync(day('05'), 'utf8'))[0].id, saved.id);
  assert.deepEqual(readFileSync(day('01')), sibling);
  assert.equal(f.query({ id: first.id }).record.id, first.id);
  assert.equal(f.legacy('doctor').entries, 2);
});
