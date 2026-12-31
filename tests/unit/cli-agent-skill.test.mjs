import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

void test('Documented installation works in isolation and refuses to overwrite an existing skill', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lifelog install '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, '临时 profile');
  const source = join(root, 'skills', 'lifelog');
  cpSync('skills/lifelog', source, { recursive: true });
  mkdirSync(home);
  const windows = process.platform === 'win32';
  const lang = windows ? 'powershell' : 'sh';
  const guide = readFileSync('docs/en/AGENT-SKILL.md', 'utf8');
  const translated = readFileSync('docs/zh-CN/AGENT-SKILL.md', 'utf8');
  const commands = (text) =>
    text.match(/^```(?:sh|powershell)\r?\n[\s\S]*?^```/gm);
  assert.deepEqual(commands(translated), commands(guide));
  const blocks = [...guide.matchAll(/^```(\w+)\r?\n([\s\S]*?)^```/gm)]
    .filter(([, tag]) => tag === lang)
    .map(([, , body]) => body);
  assert.equal(blocks.length, 2);
  // Change only the scope assignment. Never target the developer's profile.
  const code = blocks
    .join('\n')
    .replace(
      windows ? '$Scope = $HOME' : 'scope="$HOME"',
      windows ? '$Scope = $env:TEST_SCOPE' : 'scope="$TEST_SCOPE"',
    );
  assert.ok(!code.includes('$HOME') && code.includes('TEST_SCOPE'));
  const install = () =>
    spawnSync(
      windows ? 'powershell.exe' : 'sh',
      windows
        ? ['-NoProfile', '-NonInteractive', '-Command', code]
        : ['-ec', code],
      {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          TEST_SCOPE: home,
        },
      },
    );
  const shared = join(home, '.agents', 'skills', 'lifelog');
  const claude = join(home, '.claude', 'skills', 'lifelog');
  function verify() {
    const result = install();
    assert.equal(result.status, 0, result.stderr);
    for (const target of [shared, claude])
      for (const file of ['SKILL.md', 'references/commands.md'])
        assert.deepEqual(
          readFileSync(join(target, file)),
          readFileSync(join(source, file)),
        );
  }
  verify();
  writeFileSync(join(shared, 'SKILL.md'), 'Preserve local edits');
  assert.notEqual(install().status, 0);
  assert.equal(
    readFileSync(join(shared, 'SKILL.md'), 'utf8'),
    'Preserve local edits',
  );
  for (const target of [claude, shared]) {
    renameSync(
      target,
      join(root, target === shared ? 'old-shared' : 'old-claude'),
    );
    assert.ok(!existsSync(target));
  }
  verify();
  assert.equal(
    readFileSync(join(root, 'old-shared', 'SKILL.md'), 'utf8'),
    'Preserve local edits',
  );
});

