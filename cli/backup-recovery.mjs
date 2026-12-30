import { createHash } from 'node:crypto';
import { AppError } from '../lib/errors.ts';
import { verifyProgress } from '../lib/backup-format.ts';
import { locationsOf } from '../lib/entry-path.ts';
import { combineConflicts, mergeWorkspaces } from '../lib/core.ts';
import { remoteSnapshot, hasTree } from './git-snapshot.mjs';

export function localRepositoryKey(remote) {
  if (!remote?.url || !remote.branch) return null;
  const digest = createHash('sha256')
    .update(JSON.stringify([remote.url, remote.branch]))
    .digest('hex');
  return 'git-local:' + digest;
}

function invalid() {
  throw new AppError('backup.unverified');
}
function confirmedBase(cache, git, head, live, saved) {
  if (!saved) return null;
  if (head === saved) return live;
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(saved)) invalid();
  if (!hasTree(cache, saved)) {
    git(cache, ['fetch', '--depth=1', '--no-tags', 'origin', saved]);
  }
  return remoteSnapshot(cache, saved, git, null);
}

// Only an ambiguous receipt needs parent commits. Never replay a serialized
// upload plan or trust a file's claim that an object was published.
function receipt(cache, git, head, branch, flight) {
  if (head === flight.expectedHead) return null;
  const marker = 'TimeFlow-Batch: ' + flight.batchId;
  const message = (oid) =>
    git(cache, ['show', '--no-patch', '--format=%B', oid])
      .split(/\r?\n/)
      .some((line) => line.trim() === marker);
  if (message(head)) return head;
  git(cache, [
    'fetch',
    '--depth=101',
    '--no-tags',
    'origin',
    'refs/heads/' + branch,
  ]);
  if (git(cache, ['rev-parse', 'FETCH_HEAD']) !== head) invalid();
  const commits = git(cache, [
    'rev-list',
    '--first-parent',
    '--max-count=101',
    head,
  ]).split('\n');
  for (const oid of commits.slice(1)) {
    if (oid === flight.expectedHead) return null;
    if (message(oid)) return oid;
  }
  invalid();
}

export function verifyRestoredRepository(
  cache,
  git,
  key,
  head,
  live,
  { workspace, meta },
) {
  const id = workspace.manifest.workspaceId;
  const confirmed = confirmedBase(cache, git, head, live, meta.baselineHead);
  verifyProgress(meta, key, id, live, confirmed);
  const ack =
    meta.flight && receipt(cache, git, head, meta.remote.branch, meta.flight);
  const committed = !ack
    ? null
    : ack === head
      ? live
      : remoteSnapshot(cache, ack, git, null);
  if (ack && committed?.manifest.workspaceId !== id) invalid();
  return (current) => {
    if (
      !current.meta.recoveryPending ||
      current.meta.baselineHead !== meta.baselineHead ||
      current.meta.flight?.batchId !== meta.flight?.batchId
    )
      invalid();
    if (committed) {
      const merged = mergeWorkspaces(
        meta.flight.captured,
        current.workspace,
        committed,
      );
      current.workspace = merged.workspace;
      current.meta.conflicts = combineConflicts(
        current.meta.conflicts || [],
        merged.conflicts,
      );
      current.meta.baselineHead = ack;
    }
    const base = committed || confirmed;
    current.meta.baseline = base;
    if (base) current.meta.baselineLocations = locationsOf(base);
    current.meta.flight = null;
    delete current.meta.recoveryPending;
    current.meta.revision++;
    return current;
  };
}
