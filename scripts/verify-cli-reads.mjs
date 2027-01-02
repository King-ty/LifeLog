// Compare the packaged program against the source rules, with a disposable
// catalog. No account, checkout, runtime installation or external Git remote.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { mixedWorkspace } from './fixtures/mixed-workspace.mjs';
import { fromFiles, report, toFiles } from '../lib/core.ts';
import { capabilities } from '../cli/agent-spec.mjs';
import { digest } from '../legacy/cli/agent-protocol.mjs';

if (!process.argv[2]) throw Error('Expected a packaged CLI executable');
const binary = resolve(process.argv[2]);
const root = await mkdtemp(join(tmpdir(), 'lifelog-native-'));
const path = join(root, '合成 data');
const trace = '[lifelog-cli] native';
function raw(args, options = {}) {
  return spawnSync(binary, ['--path', path, '--json', ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      LIFELOG_HOST_EPHEMERAL_VAULT: '1',
      LIFELOG_HOST_TRACE: '1',
    },
    ...options,
  });
}
function call(...args) {
  const result = raw(args);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(
    result.stderr.includes(trace),
    args.join(' ') + '\n' + result.stderr,
  );
  assert.doesNotMatch(
    result.stderr,
    /workspace_(?:read|record|commit|write)\b|credential_read/,
  );
  return JSON.parse(result.stdout);
}
try {
  const original = mixedWorkspace(120);
  original.categories[1].parentId = original.categories[0].id;
  const template = original.entries[1];
  for (const [i, [startedAt, endedAt]] of [
    ['2026-03-08T04:00Z', '2026-03-09T07:12Z'],
    ['2026-03-08T06:59Z', '2026-03-08T07:15Z'],
    ['2026-11-01T04:00Z', '2026-11-02T05:00Z'],
    ['2026-01-31T23:50Z', '2026-02-01T00:10Z'],
  ].entries()) {
    original.entries.push({
      ...template,
      id: 'edge-row-' + i,
      startedAt: new Date(startedAt).toISOString(),
      endedAt: new Date(endedAt).toISOString(),
    });
  }
  const files = toFiles(original);
  const entries = Object.entries(files).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const w = fromFiles(Object.fromEntries(entries));
  for (const [name, data] of entries) {
    const file = join(path, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
  }
  // An external snapshot has no private index yet. Rebuild it once.
  const opened = raw(['status']);
  assert.equal(opened.status, 0, opened.stderr);
  const active = w.entries.filter((e) => !e.deletedAt);
  const status = call('status', '--timezone', 'UTC');
  assert.equal(status.entryCount, active.length);
  assert.deepEqual(
    status.running,
    active.filter((e) => !e.endedAt),
  );
  assert.deepEqual(call('list'), active);
  assert.deepEqual(
    call('list', '--deleted'),
    w.entries.filter((e) => e.deletedAt),
  );
  assert.deepEqual(
    call('list', '--task', template.taskId),
    active.filter((e) => e.taskId === template.taskId),
  );
  for (const lang of ['en', 'zh-CN']) {
    assert.deepEqual(call('agent', 'help', '--lang', lang), {
      ...capabilities(lang),
      ok: true,
      protocol: 1,
    });
  }
  const context = call('agent', 'context', '--timezone', 'Europe/Berlin');
  assert.equal(context.timeZone, 'Europe/Berlin');
  assert.equal(context.running[0].version, digest(status.running[0]));
  for (const [from, to, zone] of [
    ['2026-02-01', '2026-02-01', 'UTC'],
    ['2026-03-08', '2026-03-08', 'America/New_York'],
    ['2026-11-01', '2026-11-01', 'America/New_York'],
    ['2026-01-01', '2026-12-31', 'Asia/Shanghai'],
    ['2026-01-01', '2026-12-31', 'Australia/Lord_Howe'],
  ]) {
    const args = ['--from', from, '--to', to, '--timezone', zone];
    for (const categoryId of [undefined, w.categories[0].id]) {
      const reference = report(w, from, to, zone, { categoryId });
      const expected = JSON.parse(
        JSON.stringify({ ...reference, entries: undefined }),
      );
      assert.deepEqual(
        call(
          'report',
          ...args,
          ...(categoryId ? ['--category', categoryId] : []),
        ),
        expected,
      );
      if (from === to && !categoryId) {
        const ids = new Set(reference.entries.map((e) => e.id));
        assert.deepEqual(
          call('list', '--date', from, '--timezone', zone),
          active.filter((e) => ids.has(e.id)),
        );
      }
    }
  }
  const manifest = JSON.parse(files['manifest.json']);
  manifest.requiredFeatures.push('unknown-future-format');
  await writeFile(join(path, 'manifest.json'), JSON.stringify(manifest));
  const unsupported = raw(['list']);
  assert.notEqual(unsupported.status, 0);
  console.log('Native read comparison passed');
} finally {
  await rm(root, { recursive: true, force: true });
}
