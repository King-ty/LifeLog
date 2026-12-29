import { retainedLocations } from './entry-path.ts';
import { toFiles, type Workspace } from './core.ts';
import type { Flight, RemoteConfig } from './local-state.ts';
import {
  digest,
  repoRoot,
  syncCapacityFromFiles,
  type GithubRequest,
  type GitCommit,
  type GitRef,
  type GraphResult,
} from './github-snapshot.ts';
import { SyncError } from './sync-error.ts';

export type UploadProgress = {
  version: 1;
  changesHash: string;
  total: number;
  next: number;
  tree: string | null;
  commit: string | null;
  repositoryId: string | null;
};
export type Change = { path: string; mode: '100644'; type: 'blob' } & (
  | { content: string }
  | { sha: null }
);
export function fileChanges(
  previous: Workspace | null,
  next: Workspace,
): Change[] {
  return fileChangePlan(previous, next).changes;
}
// Retain existence only for changed paths; providers can build one upload plan
// without re-encoding the entire workspace for each preflight/publish step.
export function fileChangePlan(previous: Workspace | null, next: Workspace) {
  const locations = retainedLocations(previous, next);
  const before = previous ? toFiles(previous) : {},
    after = toFiles(next, locations);
  if (syncCapacityFromFiles(after).exceeded)
    throw new SyncError('sync.capacity', 'blocked');
  const changes: Change[] = [
    ...Object.entries(after)
      .filter(([p, v]) => before[p] !== v)
      .map(([path, content]) => ({
        path,
        content,
        mode: '100644' as const,
        type: 'blob' as const,
      })),
    ...Object.keys(before)
      .filter((p) => !(p in after))
      .map((path) => ({
        path,
        sha: null,
        mode: '100644' as const,
        type: 'blob' as const,
      })),
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    locations,
    changes,
    existing: new Set(
      changes
        .filter((change) => Object.hasOwn(before, change.path))
        .map((change) => change.path),
    ),
  };
}
export function needsStaging(changes: Change[]) {
  return (
    changes.length > 100 ||
    new TextEncoder().encode(JSON.stringify(changes)).length > 512 * 1024
  );
}
export async function newUpload(changes: Change[]): Promise<UploadProgress> {
  // Reject before persisting a flight so the user can reduce an oversized note
  // and retry normally, rather than getting stuck with an unpublishable flight.
  if (
    changes.some(
      (change) =>
        new TextEncoder().encode(JSON.stringify(change)).length >
        16 * 1024 * 1024,
    )
  )
    throw new SyncError('sync.capacity', 'blocked');
  return {
    version: 1,
    changesHash: await digest(JSON.stringify(changes)),
    total: changes.length,
    next: 0,
    tree: null,
    commit: null,
    repositoryId: null,
  };
}

