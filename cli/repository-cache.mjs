import {
  mkdir,
  writeFile,
  readFile,
  readdir,
  rename,
  rm,
  lstat,
  open,
} from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AppError } from '../lib/errors.ts';
import { hasTree } from './git-snapshot.mjs';

// The latest complete tree can itself be large. Rebuild when accumulated
// history exceeds either 128 MiB or 50% above the last packed snapshot.
export const GIT_BUDGET = 128 * 1024 * 1024;
const refs = 'refs/heads/lifelog-cache';
const valid = (sha) =>
  typeof sha === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha);
function invalid() {
  throw new AppError('cache.unsafe');
}

async function stat(path) {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) invalid();
    return info;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
export async function storageBytes(path) {
  const info = await stat(path);
  if (!info) return 0;
  if (info.isFile()) return info.size;
  if (!info.isDirectory()) invalid();
  let total = 0;
  for (const name of await readdir(path))
    total += await storageBytes(join(path, name));
  return total;
}
function cachePaths(local) {
  const root = join(local, 'repository.git');
  const work = join(local, 'cache-rebuild-v1');
  return {
    root,
    work,
    staged: join(work, 'next.git'),
    saved: join(work, 'previous.git'),
    marker: join(work, 'intent.json'),
  };
}
function verify(root, head, git) {
  if (
    !valid(head) ||
    !hasTree(root, head) ||
    git(root, ['rev-parse', 'HEAD']) !== head ||
    git(root, ['rev-list', '--count', head]) !== '1'
  )
    invalid();
  git(root, ['fsck', '--full', '--no-reflogs', '--no-dangling', head]);
}

async function syncFolder(path) {
  if (process.platform === 'win32') return;
  const folder = await open(path, 'r');
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}

// Always run with the CLI synchronization lock held. Only the two reserved
// cache directories are relocated. The state, journal, and worktree live
// outside the transaction. Never discard the old cache before verification.
export async function recoverGitCache(local, git) {
  const { root, work, staged, saved, marker } = cachePaths(local);
  if (!(await stat(work))) return;
  const names = await readdir(work);
  if (!names.length) {
    await rm(work, { recursive: true });
    return;
  }
  if (
    names.some(
      (name) => !['next.git', 'previous.git', 'intent.json'].includes(name),
    ) ||
    !(await stat(marker))?.isFile()
  )
    invalid();
  const intent = JSON.parse(await readFile(marker, 'utf8'));
  if (intent.format !== 'lifelog-cache-swap-v1' || !valid(intent.head))
    invalid();
  const previous = await stat(saved);
  const current = await stat(root);
  const next = await stat(staged);
  if (previous && !current) {
    await rename(saved, root);
    await syncFolder(local);
  } else if (previous) {
    if (next) invalid();
    try {
      verify(root, intent.head, git);
    } catch {
      await rename(root, staged);
      await rename(saved, root);
      await syncFolder(local);
    }
  } else if (!current) invalid();
  await rm(work, { recursive: true });
  await syncFolder(local);
}

export function cacheBudget(bytes) {
  return Math.max(GIT_BUDGET, Math.ceil(bytes * 1.5));
}
export async function compactGitCache(local, head, git, checkpoint = () => {}) {
  const { root, work, staged, saved, marker } = cachePaths(local);
  await recoverGitCache(local, git);
  const before = await storageBytes(root);
  if (!before) return { before: 0, after: 0, reclaimed: 0, verified: false };
  if (!hasTree(root, head)) throw new AppError('cache.unconfirmed');
  if (git(root, ['rev-parse', '--is-bare-repository']) !== 'true') invalid();
  // A user-maintained repository is not an application cache.
  const branches = git(root, ['for-each-ref', '--format=%(refname)']).split(
    '\n',
  );
  if (
    branches.some(
      (ref) => ref && ref !== refs && !ref.startsWith('refs/remotes/origin/'),
    )
  )
    invalid();
  if (await stat(join(root, 'objects', 'info', 'alternates'))) invalid();
  await mkdir(work, { mode: 0o700 });
  const intent = await open(marker, 'wx', 0o600);
  try {
    await intent.writeFile(
      JSON.stringify({ format: 'lifelog-cache-swap-v1', head }),
    );
    await intent.sync();
  } finally {
    await intent.close();
  }
  await syncFolder(work);
  await syncFolder(local);
  const format = head.length === 64 ? 'sha256' : 'sha1';
  git(staged, ['init', '--bare', '--object-format=' + format]);
  // file:// forces the upload protocol even for a local cache. There is no
  // dependency on network access or the current state of the remote branch.
  git(staged, [
    'fetch',
    '--no-tags',
    '--depth=1',
    pathToFileURL(root).href,
    head + ':' + refs,
  ]);
  git(staged, ['symbolic-ref', 'HEAD', refs]);
  if (
    git(staged, ['rev-parse', head + '^{tree}']) !==
    git(root, ['rev-parse', head + '^{tree}'])
  )
    invalid();
  verify(staged, head, git);
  await writeFile(
    join(staged, 'lifelog-packed-size'),
    String(await storageBytes(staged)),
    { flag: 'wx', mode: 0o600 },
  );
  const after = await storageBytes(staged);
  checkpoint('verified');
  await rename(root, saved);
  await syncFolder(local);
  await syncFolder(work);
  checkpoint('moved');
  await rename(staged, root);
  await syncFolder(local);
  checkpoint('installed');
  verify(root, head, git);
  await recoverGitCache(local, git);
  return {
    before,
    after,
    reclaimed: Math.max(0, before - after),
    verified: true,
  };
}

export async function cacheThreshold(root) {
  const size = await stat(join(root, 'lifelog-packed-size'));
  if (size?.isFile() && size.size < 24) {
    const bytes = Number(
      await readFile(join(root, 'lifelog-packed-size'), 'utf8'),
    );
    if (Number.isSafeInteger(bytes) && bytes > 0) return cacheBudget(bytes);
  }
  return GIT_BUDGET;
}

export async function maintainGitCache(local, head, git) {
  const { root } = cachePaths(local);
  if (!valid(head) || !(await stat(root))) return;
  const limit = await cacheThreshold(root);
  const usage = git(root, ['count-objects', '-v']);
  const kib = [
    ...usage.matchAll(/^(?:size|size-pack|size-garbage): (\d+)$/gm),
  ].reduce((sum, m) => sum + Number(m[1]), 0);
  if (kib * 1024 > limit) await compactGitCache(local, head, git);
}
