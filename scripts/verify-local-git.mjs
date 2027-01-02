// node --experimental-strip-types scripts/verify-local-git.mjs
// End-to-end sync against the real git-cache crate over local folders (bare
// and non-bare), using synthetic data and an in-memory browser DB.
import './test-core.mjs';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addEntry, clone, createWorkspace, toFiles, uid } from '../lib/core.ts';
import {
  initialState,
  mutateWorkspace,
  readState,
  transact,
  workspaceDirty,
} from '../lib/browser-store.ts';
import { getPlatform } from '../lib/platform/index.ts';
import { createNativeGit } from '../lib/platform/native-git.ts';
import { clearSyncCaches } from '../lib/github-snapshot.ts';
import { syncGithub as syncRaw } from '../lib/github.ts';
import { installWebLocks } from '../tests/fixtures/github-server.mjs';

installWebLocks();
const platform = getPlatform();
let apiCalls = 0;
platform.fetch = async () => {
  apiCalls++;
  throw new Error('API must not be called for local git targets');
};
const root = mkdtempSync(join(tmpdir(), 'lifelog-local-git-'));
const envGit = {
  ...process.env,
  GIT_AUTHOR_NAME: 'qa',
  GIT_AUTHOR_EMAIL: 'qa@lifelog.invalid',
  GIT_COMMITTER_NAME: 'qa',
  GIT_COMMITTER_EMAIL: 'qa@lifelog.invalid',
};
const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: envGit,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();

execFileSync(
  'cargo',
  [
    'build',
    '--locked',
    '--example',
    'stdio_bridge',
    '--manifest-path',
    'native/git-cache/Cargo.toml',
  ],
  { stdio: 'inherit' },
);
const bin = join(
  'native',
  'git-cache',
  'target',
  'debug',
  'examples',
  process.platform === 'win32' ? 'stdio_bridge.exe' : 'stdio_bridge',
);
const worker = spawn(bin, [], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, LIFELOG_GIT_CACHE_ROOT: join(root, 'cache') },
});
const closed = once(worker, 'close');
const waiting = [];
createInterface({ input: worker.stdout }).on('line', (line) => {
  const pos = line.indexOf('REPLY ');
  if (pos === -1) return;
  const reply = JSON.parse(line.slice(pos + 6));
  const item = waiting.shift();
  if (reply.failure) item.reject(new Error(reply.failure));
  else item.resolve(reply.data);
});
let beforePush;
const client = createNativeGit(async (name, { operation }) => {
  assert.equal(name, 'git_cache');
  if (operation.command.op === 'push' && beforePush) {
    const hook = beforePush;
    beforePush = undefined;
    hook();
  }
  return new Promise((resolve, reject) => {
    waiting.push({ resolve, reject });
    worker.stdin.write(JSON.stringify(operation) + '\n');
  });
});
platform.git = client;

function add(w, description, day = 0) {
  const stamp = Date.UTC(2024, 1, 1 + day, 9);
  addEntry(
    w,
    {
      startedAt: new Date(stamp).toISOString(),
      endedAt: new Date(stamp + 3_600_000).toISOString(),
      timeZone: 'UTC',
      description,
      categoryId: w.categories[0].id,
      tags: [],
    },
    uid(),
  );
}
function commitFiles(dir, files, parent, message = 'seed') {
  const index = join(root, `index-${uid()}`);
  const env = { ...envGit, GIT_INDEX_FILE: index };
  if (parent)
    execFileSync('git', ['-C', dir, 'read-tree', `${parent}^{tree}`], { env });
  for (const [path, text] of Object.entries(files)) {
    const blob = execFileSync(
      'git',
      ['-C', dir, 'hash-object', '-w', '--stdin'],
      { input: text, encoding: 'utf8', env },
    ).trim();
    execFileSync(
      'git',
      [
        '-C',
        dir,
        'update-index',
        '--add',
        '--cacheinfo',
        `100644,${blob},${path}`,
      ],
      { env },
    );
  }
  const tree = execFileSync('git', ['-C', dir, 'write-tree'], {
    env,
    encoding: 'utf8',
  }).trim();
  return execFileSync(
    'git',
    [
      '-C',
      dir,
      'commit-tree',
      tree,
      ...(parent ? ['-p', parent] : []),
      '-m',
      message,
    ],
    { env, encoding: 'utf8' },
  ).trim();
}
async function reset(config, workspace) {
  await transact((s) => {
    for (const k of Object.keys(s)) delete s[k];
    Object.assign(s, clone(initialState()), { remote: config, workspace });
  });
  await clearSyncCaches();
}
const sync = (review) => syncRaw('', { review });
const record = (text) => mutateWorkspace((w) => add(w, text));