// Staged trees are unreachable from the visible branch until the final atomic
// compare-and-swap. Checkpoints contain only immutable object IDs and offsets.
export async function uploadSnapshot(
  config: RemoteConfig,
  request: GithubRequest,
  flight: Flight,
  previous: Workspace | null,
  save: (progress: UploadProgress) => Promise<void>,
): Promise<string | null> {
  const changes = fileChanges(previous, flight.sent);
  let progress = flight.upload!;
  if (
    progress.version !== 1 ||
    progress.changesHash !== (await digest(JSON.stringify(changes))) ||
    !Number.isInteger(progress.next) ||
    progress.next < 0 ||
    progress.next > changes.length ||
    progress.total !== changes.length ||
    (progress.next > 0 && !progress.tree)
  )
    throw new SyncError('sync.uploadInvalid', 'blocked');
  const checkpoint = async (next: UploadProgress) => {
    await save(next);
    progress = next;
  };
  if (!progress.tree || !progress.repositoryId) {
    const commit = await request<GitCommit>(
      repoRoot(config) + '/git/commits/' + flight.expectedHead,
    );
    const repository = await request<{ node_id: string }>(repoRoot(config));
    if (!commit.tree?.sha || !repository.node_id)
      throw new SyncError('sync.invalidSnapshot', 'blocked');
    await checkpoint({
      ...progress,
      tree: progress.tree || commit.tree.sha,
      repositoryId: repository.node_id,
    });
  }
  while (progress.next < changes.length) {
    const chunk: Change[] = [];
    let bytes = 0;
    for (const change of changes.slice(progress.next, progress.next + 100)) {
      const size = new TextEncoder().encode(JSON.stringify(change)).length;
      if (chunk.length && bytes + size > 512 * 1024) break;
      // A single unusually large note remains one atomic object; explicit bound
      // prevents constructing an unbounded request on a mobile device.
      if (size > 16 * 1024 * 1024)
        throw new SyncError('sync.capacity', 'blocked');
      bytes += size;
      chunk.push(change);
    }
    const tree = await request<{ sha: string }>(
      repoRoot(config) + '/git/trees',
      {
        method: 'POST',
        body: JSON.stringify({ base_tree: progress.tree, tree: chunk }),
      },
    );
    if (!tree.sha) throw new SyncError('sync.invalidSnapshot', 'blocked');
    await checkpoint({
      ...progress,
      tree: tree.sha,
      next: progress.next + chunk.length,
    });
  }
  if (!progress.commit) {
    const commit = await request<{ sha: string }>(
      repoRoot(config) + '/git/commits',
      {
        method: 'POST',
        body: JSON.stringify({
          tree: progress.tree,
          parents: [flight.expectedHead],
          message:
            'LifeLog · 更新时间记录\n\nTimeFlow-Batch: ' + flight.batchId,
        }),
      },
    );
    if (!commit.sha) throw new SyncError('sync.invalidSnapshot', 'blocked');
    await checkpoint({ ...progress, commit: commit.sha });
  }
  let data: GraphResult<{ updateRefs?: { clientMutationId: string } }>;
  try {
    data = await request('/graphql', {
      method: 'POST',
      body: JSON.stringify({
        query:
          'mutation TimeFlowPublish($input:UpdateRefsInput!) { updateRefs(input:$input) { clientMutationId } }',
        variables: {
          input: {
            repositoryId: progress.repositoryId,
            clientMutationId: flight.batchId,
            refUpdates: [
              {
                name: 'refs/heads/' + config.branch,
                beforeOid: flight.expectedHead,
                afterOid: progress.commit,
                force: false,
              },
            ],
          },
        },
      }),
    });
  } catch (error) {
    if (error instanceof SyncError && error.kind === 'retry')
      throw new SyncError('sync.publishUncertain', 'retry', error.retryAfterMs);
    throw error;
  }
  if (data.errors?.length) {
    // Never classify a permission/branch-rule error as a concurrency retry by
    // guessing English messages. Read the live ref to establish the cause.
    const current = await request<GitRef>(
      repoRoot(config) + '/git/ref/heads/' + encodeURIComponent(config.branch),
      { cache: 'no-store' },
    );
    if (current.object?.sha !== flight.expectedHead) return null;
    throw new SyncError('sync.publishRejected', 'blocked');
  }
  if (data.data?.updateRefs?.clientMutationId !== flight.batchId)
    throw new SyncError('sync.publishUncertain', 'retry');
  return progress.commit;
}

// Small and staged publications both pin the expected branch head.
function encode(value: string) {
  const bytes = new TextEncoder().encode(value);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
export async function commitFiles(
  config: RemoteConfig,
  request: GithubRequest,
  head: string,
  batchId: string,
  changes: Change[],
) {
  const additions = changes.flatMap((change) =>
    'content' in change
      ? [{ path: change.path, contents: encode(change.content) }]
      : [],
  );
  const deletions = changes
    .filter((change) => 'sha' in change)
    .map(({ path }) => ({ path }));
  let data: GraphResult<{
    createCommitOnBranch?: { commit?: { oid: string } };
  }>;
  try {
    data = await request('/graphql', {
      method: 'POST',
      body: JSON.stringify({
        query:
          'mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}',
        variables: {
          input: {
            branch: {
              repositoryNameWithOwner: config.owner + '/' + config.repo,
              branchName: config.branch,
            },
            expectedHeadOid: head,
            fileChanges: { additions, deletions },
            message: {
              headline: 'LifeLog · 更新时间记录',
              body: 'TimeFlow-Batch: ' + batchId,
            },
          },
        },
      }),
    });
  } catch (error) {
    const failure =
      error instanceof SyncError ? error : new SyncError('请求中断', 'retry');
    throw new SyncError(
      '提交结果待确认，本地数据已保留。下次同步会先核对远端。' +
        failure.message,
      failure.kind,
      failure.retryAfterMs,
    );
  }

  if (data.errors?.length)
    return { rejected: data.errors.map((e) => e.message).join('; ') };
  const oid = data.data?.createCommitOnBranch?.commit?.oid;
  if (!oid) throw new Error('提交响应缺少确认信息；下次同步将核对远端');
  return { oid };
}
export function commitRejection(message: string) {
  return new SyncError(
    'GitHub 未接受提交：' + message,
    /rate.?limit|timeout|temporarily/i.test(message) ? 'retry' : 'blocked',
    /rate.?limit/i.test(message) ? 60000 : 0,
  );
}