// These are contract tests for the installed examples. A scripted selection
// of items cannot measure whether a language model understands consent.
function fixture(t, lang) {
  const root = mkdtempSync(join(tmpdir(), 'lifelog skill '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'another project');
  const dir = join(root, '本地 data');
  const skill = join(root, '.agents', 'skills', 'lifelog');
  mkdirSync(cwd);
  cpSync('skills/lifelog', skill, { recursive: true });
  const main = readFileSync(join(skill, 'SKILL.md'), 'utf8');
  const ref = main.match(/\]\((references\/[a-z-]+\.md)\)/)?.[1];
  assert.ok(ref);
  const examples = readFileSync(join(skill, ref), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('- ') && line.includes(' · '))
    .map((line) => {
      const match = line.match(/^- (.+?) · (.+?) `(\{.*\})`$/u);
      assert.ok(match, line);
      const [, zh, en, example] = match;
      const input = JSON.parse(example);
      assert.match(zh, /\p{Script=Han}/u);
      assert.match(en, /[A-Za-z]/);
      const english = en.match(/“([^”]+)”/u)?.[1];
      const chinese = zh.match(/「([^」]+)」/u)?.[1];
      if (english) {
        assert.ok(chinese);
        assert.ok(Object.values(input).flat().includes(english));
      }
      return (values) =>
        JSON.parse(JSON.stringify(input), (_, v) => {
          if (typeof v !== 'string') return v;
          if (v === english && lang === 'zh-CN') return chinese;
          return Object.hasOwn(values, v) ? values[v] : v;
        });
    });
  const bin = process.env.LIFELOG_TEST_CLI;
  const cmd = bin
    ? [resolve(bin)]
    : [
        process.execPath,
        '--experimental-strip-types',
        resolve('cli/timeflow.mjs'),
      ];
  function run(args, input, expected = 0) {
    const result = spawnSync(
      cmd[0],
      [
        ...cmd.slice(1),
        ...args,
        '--lang',
        lang,
        '--timezone',
        'Asia/Shanghai',
        '--json',
      ],
      {
        cwd,
        env: { ...process.env, TIMEFLOW_DIR: dir },
        encoding: 'utf8',
        input: input && JSON.stringify(input),
      },
    );
    assert.equal(result.status, expected, result.stderr || result.stdout);
    return result.stdout.trim() ? JSON.parse(result.stdout) : null;
  }
  function agent(command, input, expected) {
    const result = run(['agent', command], input, expected);
    assert.equal(result.protocol, 1);
    assert.equal(result.ok, !expected);
    if (!expected && command === 'preview') {
      assert.equal(result.applied, false);
      assert.match(
        result.message,
        lang === 'en'
          ? /Preview only.*Nothing saved.*Timers unchanged/
          : /仅预览.*未保存.*计时器状态未变/,
      );
      assert.ok(!Object.hasOwn(result.commit, 'message'));
    }
    if (!expected && ['apply', 'receipt'].includes(command))
      assert.equal(result.applied, true);
    return result;
  }
  const capabilities = agent('help');
  assert.match(capabilities.usage, /applied=false.*applied=true/);
  assert.equal(agent('context', undefined, 1).error.code, 'uninitialized');
  run(['init']);
  const context = () => agent('context');
  const { workspace, timeZone } = context();
  assert.equal(timeZone, 'Asia/Shanghai');
  const query = (fields) => agent('query', { workspace, ...fields });
  const preview = (items, expected) =>
    agent('preview', { workspace, items }, expected);
  const apply = (commit) => agent('apply', { confirmed: true, commit });
  return {
    examples,
    context,
    workspace,
    query,
    preview,
    apply,
    agent,
    capabilities,
    run,
  };
}

