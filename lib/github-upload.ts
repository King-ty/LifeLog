import { actionRule } from './action-engine.ts';
import {
  encodeDataFile,
  workspaceFiles,
  finishSteps,
  type Workspace,
} from './core.ts';
import {
  runLocal,
  batches,
  BATCH_BYTES,
  MAX_OBJECT_BYTES,
} from './sync-batches.ts';
import type { Flight, RemoteConfig } from './local-state.ts';
import { requireHostedRemote } from './remote-target.ts';
import { EMPTY_GIT_TREE } from './git-tree.ts';
import {
  digest,
  repoRoot,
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
// The persisted v1 page digest includes JSON property order. Incremental
// uploads and a resumed upload reconstructed from a snapshot must agree.
export function fileChange(path: string, content?: string): Change {
  return content === undefined
    ? { path, sha: null, mode: '100644', type: 'blob' }
    : { path, content, mode: '100644', type: 'blob' };
}
export function fileChanges(
  previous: Workspace | null,
  next: Workspace,
): Change[] {
  return fileChangePlan(previous, next).changes;
}
// Retain existence only for changed paths; providers can build one upload plan
// without re-encoding the entire workspace for each preflight/publish step.
export function fileChangePlan(previous: Workspace | null, next: Workspace) {
  return finishSteps(planSteps(previous, next));
}
export function planChanges(previous: Workspace | null, next: Workspace) {
  return runLocal(planSteps(previous, next));
}
function* planSteps(previous: Workspace | null, next: Workspace) {
  const before = new Map<string, unknown>();
  if (previous)
    for (const [path, item] of workspaceFiles(previous)) {
      before.set(path, item);
      yield 0;
    }
  const changes: Change[] = [];
  const existing = new Set<string>();
  for (const [path, value] of workspaceFiles(next)) {
    const prior = before.get(path);
    before.delete(path);
    if (prior === value) {
      yield 0;
      continue;
    }
    const content = encodeDataFile(value);
    if (prior === undefined || encodeDataFile(prior) !== content) {
      changes.push(fileChange(path, content));
      if (prior !== undefined) existing.add(path);
    }
    yield content.length * 3;
  }
  for (const path of before.keys()) {
    changes.push(fileChange(path));
    existing.add(path);
    yield 0;
  }
  changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { changes, existing };
}
export function needsStaging(changes: Change[]) {
  // Stop counting as soon as staging is certain. API pages still produce
  // one commit, regardless of the number of affected days.
  const paths = changes.length;
  let bytes = 1;
  if (paths <= 100) {
    for (const change of changes) {
      bytes += encodedSize(change) + 1;
      if (bytes > BATCH_BYTES) break;
    }
  }
  return (
    actionRule('publication', { paths, bytes }) ??
    (paths > 100 || bytes > BATCH_BYTES)
  );
}
const encoder = new TextEncoder();
const encodedSize = (change: Change) =>
  encoder.encode(JSON.stringify(change)).length;
// Hash deterministic, bounded pages. The digest is independent of the device's
// current batch size. In-flight v1 hashes without a prefix remain readable.
async function planDigest(changes: Change[]) {
  const pages: string[] = [];
  for (const page of batches(changes, encodedSize, 100)) {
    if (page.length === 1 && encodedSize(page[0]) > MAX_OBJECT_BYTES)
      throw new SyncError('sync.capacity', 'blocked');
    pages.push(await digest(JSON.stringify(page)));
  }
  return 'pages:' + (await digest(pages.join('')));
}
export async function newUpload(changes: Change[]): Promise<UploadProgress> {
  return {
    version: 1,
    changesHash: await planDigest(changes),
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
  const { changes } = await planChanges(previous, flight.sent);
  return uploadChanges(config, request, flight, changes, save);
}

export async function uploadChanges(
  config: RemoteConfig,
  request: GithubRequest,
  flight: Pick<Flight, 'expectedHead' | 'batchId' | 'upload'>,
  changes: Change[],
  save: (progress: UploadProgress) => Promise<void>,
): Promise<string | null> {
  const progress = flight.upload!;
  if (
    progress.version !== 1 ||
    progress.changesHash !==
      (progress.changesHash?.startsWith('pages:')
        ? await planDigest(changes)
        : await digest(JSON.stringify(changes))) ||
    !Number.isInteger(progress.next) ||
    progress.next < 0 ||
    progress.next > changes.length ||
    progress.total !== changes.length ||
    (progress.next > 0 && !progress.tree)
  )
    throw new SyncError('sync.uploadInvalid', 'blocked');
  async function* pages() {
    for (const page of batches(changes, encodedSize, 100)) yield page;
  }
  return uploadPages(config, request, flight, progress, pages(), save);
}

// Pages are deterministic but a legacy checkpoint may fall inside one of
// them. Resume by file offset. Only the final updateRefs can publish.
export async function uploadPages(
  config: RemoteConfig,
  request: GithubRequest,
  flight: Pick<Flight, 'expectedHead' | 'batchId'>,
  progress: UploadProgress,
  pages: AsyncIterable<Change[]>,
  save: (progress: UploadProgress) => Promise<void>,
  beforePublish?: (progress: UploadProgress) => Promise<void>,
) {
  if (
    !Number.isSafeInteger(progress.total) ||
    !Number.isSafeInteger(progress.next) ||
    progress.total < 1 ||
    progress.next < 0 ||
    progress.next > progress.total ||
    (progress.next && !progress.tree) ||
    (progress.commit && progress.next !== progress.total)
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
  let offset = 0;
  for await (const page of pages) {
    const skip = Math.max(0, progress.next - offset);
    offset += page.length;
    if (offset > progress.total)
      throw new SyncError('sync.uploadInvalid', 'blocked');
    if (skip >= page.length) continue;
    const chunk = page.slice(skip);
    if (
      chunk.length > 100 ||
      chunk.some((change) => encodedSize(change) > MAX_OBJECT_BYTES)
    )
      throw new SyncError('sync.capacity', 'blocked');
    const tree = await request<{ sha: string }>(
      repoRoot(config) + '/git/trees',
      {
        method: 'POST',
        body: JSON.stringify({
          base_tree:
            progress.tree === EMPTY_GIT_TREE ? undefined : progress.tree,
          tree: chunk,
        }),
      },
    );
    if (!tree.sha) throw new SyncError('sync.invalidSnapshot', 'blocked');
    await checkpoint({
      ...progress,
      tree: tree.sha,
      next: progress.next + chunk.length,
    });
  }
  if (progress.next !== progress.total || offset !== progress.total)
    throw new SyncError('sync.uploadInvalid', 'blocked');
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
  await beforePublish?.(progress);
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
  const hosted = requireHostedRemote(config);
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
              repositoryNameWithOwner: hosted.owner + '/' + hosted.repo,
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
