import { spawnSync } from 'node:child_process';
import { clone, fromFiles, toFiles } from '../lib/core.ts';
import { locateWorkspace } from '../lib/entry-path.ts';
import { AppError } from '../lib/errors.ts';
import { dataPath } from '../lib/git-tree.ts';

export function hasTree(cache, sha) {
  return (
    typeof sha === 'string' &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) &&
    spawnSync(
      'git',
      ['--git-dir=' + cache, 'cat-file', '-e', sha + '^{tree}'],
      { stdio: 'ignore' },
    ).status === 0
  );
}

function invalid() {
  throw new AppError('sync.invalidSnapshot');
}

// Parse Git's length-prefixed batch format, preserving newlines and multi-byte
// text. One process reads a group of objects even during a clean installation.
export function readBatch(cache, ids) {
  const r = spawnSync('git', ['--git-dir=' + cache, 'cat-file', '--batch'], {
    input: ids.join('\n') + '\n',
    maxBuffer: 128 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) invalid();
  let offset = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const bodies = new Map();
  for (const sha of ids) {
    const end = r.stdout.indexOf(10, offset);
    if (end < offset) invalid();
    const [oid, type, n] = r.stdout.subarray(offset, end).toString().split(' ');
    const size = Number(n);
    offset = end + 1;
    if (
      oid !== sha ||
      type !== 'blob' ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      r.stdout[offset + size] !== 10
    )
      invalid();
    bodies.set(sha, decoder.decode(r.stdout.subarray(offset, offset + size)));
    offset += size + 1;
  }
  if (offset !== r.stdout.length) invalid();
  return bodies;
}

export function remoteSnapshot(cache, head, git, previous, read = readBatch) {
  if (!head) return null;
  const base = previous?.baselineHead;
  const usable =
    previous?.baseline && previous.baselineLocations && hasTree(cache, base);
  if (usable && head === base)
    return locateWorkspace(
      clone(previous.baseline),
      previous.baselineLocations,
    );
  const files = usable
    ? toFiles(previous.baseline, previous.baselineLocations)
    : {};
  const changes = new Map();
  function include(path, sha) {
    if (/^(conflicts|resolutions)\//.test(path))
      throw new Error('远端使用了当前预览版不支持的冲突协议');
    if (!dataPath(path)) return;
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) invalid();
    if (!changes.has(sha)) changes.set(sha, []);
    changes.get(sha).push(path);
  }
  if (usable) {
    // No ancestor walk is needed. Both endpoint trees may be shallow.
    const pairs = git(cache, [
      'diff-tree',
      '--no-commit-id',
      '--raw',
      '--no-abbrev',
      '--no-renames',
      '-r',
      '-z',
      base,
      head,
    ]).split('\0');
    if (pairs.pop() !== '' || pairs.length % 2) invalid();
    for (let i = 0; i < pairs.length; i += 2) {
      const [, , , sha, kind] = pairs[i].split(' '),
        path = pairs[i + 1];
      if (kind === 'D') delete files[path];
      else if (['M', 'A', 'T'].includes(kind)) include(path, sha);
      else invalid();
    }
  } else {
    for (const line of git(cache, ['ls-tree', '-r', '-z', head]).split('\0')) {
      if (!line) continue;
      const split = line.indexOf('\t');
      if (split < 1) invalid();
      include(line.slice(split + 1), line.slice(0, split).split(' ')[2]);
    }
  }
  const ids = [...changes.keys()];
  for (let i = 0; i < ids.length; i += 128) {
    const group = ids.slice(i, i + 128);
    const batch = read(cache, group);
    for (const sha of group) {
      const text = batch.get(sha);
      if (typeof text !== 'string') invalid();
      for (const path of changes.get(sha)) files[path] = text;
    }
  }
  return fromFiles(files);
}
