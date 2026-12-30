import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { readBatch } from './git-snapshot.mjs';
import { dataPath } from '../lib/git-tree.ts';
import { changed, invalid, verifyMigration } from './path-migration.mjs';

function readTree(git, cache, revision) {
  const files = {},
    blobs = new Map();
  const items = git(cache, ['ls-tree', '-rz', '--full-tree', revision]).split(
    '\0',
  );
  for (const item of items) {
    if (!item) continue;
    const i = item.indexOf('\t');
    if (i < 0) invalid();
    const path = item.slice(i + 1);
    if (/^(conflicts|resolutions)\//.test(path)) invalid();
    if (!dataPath(path)) continue;
    const [mode, kind, sha] = item.slice(0, i).split(' ');
    if (
      kind !== 'blob' ||
      !['100644', '100755'].includes(mode) ||
      !/^[a-f0-9]{40,64}$/.test(sha)
    )
      invalid();
    blobs.set(path, { mode, sha });
  }
  const rows = [...blobs];
  for (let i = 0; i < rows.length; i += 128) {
    const part = rows.slice(i, i + 128);
    const contents = readBatch(
      cache,
      part.map(([, v]) => v.sha),
    );
    for (const [path, { sha }] of part) files[path] = contents.get(sha);
  }
  return { files, blobs };
}

function origin(url) {
  if (
    typeof url !== 'string' ||
    !url ||
    /[\r\n]/.test(url) ||
    url.includes('\0')
  )
    invalid();
  if (isAbsolute(url)) return url;
  if (/^(https?|ssh|file|git):\/\//i.test(url) || /^git@[^:]+:/.test(url)) {
    if (/^https?:\/\/[^/]*@/i.test(url)) invalid();
    return url;
  }
  if (url.includes('::') || /^[a-z]+:\/\//i.test(url)) invalid();
  return resolve(url);
}

// Use a separate shallow bare repository. Its index cannot modify an existing
// working tree, the sync cache, local branches, or an uncommitted edit.
export async function inRepository(remote, git, run) {
  if (!remote?.branch) invalid();
  const cache = await mkdtemp(join(tmpdir(), 'lifelog-paths-'));
  try {
    const ref = 'refs/heads/' + remote.branch;
    git(cache, ['init', '--bare']);
    git(cache, ['check-ref-format', ref]);
    git(cache, ['config', 'remote.origin.url', origin(remote.url)]);
    const current = () =>
      git(cache, ['ls-remote', '--heads', 'origin', ref]).split(/\s/)[0];
    git(cache, ['fetch', '--no-tags', '--depth=1', 'origin', ref]);
    const head = git(cache, ['rev-parse', 'FETCH_HEAD']);
    const { files, blobs } = readTree(git, cache, head);
    const publish = (plan) => {
      if (head !== plan.head || current() !== head) changed();
      const env = {
        ...process.env,
        GIT_INDEX_FILE: join(cache, 'migration-index'),
        GIT_AUTHOR_NAME: 'LifeLog',
        GIT_COMMITTER_NAME: 'LifeLog',
        GIT_AUTHOR_EMAIL: 'timeflow@local.invalid',
        GIT_COMMITTER_EMAIL: 'timeflow@local.invalid',
      };
      git(cache, ['read-tree', head], { env });
      const patch = [];
      for (const from of blobs.keys())
        if (!Object.hasOwn(plan.afterFiles, from))
          patch.push('0 ' + '0'.repeat(head.length) + '\t' + from + '\0');
      for (const [to, body] of Object.entries(plan.afterFiles)) {
        if (files[to] === body) continue;
        const mode = blobs.get(to)?.mode ?? '100644';
        const sha = git(cache, ['hash-object', '-w', '--stdin'], {
          env,
          input: body,
        });
        patch.push(mode + ' ' + sha + '\t' + to + '\0');
      }
      git(cache, ['update-index', '-z', '--index-info'], {
        env,
        input: patch.join(''),
      });
      const tree = git(cache, ['write-tree'], { env });
      verifyMigration(plan, readTree(git, cache, tree).files);
      const message = plan.migration.rollback
        ? 'LifeLog · Restore original entry locations'
        : 'LifeLog · Group entries by UTC start day';
      const commit = git(
        cache,
        [
          'commit-tree',
          tree,
          '-p',
          head,
          '-m',
          message,
          '-m',
          'LifeLog-Paths: ' + plan.version,
        ],
        { env },
      );
      if (current() !== head) changed();
      try {
        git(cache, ['push', 'origin', commit + ':' + ref]);
      } catch (error) {
        // A lost push response may still have reached the branch.
        const live = current();
        if (live === head) throw error;
        if (live !== commit) changed();
      }
      if (current() !== commit) changed();
      return commit;
    };
    return await run({ files, head, publish });
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
}
