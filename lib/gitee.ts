import type { Flight, RemoteConfig } from './local-state.ts';
import type { fileChangePlan } from './github-upload.ts';
import {
  repoRoot,
  type GithubRequest,
  type GitRef,
} from './github-snapshot.ts';
import { SyncError } from './sync-error.ts';

// Gitee v5 has a multi-file commit endpoint, but no GitHub GraphQL API.
// Translate only the two read shapes; keep the portable file tree unchanged.
export function mapGiteeRequest(path: string) {
  if (path === '/graphql')
    throw new SyncError('sync.invalidSnapshot', 'blocked');
  return path
    .replace('/git/ref/heads/', '/branches/')
    .replace('/git/commits/', '/commits/');
}
export function normalizeGiteeResponse(path: string, data: unknown): unknown {
  if (!data || typeof data !== 'object')
    throw new SyncError('sync.invalidSnapshot', 'blocked');
  const value = data as Record<string, unknown>;
  if (path.includes('/git/ref/heads/')) {
    const commit = value.commit as { sha?: string } | undefined;
    if (!commit?.sha) throw new SyncError('sync.invalidSnapshot', 'blocked');
    return { object: { sha: commit.sha } };
  }
  if (path.includes('/git/commits/')) {
    const commit = value.commit as
      { tree?: { sha?: string }; message?: string } | undefined;
    if (
      !commit?.tree?.sha ||
      typeof commit.message !== 'string' ||
      !Array.isArray(value.parents)
    )
      throw new SyncError('sync.invalidSnapshot', 'blocked');
    return {
      tree: commit.tree,
      message: commit.message,
      parents: value.parents,
    };
  }
  return data;
}
export function prepareGiteeUpload(
  config: RemoteConfig,
  batchId: string,
  plan: ReturnType<typeof fileChangePlan>,
) {
  const actions = plan.changes.map((change) => ({
    action:
      'content' in change
        ? plan.existing.has(change.path)
          ? 'update'
          : 'create'
        : 'delete',
    path: change.path,
    ...('content' in change
      ? { content: change.content, encoding: 'text' }
      : {}),
    ...(plan.existing.has(change.path)
      ? { last_commit_id: '0'.repeat(40) }
      : {}),
  }));
  const body = {
    branch: config.branch,
    message: 'LifeLog · 更新时间记录\n\nTimeFlow-Batch: ' + batchId,
    actions,
  };
  // Never split a workspace into visible partial commits. Large workspaces can
  // still use CLI Git without changing their JSON format.
  if (
    actions.length > 1000 ||
    new TextEncoder().encode(JSON.stringify(body)).length > 8 * 1024 * 1024
  )
    throw new SyncError('sync.giteeCapacity', 'blocked');
  return body;
}
export async function publishGitee(
  config: RemoteConfig,
  request: GithubRequest,
  flight: Pick<Flight, 'expectedHead'>,
  prepared: ReturnType<typeof prepareGiteeUpload>,
): Promise<string | null> {
  const root = repoRoot(config);
  const actions = [];
  // last_commit_id is the FILE's last commit, not necessarily branch HEAD.
  // Pin all lookups to the immutable head used by our three-way merge.
  for (let offset = 0; offset < prepared.actions.length; offset += 6) {
    actions.push(
      ...(await Promise.all(
        prepared.actions.slice(offset, offset + 6).map(async (action) => {
          const exists = action.action !== 'create';
          let last: string | undefined;
          if (exists) {
            const history = await request<{ sha: string }[]>(
              root +
                '/commits?sha=' +
                encodeURIComponent(flight.expectedHead) +
                '&path=' +
                encodeURIComponent(action.path) +
                '&per_page=1',
            );
            if (
              !Array.isArray(history) ||
              !/^[a-f0-9]{40}$/.test(history[0]?.sha || '')
            )
              throw new SyncError('sync.invalidSnapshot', 'blocked');
            last = history[0].sha;
          }
          return {
            ...action,
            ...(last ? { last_commit_id: last } : {}),
          };
        }),
      )),
    );
  }
  const refPath = root + '/git/ref/heads/' + encodeURIComponent(config.branch);
  if (
    (await request<GitRef>(refPath, { cache: 'no-store' })).object.sha !==
    flight.expectedHead
  )
    return null;
  try {
    const result = await request<{ sha?: string }>(root + '/commits', {
      method: 'POST',
      body: JSON.stringify({
        ...prepared,
        actions,
      }),
    });
    if (!/^[a-f0-9]{40}$/.test(result.sha || ''))
      throw new SyncError('sync.publishUncertain', 'retry');
    return result.sha!;
  } catch (error) {
    if (
      error instanceof SyncError &&
      error.kind === 'blocked' &&
      error.code === 'sync.http' &&
      [400, 409, 422].includes(Number(error.params.status))
    ) {
      // Only a definitive rejection may clear a flight. Unknown outcomes keep
      // the batch ID so the common history recovery can confirm them later.
      if (
        (await request<GitRef>(refPath, { cache: 'no-store' })).object.sha !==
        flight.expectedHead
      )
        return null;
    }
    throw error;
  }
}