try {
  // 1. Chosen empty folder: explicit confirmation before init, then idempotent sync.
  const folder = join(root, 'chosen.git');
  const chosen = { kind: 'path', path: folder, branch: 'main' };
  const local = createWorkspace();
  add(local, 'first');
  await reset(chosen, local);
  await assert.rejects(
    sync(async () => {
      throw new Error('cancelled');
    }),
  );
  assert.equal(existsSync(folder), false);
  const prompts = [];
  await sync(async (req) => {
    prompts.push(req.kind);
  });
  assert.deepEqual(prompts, ['init-local']);
  assert.equal(workspaceDirty(await readState()), false);
  const tracked = git(folder, 'ls-tree', '-r', '--name-only', 'main')
    .split('\n')
    .filter(Boolean);
  assert.ok(tracked.includes('manifest.json'));
  await record('second');
  await sync(async () => {
    throw new Error('must not re-prompt init');
  });
  assert.equal((await readState()).workspace.entries.length, 2);
  console.log(
    'PASS empty folder confirmation, bare init, first commit, idempotent follow-up',
  );

  // 2. Fresh device joins the same repo and both sides converge.
  await reset(chosen, createWorkspace());
  await sync(async () => {});
  await record('peer');
  await sync(async () => {});
  const joined = await readState();
  assert.deepEqual(joined.workspace.entries.map((e) => e.description).sort(), [
    'first',
    'peer',
    'second',
  ]);
  console.log('PASS second device join and convergence');

  // 3. Bare repo containing user files: converges, preserves them, concurrent writer merges (stale), never runs hooks.
  const bare = join(root, 'team.git');
  mkdirSync(bare);
  git(bare, 'init', '--bare', '--initial-branch=main');
  const sentinel = join(root, 'hook-ran');
  for (const name of ['update', 'post-receive', 'pre-receive', 'post-update']) {
    const hookPath = join(bare, 'hooks', name);
    writeFileSync(hookPath, `#!/bin/sh\ntouch "${sentinel}"\nexit 0\n`);
    chmodSync(hookPath, 0o755);
  }
  const doc = commitFiles(
    bare,
    { 'README.md': 'keep me\n', 'docs/plan.md': 'user notes\n' },
    null,
    'docs',
  );
  const seed = createWorkspace();
  add(seed, 'base');
  git(
    bare,
    'update-ref',
    'refs/heads/main',
    commitFiles(bare, toFiles(seed), doc, 'seed'),
  );
  const cfg = { kind: 'path', path: bare, branch: 'main' };
  const mine = clone(seed);
  add(mine, 'mine');
  await reset(cfg, mine);
  const peer = clone(seed);
  add(peer, 'peer');
  beforePush = () => {
    git(
      bare,
      'update-ref',
      'refs/heads/main',
      commitFiles(bare, toFiles(peer), git(bare, 'rev-parse', 'main'), 'peer'),
    );
  };
  await sync(async () => {});
  const merged = (await readState()).workspace;
  assert.deepEqual(merged.entries.map((e) => e.description).sort(), [
    'base',
    'mine',
    'peer',
  ]);
  assert.equal(git(bare, 'show', 'main:README.md'), 'keep me');
  assert.equal(git(bare, 'show', 'main:docs/plan.md'), 'user notes');
  assert.equal(existsSync(sentinel), false, 'repository hooks must never run');
  console.log(
    'PASS user files kept, concurrent writer merged, hooks never executed',
  );

  // 4. Non-bare working repository (detached HEAD / side branch, dirty & untracked files, hooks) publishes via CAS update-ref without touching checkout.
  const work = join(root, 'work');
  mkdirSync(work);
  git(work, 'init', '--initial-branch=main');
  writeFileSync(join(work, 'notes.txt'), 'tracked v1\n');
  git(work, 'add', '.');
  git(work, 'commit', '-m', 'notes');
  const wSeed = createWorkspace();
  add(wSeed, 'work-base');
  git(
    work,
    'update-ref',
    'refs/heads/main',
    commitFiles(
      work,
      toFiles(wSeed),
      git(work, 'rev-parse', 'HEAD'),
      'lifelog',
    ),
  );
  git(
    work,
    'checkout',
    '-q',
    '--detach',
    git(work, 'rev-list', '--max-parents=0', 'HEAD'),
  );
  writeFileSync(join(work, 'notes.txt'), 'dirty local edit\n');
  writeFileSync(join(work, 'untracked.txt'), 'do not touch\n');
  const workHook = join(root, 'work-hook-ran');
  const hookFile = join(work, '.git', 'hooks', 'post-receive');
  writeFileSync(hookFile, `#!/bin/sh\ntouch "${workHook}"\n`);
  chmodSync(hookFile, 0o755);
  const workCfg = { kind: 'path', path: work, branch: 'main' };
  const wMine = clone(wSeed);
  add(wMine, 'work-mine');
  await reset(workCfg, wMine);
  await sync(async () => {});
  assert.deepEqual(
    (await readState()).workspace.entries.map((e) => e.description).sort(),
    ['work-base', 'work-mine'],
  );
  assert.equal(
    readFileSync(join(work, 'notes.txt'), 'utf8'),
    'dirty local edit\n',
  );
  assert.equal(
    readFileSync(join(work, 'untracked.txt'), 'utf8'),
    'do not touch\n',
  );
  assert.equal(git(work, 'status', '--porcelain').includes('notes.txt'), true);
  assert.equal(existsSync(workHook), false);
  console.log(
    'PASS non-bare working tree left untouched (dirty & untracked kept, hooks idle)',
  );

  // 5. Foreign repository and unsupported format: blocked without writes.
  const foreign = join(root, 'foreign.git');
  mkdirSync(foreign);
  git(foreign, 'init', '--bare', '--initial-branch=main');
  const fhead = commitFiles(foreign, { 'a.txt': 'x\n' }, null);
  git(foreign, 'update-ref', 'refs/heads/main', fhead);
  await reset({ kind: 'path', path: foreign, branch: 'main' }, seed);
  await assert.rejects(
    sync(async () => {}),
    (e) => e.code === 'sync.foreignRepository',
  );
  assert.equal(git(foreign, 'rev-parse', 'main'), fhead);
  const unsupported = join(root, 'unsupported.git');
  mkdirSync(unsupported);
  git(unsupported, 'init', '--bare', '--initial-branch=main');
  const uhead = commitFiles(
    unsupported,
    {
      'manifest.json': JSON.stringify({
        format: 'other',
        schemaVersion: 99,
        requiredFeatures: [],
      }),
    },
    null,
  );
  git(unsupported, 'update-ref', 'refs/heads/main', uhead);
  await reset({ kind: 'path', path: unsupported, branch: 'main' }, seed);
  await assert.rejects(
    sync(async () => {}),
    (e) =>
      e.code === 'sync.unsupportedEndpoint' ||
      e.code === 'sync.foreignRepository',
  );
  assert.equal(git(unsupported, 'rev-parse', 'main'), uhead);
  console.log('PASS foreign / unsupported targets blocked with zero writes');
  assert.equal(apiCalls, 0);
  console.log('ALL LOCAL GIT CHECKS PASSED (0 API calls)');
} finally {
  worker.stdin.end();
  await closed;
}
