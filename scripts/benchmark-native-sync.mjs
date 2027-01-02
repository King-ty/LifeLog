// Synthetic Node client over a local JSON pipe to the actual Rust file store.
// No GUI, device, credentials, repository, or external network is involved.
import './test-core.mjs';
import 'fake-indexeddb/auto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import {
  cliArgs,
  cliMode,
  cliProgram,
} from '../tests/fixtures/cli-command.mjs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { mixedWorkspace } from './fixtures/mixed-workspace.mjs';
import {
  initialState,
  mutateWorkspace,
  readRecordingView,
  readState,
  remoteKey,
  transact,
  workspaceDirty,
} from '../lib/browser-store.ts';
import { toFiles, uid } from '../lib/core.ts';
import { syncGithub } from '../lib/github.ts';
import { applyQuickAction } from '../lib/quick-actions.ts';

const sizes = (process.argv[2] || '1000,10000,50000').split(',').map(Number);
const pairs = Number(process.argv[3] || 3);
assert.ok(
  sizes.every((n) => Number.isSafeInteger(n) && n >= 1000 && n <= 50000),
);
assert.ok(Number.isSafeInteger(pairs) && pairs >= 1 && pairs <= 10);
const bin = resolve(
  'work/recording-sync-target/release/examples/recording_sync',
);
const remote = {
  provider: 'github',
  owner: 'example',
  repo: 'synthetic',
  branch: 'main',
};
function seed(count) {
  const workspace = mixedWorkspace(1000);
  workspace.manifest.requiredFeatures.sort();
  workspace.entries.pop();
  for (let i = 1000; i < count; i++) {
    const sample = workspace.entries[i % 1000],
      end = Date.UTC(2022, 0, 1) - i * 3600000;
    workspace.entries.push({
      ...sample,
      id: 'history-' + i,
      startedAt: new Date(end - 900000).toISOString(),
      endedAt: new Date(end).toISOString(),
    });
  }
  return workspace;
}
function memoryRemote(workspace) {
  let head = 'fixture0',
    requests = 0,
    visibilityChecks = 0,
    commits = 0;
  const files = toFiles(workspace);
  globalThis.fetch = async (url, init) => {
    requests++;
    assert.equal(new URL(url).origin, 'https://api.github.com');
    const path = new URL(url).pathname;
    if (path === '/repos/example/synthetic') {
      visibilityChecks++;
      return Response.json({ private: true });
    }
    if (path === '/repos/example/synthetic/git/ref/heads/main')
      return Response.json({ object: { sha: head } });
    assert.equal(path, '/graphql');
    const {
      variables: { input },
    } = JSON.parse(init.body);
    assert.equal(input.expectedHeadOid, head);
    assert.equal(input.fileChanges.additions.length, 1);
    assert.equal(input.fileChanges.deletions.length, 0);
    const file = input.fileChanges.additions[0];
    const text = Buffer.from(file.contents, 'base64').toString('utf8');
    const rows = JSON.parse(text);
    const before = JSON.parse(files[file.path] || '[]');
    const prior = new Map(before.map((e) => [e.id, e]));
    const changes = rows.filter(
      (e) => JSON.stringify(e) !== JSON.stringify(prior.get(e.id)),
    );
    assert.equal(changes.length, 1);
    const [entry] = changes;
    assert.equal(
      file.path,
      'entries/' + entry.startedAt.slice(0, 10).replaceAll('-', '/') + '.json',
    );
    assert.equal(prior.has(entry.id), !!entry.endedAt);
    assert.equal(rows.length, before.length + (entry.endedAt ? 0 : 1));
    files[file.path] = text;
    head = 'fixture' + ++commits;
    return Response.json({
      data: { createCommitOnBranch: { commit: { oid: head } } },
    });
  };
  return {
    files,
    head: () => head,
    requests: () => requests,
    visibilityChecks: () => visibilityChecks,
    commits: () => commits,
  };
}
async function measure(count) {
  const proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const exit = once(proc, 'exit');
  const input = createInterface({ input: proc.stdout, crlfDelay: Infinity })[
    Symbol.asyncIterator
  ]();
  let stats, scratch;
  const invoke = async (command, args = {}) => {
    proc.stdin.write(JSON.stringify({ command, args }) + '\n');
    const { value, done } = await input.next();
    assert.equal(done, false, 'Rust driver stopped');
    const result = JSON.parse(value);
    if ('Err' in result) throw Error(result.Err);
    const data = result.Ok;
    if (command === 'workspace_read' && !scratch) scratch = data.path;
    if (stats) {
      const snap = data?.snapshot || data;
      if (
        command === 'workspace_read' ||
        command === 'workspace_commit' ||
        (command === 'workspace_catalog' && data?.repair) ||
        command === 'workspace_index_page' ||
        command === 'workspace_index'
      )
        stats.full++;
      for (const [path, text] of Object.entries(snap?.files || {})) {
        if (!path.startsWith('entries/')) continue;
        stats.dayFiles++;
        stats.entries += JSON.parse(text).length;
      }
      stats.replies += value.length;
    }
    return data;
  };
  globalThis.window = new EventTarget();
  window.__TAURI_INTERNALS__ = { invoke };
  globalThis.BroadcastChannel = undefined;
  try {
    const w = seed(count);
    const git = memoryRemote(w);
    await transact((s) =>
      Object.assign(s, initialState(), {
        remote,
        workspace: w,
        baseline: structuredClone(w),
        baselineHead: git.head(),
        lastSyncedAt: new Date(Date.now() - 60000).toISOString(),
        linkedWorkspaceId: w.manifest.workspaceId,
        linkedRemoteKey: remoteKey(remote),
        approvedTarget: { key: remoteKey(remote), visibility: 'private' },
      }),
    );
    let prior = await readRecordingView(),
      lastId;
    const samples = { start: [], stop: [] };
    for (let i = 0; i < pairs; i++) {
      const id = uid();
      lastId = id;
      for (const name of ['start', 'stop']) {
        const beginning = name === 'start',
          before = git.requests();
        const action = beginning
          ? {
              kind: 'start',
              id,
              workspaceId: w.manifest.workspaceId,
              input: {
                startedAt: new Date(Date.now() - 90000).toISOString(),
                timeZone: 'UTC',
                endedAt: null,
                source: 'timer',
              },
            }
          : {
              kind: 'stop',
              entryId: id,
              workspaceId: w.manifest.workspaceId,
              id: uid(),
              at: new Date().toISOString(),
              timeZone: 'UTC',
            };
        const t = performance.now();
        await mutateWorkspace(
          (workspace, s) => applyQuickAction(workspace, s, action),
          {
            recording: prior,
            scope: beginning
              ? { running: true, probes: [id] }
              : { running: true, ids: [id] },
          },
        );
        const start = performance.now();
        stats = { full: 0, entries: 0, dayFiles: 0, replies: 0 };
        const saved = await syncGithub('synthetic', { automatic: true });
        assert.equal(saved.baselineHead, git.head());
        assert.equal(workspaceDirty(saved), false);
        const confirmed = performance.now();
        prior = await readRecordingView();
        const refreshed = performance.now();
        const requests = git.requests() - before;
        assert.equal(requests, 3);
        if (process.argv.includes('--require-delta')) {
          assert.equal(
            stats.full,
            0,
            'Full workspace RPC during publication or refresh',
          );
          assert.ok(
            stats.entries < count,
            'A complete history crossed the file store boundary',
          );
        }
        samples[name].push({
          localMs: Math.round(start - t),
          syncMs: Math.round(confirmed - start),
          refreshMs: Math.round(refreshed - confirmed),
          requests,
          ...stats,
        });
        stats = null;
      }
    }
    assert.equal(git.commits(), pairs * 2);
    assert.equal(git.visibilityChecks(), git.commits());
    const check = await readState();
    assert.equal(check.workspace.entries.length, count + pairs);
    assert.equal(check.baselineHead, git.head());
    assert.equal(check.flight, null);
    assert.equal(workspaceDirty(check), false);
    assert.deepEqual(toFiles(check.baseline), git.files);
    assert.deepEqual(toFiles(check.workspace), git.files);
    // The Rust driver always supplies its private temporary directory. Verify
    // the selected CLI can reopen this same state after the receipt.
    assert.ok(scratch);
    const last = check.workspace.entries.find((e) => e.id === lastId);
    assert.ok(last?.endedAt);
    const listed = JSON.parse(
      execFileSync(
        cliProgram,
        [
          ...cliArgs,
          '--json',
          '--timezone',
          'UTC',
          '--path',
          scratch,
          'list',
          '--date',
          last.startedAt.slice(0, 10),
        ],
        {
          env: { ...process.env, LIFELOG_HOST_EPHEMERAL_VAULT: '1' },
          encoding: 'utf8',
          timeout: 60000,
        },
      ),
    );
    assert.equal(
      listed.find((e) => e.id === lastId)?.description,
      last.description,
    );
    assert.ok(listed.some((e) => e.id === lastId));
    console.log(
      JSON.stringify({
        count,
        pairs,
        samples,
        cli: cliMode,
        reopened: check.workspace.entries.length,
      }),
    );
  } finally {
    proc.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0);
  }
}
for (const count of sizes) await measure(count);