for (const lang of ['zh-CN', 'en']) {
  void test(`Installed LifeLog skill examples work outside the source tree in ${lang}`, (t) => {
    const f = fixture(t, lang);
    const args = { W: f.workspace };
    const read = f.examples.filter((example) => !example(args).op);
    const writes = f.examples.filter((example) => example(args).op);
    assert.equal(read.length, 6);
    assert.deepEqual(
      new Set(writes.map((example) => example(args).op)),
      new Set(f.capabilities.actions),
    );
    const [today, totals, reading, byId, tasks, categories] = read.map(
      (example) => () => f.agent('query', example(args)),
    );
    assert.equal(today().count, 0);
    args.CAT = categories().records[0].id;
    let other;
    let timer;
    function select(row) {
      assert.ok(row.id && row.version);
      Object.assign(args, {
        ID: row.id,
        V: row.version,
        START: row.startedAt,
        END: row.endedAt,
      });
    }
    for (const example of writes) {
      const op = example(args).op;
      if (op === 'switch' || op === 'stop') {
        const rows = f.context().running;
        assert.equal(rows.length, 2);
        assert.ok(rows.some((e) => e.id === other));
        select(rows.find((e) => e.id === timer));
        if (op === 'switch')
          assert.equal(f.preview([{ op: 'stop' }], 1).error.code, 'ambiguous');
      }
      const item = example(args);
      if (op === 'stop' || op === 'switch') {
        // The synthetic user explicitly chooses to keep a short timer.
        const err = f.preview([item], 1).error;
        assert.equal(err.code, 'short_timer');
        assert.ok(err.choices.includes('keep'));
        item.short = 'keep';
      }
      const { commit, overlaps, localTimes } = f.preview([item]);
      assert.deepEqual(overlaps, []);
      const saved = f.apply(commit);
      assert.equal(saved.replayed, false);
      const [first] = saved.results;
      assert.ok(first.id);
      assert.equal(first.op, op);
      if (first.startedAt || op === 'plan.add') {
        const [{ from, to }] = localTimes;
        const start = first.startedAt ?? item.from + '+08:00';
        const end = first.startedAt ? first.endedAt : item.to + '+08:00';
        assert.equal(Date.parse(from), Date.parse(start));
        if (end) assert.equal(Date.parse(to), Date.parse(end));
        else assert.equal(to, null);
      } else assert.equal(localTimes, undefined);
      const { id } = first;
      if (op === 'add') {
        assert.deepEqual(
          totals().daily.map((d) => d.totalMs),
          [1200000, 1200000],
        );
        const [entry] = reading().entries;
        assert.equal(entry.id, id);
        assert.equal(entry.text, item.text);
        select(entry);
        assert.equal(byId().record.id, id);
        assert.deepEqual(f.apply(commit).results, saved.results);
      } else if (op === 'edit') {
        const record = byId().record;
        assert.equal(record.id, args.ID);
        assert.equal(record.categoryId, args.CAT);
        assert.equal(record.endedAt, '2024-01-01T16:30:00.000Z');
        assert.deepEqual(
          f.query({ collection: 'tags' }).records.map((r) => r.name),
          item.tags,
        );
        assert.equal(record.tagIds.length, 1);
      } else if (op === 'start') {
        if (item.parallel) other = id;
        else timer = id;
      } else if (op === 'switch') {
        assert.equal(first.stoppedId, timer);
        timer = id;
      } else if (op === 'stop') {
        assert.equal(id, timer);
        assert.deepEqual(
          f.context().running.map((e) => e.id),
          [other],
        );
      } else {
        const collection =
          op === 'habit.check' ? 'habitLogs' : op.split('.')[0] + 's';
        const row = f.query({ collection, id }).record;
        assert.equal(row.id, id);
        if (item.text)
          assert.equal(row.text ?? row.name ?? row.title, item.text);
        if (op === 'project.add') args.PROJECT = id;
        if (op === 'task.add') {
          assert.equal(tasks().records[0].id, id);
          select(row);
        }
        if (op === 'task.done') assert.ok(row.completedAt);
        if (op === 'habit.add') select(row);
        if (op === 'habit.check') assert.equal(row.habitId, args.ID);
        if (op === 'plan.add')
          assert.equal(row.schedule.start, commit.items[0].from);
      }
    }
    assert.equal(f.run(['doctor']).valid, true);
  });
}

void test('A corrected, partially approved backfill uses a fresh preview and one original receipt', (t) => {
  const f = fixture(t, 'en');
  const a = {
    op: 'add',
    from: '2024-03-04T08:00',
    to: '2024-03-04T09:00',
    text: 'Review',
  };
  const b = {
    ...a,
    from: '2024-03-04T08:50',
    to: '2024-03-04T09:25',
    text: 'Read',
  };
  const selected = { ...b, from: '2024-03-04T09:05' };
  const original = f.preview([a, b]);
  assert.deepEqual(
    original.localTimes.map((row) => row.durationMs),
    [3600000, 2100000],
  );
  assert.deepEqual(original.overlaps, [{ item: 1, otherItem: 0 }]);
  const revised = f.preview([selected]);
  assert.notEqual(revised.commit.requestId, original.commit.requestId);
  const read = () => f.query({ from: '2024-03-04', include: ['entries'] });
  assert.equal(read().count, 0);
  const { requestId } = revised.commit;
  f.apply(revised.commit);
  const receipt = f.agent('receipt', { workspace: f.workspace, requestId });
  assert.equal(receipt.replayed, true);
  assert.deepEqual(f.apply(revised.commit).results, receipt.results);
  const result = read();
  assert.equal(result.count, 1);
  assert.equal(result.totalMs, 1200000);
  assert.equal(result.entries[0].id, receipt.results[0].id);
  assert.equal(result.entries[0].text, b.text);
});
