import { uid } from './core.ts';
import { inspectEntryLayout } from './entry-upgrade.ts';
import { AppError } from './errors.ts';
import { repoRoot, type GithubRequest } from './github-snapshot.ts';
import {
  commitFiles,
  needsStaging,
  newUpload,
  uploadChanges,
  type Change,
} from './github-upload.ts';
import type { RemoteConfig } from './local-state.ts';
import { isGitRemote } from './remote-target.ts';
import { getPlatform } from './platform/index.ts';
import {
  repositoryVisibility,
  type WorkspaceReview,
} from './workspace-review.ts';
import { SyncError } from './sync-error.ts';

// No local workspace is an input to this commit. A lost acknowledgement
// needs no replay journal. A fresh read will find a complete old or new tree.
export async function upgradeRemote({
  files,
  head,
  target,
  token,
  request,
  check,
  liveHead,
  review,
  expectedWorkspaceId,
  signal,
}: {
  files: Record<string, string>;
  head: string;
  target: RemoteConfig;
  token: string;
  request: GithubRequest;
  check: () => Promise<void>;
  liveHead: () => Promise<string>;
  review: WorkspaceReview;
  expectedWorkspaceId?: string;
  signal?: AbortSignal;
}) {
  const git = getPlatform().git;
  const gitOnly = isGitRemote(target);
  // A concurrent old client could add a new record under a different ID.
  // Per-file Gitee API guards cannot protect this whole-tree conversion.
  if (
    (gitOnly || target.provider !== 'github') &&
    git?.objects(target)?.tip.head !== head
  )
    throw new AppError(
      gitOnly ? 'sync.gitUnavailable' : 'migration.gitRequired',
    );
  const plan = inspectEntryLayout(files);
  if (plan.duplicates.length) throw new AppError('migration.duplicates');
  if (!plan.daily || !plan.workspace || plan.current)
    throw new AppError('migration.invalid');
  if (
    expectedWorkspaceId &&
    plan.workspace.manifest.workspaceId !== expectedWorkspaceId
  )
    throw new SyncError(
      '已连接的仓库工作区发生变化。请确认仓库后使用“合并本机与仓库”。',
      'blocked',
    );
  const changes: Change[] = [];
  for (const [path, content] of Object.entries(plan.daily)) {
    if (content !== files[path])
      changes.push({ path, content, mode: '100644', type: 'blob' });
  }
  const days = changes.length - 1; // Exclude the updated manifest.
  for (const { from: path } of plan.moves)
    changes.push({ path, sha: null, mode: '100644', type: 'blob' });
  const visibility = gitOnly
    ? ('local' as const)
    : await request(repoRoot(target)).then(
        repositoryVisibility,
        () => 'unknown' as const,
      );
  await check();
  await review(
    {
      kind: 'upgrade',
      target: { ...target },
      visibility,
      count: plan.moves.length,
      days,
    },
    signal,
  );
  await check();
  if ((await liveHead()) !== head) throw new AppError('migration.changed');
  await check();
  const batchId = uid();
  if (gitOnly) {
    if (!git) throw new AppError('sync.unsupportedEndpoint');
    const pushed = await git.pushGit(
      target,
      head,
      batchId,
      changes,
      check,
      true,
    );
    if (pushed.status !== 'ok') throw new AppError('migration.changed');
    return plan.workspace;
  }
  const native = await git?.commit(
    target,
    token,
    head,
    batchId,
    changes,
    check,
    true,
  );
  if (native?.rejected !== undefined) throw new AppError('migration.changed');
  if (!native) {
    if (target.provider !== 'github')
      throw new AppError('migration.gitRequired');
    if (await needsStaging(changes)) {
      const oid = await uploadChanges(
        target,
        request,
        {
          expectedHead: head,
          batchId,
          upload: await newUpload(changes),
        },
        changes,
        check,
      );
      if (!oid) throw new AppError('migration.changed');
    } else {
      const reply = await commitFiles(target, request, head, batchId, changes);
      if (reply.rejected !== undefined) {
        if (/expected|head|changed|stale/i.test(reply.rejected))
          throw new AppError('migration.changed');
        throw new SyncError('sync.gitRejected', 'blocked');
      }
    }
  }
  return plan.workspace;
}
