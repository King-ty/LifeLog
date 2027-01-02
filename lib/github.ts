import {
  hasUserData,
  needsApproval,
  repositoryVisibility,
  guardReviewed,
  type WorkspaceReview,
  type UploadApproval,
} from './workspace-review.ts';
import { isolatedCapture, individualConflicts } from './conflict-scope.ts';
import { runLocal } from './sync-batches.ts';
import { verifyProgress } from './backup-format.ts';
import { downloadProgress } from './first-sync.ts';
import { integrateHistory, whileDownloading } from './history-live.ts';
import type { ReportDownload } from './history-download.ts';
import { DAY_FEATURE, entryPath } from './entry-path.ts';
import {
  clone,
  mergeWorkspaceSteps,
  validateWorkspace,
  mergeWorkspaces,
  uid,
  combineConflicts,
  type Workspace,
} from './core.ts';
import {
  readState,
  readRecordingView,
  transact,
  integrate,
  finishHistory,
  type RemoteConfig,
  joinRemoteState,
  workspaceDirty,
  remoteKey,
} from './browser-store.ts';
import { SyncError } from './sync-error.ts';
import { findReceipt } from './receipt-history.ts';
import {
  readSnapshot,
  workspaceSize,
  releaseSnapshotBodies,
  repoRoot as root,
  type SnapshotBase,
  type GitCommit,
  type GitRef,
  type GithubRequest,
} from './github-snapshot.ts';
import {
  commitFiles,
  commitRejection,
  planChanges,
  needsStaging,
  newUpload,
  uploadChanges,
  uploadSnapshot,
  type UploadProgress,
} from './github-upload.ts';
import type { Flight, LocalState } from './local-state.ts';
import { getPlatform } from './platform/index.ts';
import type { EntryUploadStore, UploadClaim } from './entry-upload.ts';
import { AppError, errorDescriptor, storedError } from './errors.ts';
import {
  isGitRemote,
  requireHostedRemote,
  type HostedRemote,
  remoteKeysEquivalent,
} from './remote-target.ts';
import {
  approveGitTarget,
  gitPort,
  gitTargetFailure,
  inspectGitTarget,
} from './git-target.ts';
const withSyncLock = <T>(work: (lock: object | null) => Promise<T>) =>
  getPlatform().syncLock.run(work);

const API = {
  github: 'https://api.github.com',
  gitee: 'https://gitee.com/api/v5',
};
type Auth =
  | string
  | { token: string; signal?: AbortSignal; check: () => Promise<void> };
export async function recoverSyncOwnership() {
  if (getPlatform().syncLock.supported())
    await withSyncLock(async (lock) => {
      if (lock) {
        const s = await readRecordingView();
        if (s.syncOwner)
          await (getPlatform().workspace.syncStatus ?? transact)((current) => {
            current.syncOwner = null;
          });
      }
    });
}
async function providerRequest<T>(
  path: string,
  auth: Auth,
  init: RequestInit = {},
  provider: HostedRemote['provider'] = 'github',
): Promise<T> {
  if (typeof auth !== 'string') {
    if (auth.signal?.aborted) throw new SyncError('sync.revoked', 'blocked');
    await auth.check();
  }
  const token = typeof auth === 'string' ? auth : auth.token;
  const gitee = provider === 'gitee' ? await import('./gitee.ts') : null;
  const signal =
    typeof auth === 'string' || !auth.signal
      ? AbortSignal.timeout(45000)
      : AbortSignal.any([auth.signal, AbortSignal.timeout(45000)]);
  let res: Response;
  const headers = new Headers(init.headers);
  headers.set(
    'Accept',
    provider === 'github' ? 'application/vnd.github+json' : 'application/json',
  );
  headers.set('Authorization', 'Bearer ' + token);
  headers.set('Content-Type', 'application/json');
  try {
    res = await getPlatform().fetch(
      API[provider] + (gitee ? gitee.mapGiteeRequest(path) : path),
      {
        ...init,
        headers,
        signal,
        redirect: 'error',
        credentials: 'omit',
      },
    );
  } catch {
    if (typeof auth !== 'string' && auth.signal?.aborted)
      throw new SyncError('sync.revoked', 'blocked');
    throw new SyncError('sync.network', 'retry');
  }
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const limited =
      res.status === 429 ||
      (res.status === 403 &&
        (res.headers.get('x-ratelimit-remaining') === '0' ||
          /rate.?limit|abuse/i.test(
            data &&
              typeof data === 'object' &&
              'message' in data &&
              typeof data.message === 'string'
              ? data.message
              : '',
          )));
    if (limited) {
      const retry = res.headers.get('retry-after');
      const reset =
        Number(res.headers.get('x-ratelimit-reset') || 0) * 1000 - Date.now();
      const wait = retry
        ? Number.isFinite(Number(retry))
          ? Number(retry) * 1000
          : Date.parse(retry) - Date.now()
        : reset;
      throw new SyncError(
        'sync.rateLimited',
        'retry',
        Math.max(60000, Number.isFinite(wait) ? wait : 0),
      );
    }
    throw new SyncError(
      res.status === 401
        ? 'sync.unauthorized'
        : res.status === 403
          ? 'sync.forbidden'
          : res.status === 404
            ? 'sync.notFound'
            : 'sync.http',
      res.status >= 500 ? 'retry' : 'blocked',
      0,
      { status: res.status },
    );
  }
  return (gitee ? gitee.normalizeGiteeResponse(path, data) : data) as T;
}
async function checkAuth(auth: Auth) {
  if (typeof auth === 'string') return;
  if (auth.signal?.aborted) throw new SyncError('sync.revoked', 'blocked');
  await auth.check();
}
// Hosted targets always yield a head OID (missing branches fail closed);
// git-only targets yield null for an empty, still-unborn branch.
async function branchHead(
  config: RemoteConfig,
  auth: Auth,
): Promise<string | null> {
  if (isGitRemote(config)) {
    const git = gitPort();
    await checkAuth(auth);
    const fetched = await git.fetchGit(config);
    await checkAuth(auth);
    return fetched.status === 'empty' ? null : fetched.head;
  }
  if (!(typeof auth === 'string' ? auth : auth.token).trim())
    throw new Error('请填写仅用于此仓库的访问令牌');
  if (!config.owner || !config.repo || !config.branch)
    throw new Error('请填写仓库所有者、名称和分支');
  const git = getPlatform().git;
  if (git) {
    if (typeof auth !== 'string') await auth.check();
    const tip = await git.fetch(
      config,
      typeof auth === 'string' ? auth : auth.token,
    );
    if (typeof auth !== 'string') await auth.check();
    if (tip) return tip;
  }
  const ref = await providerRequest<GitRef>(
    root(config) + '/git/ref/heads/' + encodeURIComponent(config.branch),
    auth,
    { cache: 'no-store' },
    config.provider,
  );
  const head = ref?.object?.sha;
  if (!head || !/^[a-zA-Z0-9_-]{1,80}$/.test(head))
    throw new SyncError('sync.invalidSnapshot', 'blocked');
  return head;
}
async function hostedHead(config: RemoteConfig, auth: Auth): Promise<string> {
  const head = await branchHead(config, auth);
  if (head === null) throw new SyncError('sync.emptyRepository', 'blocked');
  return head;
}

export async function readRemote(
  config: RemoteConfig,
  token: Auth,
  cached?: SnapshotBase,
) {
  return readAtHead(config, token, await branchHead(config, token), cached);
}
async function readAtHead(
  config: RemoteConfig,
  token: Auth,
  head: string | null,
  cached?: SnapshotBase,
): Promise<{ head: string | null; workspace: SnapshotBase['workspace'] }> {
  const request = <T>(path: string, auth: Auth, init?: RequestInit) => {
    const hosted = requireHostedRemote(config);
    return providerRequest<T>(path, auth, init, hosted.provider);
  };
  if (head === null) return { head: null, workspace: null };
  return {
    head,
    workspace:
      cached &&
      !cached.partialDays &&
      cached.head === head &&
      cached.workspace &&
      cached.workspace.manifest.requiredFeatures.includes(DAY_FEATURE)
        ? clone(cached.workspace)
        : await readSnapshot(
            config,
            (path, init) => request(path, token, init),
            head,
            async () => {
              if (typeof token !== 'string') {
                if (token.signal?.aborted)
                  throw new SyncError('sync.revoked', 'blocked');
                await token.check();
              }
            },
            cached,
          ),
  };
}
export type SyncOptions = {
  review?: WorkspaceReview;
  automatic?: boolean;
  forceJoin?: boolean;
  requestedAt?: number;
  expectedRemoteKey?: string;
  expectedConnectionRevision?: number;
  signal?: AbortSignal;
  credentialValid?: () => boolean;
  onCaptured?: (w: Workspace) => void;
  onDownload?: (progress: import('./local-state.ts').DownloadProgress) => void;
};
// Authorization is local to the selected connection. Git and API writes
// pass this gate before a flight is created, including resumed uploads.
async function approveUpload(
  token: string,
  options: SyncOptions,
  current: LocalState,
  guard: (s: LocalState) => void,
  merge = false,
  differentWorkspace = false,
) {
  const config = current.remote!;
  const key = remoteKey(config);
  const auth: Auth = {
    token,
    signal: options.signal,
    check: async () => guard(await readRecordingView()),
  };
  const status = getPlatform().workspace.syncStatus ?? transact;
  const persistApproval = async (approval: UploadApproval) => {
    await status((s) => {
      guard(s);
      if (merge) guardReviewed(current, s);
      s.approvedTarget = approval;
    });
  };
  if (isGitRemote(config)) {
    const approval = await approveGitTarget({
      config,
      state: current,
      options,
      guardReviewed: async () =>
        guardReviewed(current, await readRecordingView()),
      merge,
      differentWorkspace,
      check: () => checkAuth(auth),
      persist: persistApproval,
    });
    return approval;
  }
  const visibility = await providerRequest<unknown>(
    root(config),
    auth,
    {},
    config.provider,
  ).then(repositoryVisibility, () => 'unknown' as const);
  await auth.check();
  const approval: UploadApproval = { key, visibility };
  if (merge || needsApproval(current.approvedTarget, approval)) {
    if (!options.review) throw new AppError('review.cancelled');
    await options.review(
      merge
        ? {
            kind: 'merge',
            target: config,
            original: current,
            visibility,
            ...(differentWorkspace ? { differentWorkspace: true } : {}),
          }
        : { kind: 'upload', target: config, visibility },
      options.signal,
    );
    const now = await readRecordingView();
    guard(now);
    if (merge) guardReviewed(current, now);
  }
  if (
    current.approvedTarget?.key !== key ||
    current.approvedTarget.visibility !== visibility
  ) {
    await persistApproval(approval);
    return approval;
  }
  return current.approvedTarget;
}

// This never publishes. Only a damaged sparse base requires a read from
// the selected repository, and only the previously acknowledged tree counts.
export async function fullWorkspaceCheck(credential: (key: string) => string) {
  return withSyncLock(async (lock) => {
    if (!lock) throw new SyncError('sync.busy', 'busy');
    const { checkFiles } = getPlatform().workspace;
    const state = checkFiles
      ? await checkFiles(async (local) => {
          const config = local.remote;
          const key = remoteKey(config);
          if (
            !config ||
            local.linkedRemoteKey !== key ||
            !local.baselineHead ||
            local.linkedWorkspaceId !== local.workspace.manifest.workspaceId
          )
            throw new AppError('sync.baseInvalid');
          const token = isGitRemote(config) ? '' : credential(key);
          if (!isGitRemote(config) && !token)
            throw new AppError('sync.tokenRequired');
          const auth = {
            token,
            check: async () => {
              if (!isGitRemote(config) && credential(key) !== token)
                throw new SyncError('sync.revoked', 'blocked');
            },
          };
          // Fetch pins the immutable tree in the native Git cache. Never
          // substitute the latest tip for a different, unavailable base.
          const tip = await branchHead(config, auth);
          if (!tip) throw new AppError('sync.baseInvalid');
          return (await readAtHead(config, auth, local.baselineHead)).workspace;
        })
      : await readState({ withBaseline: true, withJoinBackups: true });
    if (state.historyRemaining || state.historyProgress)
      throw new AppError('storage.incomplete');
    const workspace = validateWorkspace(state.workspace);
    return {
      entries: workspace.entries.length,
      workspaceId: workspace.manifest.workspaceId,
      revision: state.revision,
      pending: !!state.remote && workspaceDirty(state),
      ...workspaceSize(workspace),
    };
  });
}

export async function syncGithub(token: string, options: SyncOptions = {}) {
  return withSyncLock(async (lock) => {
    if (!lock) throw new SyncError('sync.busy', 'busy', 2000);
    // Check the stored dirty markers and remote ref before opening history.
    // The same proof is required for a button click, CLI and background job.
    const platform = getPlatform();
    const before = platform.workspace.readView
      ? await readRecordingView()
      : await readState();
    if (options.automatic) {
      if (before.autoSync === false) return before;
      if (
        before.autoBlocked &&
        !(
          before.autoBlockedError?.code === 'sync.conflicts' &&
          individualConflicts(before.conflicts)
        )
      )
        throw new SyncError(
          storedError(before.autoBlocked, before.autoBlockedError),
          'blocked',
        );
      if ((before.nextAutoAttemptAt || 0) > Date.now())
        throw new SyncError(
          'sync.waiting',
          'retry',
          before.nextAutoAttemptAt! - Date.now(),
        );
      const last = Date.parse(before.lastSyncedAt || '') || 0;
      if (
        !workspaceDirty(before) &&
        last &&
        last <= Date.now() &&
        last >= (options.requestedAt ?? Date.now())
      )
        return before;
    }
    const selectedKey = options.expectedRemoteKey ?? remoteKey(before.remote);
    const selectedRevision =
      options.expectedConnectionRevision ?? (before.connectionRevision || 0);
    const owner = uid();
    let claimed = false;
    let observedHead: string | null | undefined;
    const largeLocal =
      before.workspace.entryWindow &&
      (before.workspace.entryWindow.total > 1024 || !!before.initialUpload) &&
      !before.baselineHead &&
      !before.historyRemaining &&
      !before.linkedWorkspaceId &&
      !before.recoveryPending &&
      !before.conflicts.length &&
      (!options.forceJoin || !!before.initialUpload) &&
      platform.workspace.bulk &&
      platform.workspace.syncStatus !== undefined;
    const status = platform.workspace.syncStatus ?? transact;
    const incremental =
      before.remote &&
      before.linkedRemoteKey === selectedKey &&
      before.workspace.manifest.requiredFeatures.includes(DAY_FEATURE)
        ? platform.workspace.entryUploads
        : undefined;
    try {
      if (
        !options.forceJoin &&
        before.remote &&
        !before.recoveryPending &&
        !before.historyRemaining &&
        !before.historyProgress &&
        before.baselineHead &&
        before.lastSyncedAt &&
        !before.conflicts.length &&
        !before.autoBlocked &&
        !before.autoFailures &&
        !before.syncOwner &&
        (!workspaceDirty(before) || incremental) &&
        (!before.linkedRemoteKey || before.linkedRemoteKey === selectedKey) &&
        (!before.linkedWorkspaceId ||
          before.linkedWorkspaceId === before.workspace.manifest.workspaceId)
      ) {
        const ensureCurrent = (s: typeof before) => {
          if (
            remoteKey(s.remote) !== selectedKey ||
            (s.connectionRevision || 0) !== selectedRevision ||
            s.workspace.manifest.workspaceId !==
              before.workspace.manifest.workspaceId
          )
            throw new SyncError('sync.connectionChanged', 'blocked');
          if (options.signal?.aborted || options.credentialValid?.() === false)
            throw new SyncError('sync.revoked', 'blocked');
        };
        const head = await branchHead(before.remote, {
          token,
          signal: options.signal,
          check: async () => ensureCurrent(before),
        });
        const current = await readRecordingView();
        ensureCurrent(current);
        if (current.baselineHead === before.baselineHead) observedHead = head;
        if (
          head === before.baselineHead &&
          current.baselineHead === head &&
          !current.conflicts.length &&
          !workspaceDirty(current)
        )
          return current;
        if (
          incremental &&
          head &&
          head !== before.baselineHead &&
          current.baselineHead === before.baselineHead &&
          !current.conflicts.length &&
          !workspaceDirty(current) &&
          !current.syncOwner
        ) {
          const store = await incremental();
          if (store.receive) {
            const config = before.remote;
            const { pullEntries } = await import('./entry-pull.ts');
            const saved = await pullEntries({
              config,
              head,
              previous: before.baselineHead,
              key: selectedKey,
              manual: !options.automatic,
              view: current,
              check: ensureCurrent,
              receive: store.receive,
              request: (path, init) =>
                providerRequest(
                  path,
                  {
                    token,
                    signal: options.signal,
                    check: async () => ensureCurrent(current),
                  },
                  init,
                  requireHostedRemote(config).provider,
                ),
            });
            if (saved) return saved;
          }
        }
        if (
          incremental &&
          head === before.baselineHead &&
          current.baselineHead === head
        ) {
          await approveUpload(token, options, current, ensureCurrent);
          const approved = await readRecordingView();
          ensureCurrent(approved);
          const result = await publishPending({
            config: before.remote,
            token,
            options,
            owner,
            head,
            store: await incremental(),
            current: approved,
            ensureCurrent,
            ownership: (active) => {
              claimed = active;
            },
          });
          if (result?.saved) return result.saved;
          if (result?.stale) observedHead = undefined;
        }
      }
      const claimedState = await (largeLocal ? status : transact)((s) => {
        if (
          remoteKey(s.remote) !== selectedKey ||
          (s.connectionRevision || 0) !== selectedRevision
        )
          throw new SyncError('sync.connectionChanged', 'blocked');
        if (options.signal?.aborted || options.credentialValid?.() === false)
          throw new SyncError('sync.revoked', 'blocked');
        s.syncOwner = owner;
      });
      claimed = true;
      const integrated = await syncUnlocked(
        token,
        owner,
        options,
        observedHead,
        false,
        undefined,
        largeLocal ? claimedState : undefined,
      );
      await releaseSnapshotBodies();
      if (!integrated.historyRemaining)
        await getPlatform().syncCache.finishDownload(selectedKey);
      return integrated;
    } catch (error) {
      const failure =
        error instanceof SyncError
          ? error
          : new SyncError(
              errorDescriptor(error) ||
                (error instanceof Error ? error.message : '同步失败'),
              'blocked',
            );
      let isolated = false;
      const failed = await status((s) => {
        if (
          (claimed ? s.syncOwner !== owner : !!s.syncOwner) ||
          (s.workspace.manifest.workspaceId !==
            before.workspace.manifest.workspaceId &&
            !(
              claimed &&
              s.historyProgress?.key === selectedKey &&
              s.historyProgress.ready
            )) ||
          options.signal?.aborted ||
          options.credentialValid?.() === false ||
          remoteKey(s.remote) !== selectedKey ||
          (s.connectionRevision || 0) !== selectedRevision
        )
          return;
        if (
          failure.code === 'sync.conflicts' &&
          s.conflicts.length &&
          individualConflicts(s.conflicts)
        ) {
          isolated = true;
          s.autoBlocked = null;
          s.autoBlockedError = null;
          s.autoFailures = 0;
          s.nextAutoAttemptAt = 0;
        } else if (failure.kind === 'blocked') {
          s.autoBlocked = failure.message;
          s.autoBlockedError = errorDescriptor(failure);
        } else if (failure.kind === 'retry') {
          s.autoFailures = (s.autoFailures || 0) + 1;
          failure.retryAfterMs = Math.max(
            failure.retryAfterMs,
            [5000, 15000, 30000, 60000, 120000, 300000][
              Math.min(s.autoFailures - 1, 5)
            ],
          );
          s.nextAutoAttemptAt = Date.now() + failure.retryAfterMs;
        }
      });
      if (isolated && options.automatic) return failed;
      throw failure;
    } finally {
      if (claimed)
        await status((s) => {
          if (s.syncOwner === owner) s.syncOwner = null;
        });
    }
  });
}
// The fast path only runs after checking the live branch. A different
// head, an unsupported change or a stale compare-and-swap falls through to
// the normal merge. Losing the response must leave a recoverable journal.
type PendingBatch = NonNullable<Awaited<ReturnType<EntryUploadStore['begin']>>>;
async function pushPending(
  config: RemoteConfig,
  auth: Exclude<Auth, string>,
  head: string,
  { batchId, changes, existing, checkpoint }: PendingBatch,
  prepared?: ReturnType<typeof import('./gitee.ts').prepareGiteeUpload>,
): Promise<
  | { oid: string; actual?: Workspace; rejected?: undefined }
  | { rejected: string }
> {
  if (isGitRemote(config)) {
    const pushed = await gitPort().pushGit(
      config,
      head,
      batchId,
      changes,
      auth.check,
    );
    if (pushed.status === 'ok') return { oid: pushed.oid };
    if (pushed.status === 'rejected')
      return { rejected: 'expected head changed' };
    // A missing acknowledgement is not proof of failure. Retain the flight.
    throw new SyncError('sync.gitUnavailable', 'retry', 0, {
      transport: 'git.pushUnavailable',
    });
  }
  const git = await getPlatform().git?.commit(
    config,
    auth.token,
    head,
    batchId,
    changes,
    auth.check,
  );
  if (git) return git;
  const request: GithubRequest = (path, init) =>
    providerRequest(path, auth, init, config.provider);
  if (config.provider !== 'gitee') {
    if (!(await needsStaging(changes)))
      return commitFiles(config, request, head, batchId, changes);
    // An API page is not a visible commit. Reuse the resumable tree builder
    // after ruling out a native publication, keeping one expected branch head.
    const upload = await newUpload(changes);
    await checkpoint(upload);
    const oid = await uploadChanges(
      config,
      request,
      { expectedHead: head, batchId, upload },
      changes,
      checkpoint,
    );
    return oid ? { oid } : { rejected: 'expected head changed' };
  }
  const { publishGitee, prepareGiteeUpload } = await import('./gitee.ts');
  const oid = await publishGitee(
    config,
    request,
    { expectedHead: head },
    prepared ?? prepareGiteeUpload(config, batchId, { changes, existing }),
  );
  if (!oid) return { rejected: 'expected head changed' };
  const commit = await request<GitCommit>(root(config) + '/git/commits/' + oid);
  if (commit.parents?.length === 1 && commit.parents[0].sha === head)
    return { oid };
  const actual = await readSnapshot(config, request, oid, auth.check);
  if (!actual) throw new SyncError('sync.invalidSnapshot', 'blocked');
  return { oid, actual };
}

async function publishPending({
  config,
  token,
  options,
  owner,
  head,
  store,
  current,
  ensureCurrent,
  ownership,
}: {
  config: RemoteConfig;
  token: string;
  options: SyncOptions;
  owner: string;
  head: string;
  store: EntryUploadStore;
  current: LocalState;
  ensureCurrent: (s: LocalState) => void;
  ownership: (claimed: boolean) => void;
}) {
  const claim: UploadClaim = {
    owner,
    manual: !options.automatic,
    key: remoteKey(config),
    head,
    check: ensureCurrent,
  };
  // A hosted Gitee request must fit one atomic commit. Check before
  // persisting the flight, unless a native Git upload is available.
  let prepared:
    | ReturnType<typeof import('./gitee.ts').prepareGiteeUpload>
    | undefined;
  if (
    !isGitRemote(config) &&
    config.provider === 'gitee' &&
    getPlatform().git?.objects(config)?.tip.head !== head
  ) {
    const { prepareGiteeUpload } = await import('./gitee.ts');
    claim.preflight = (id, plan) => {
      prepared = prepareGiteeUpload(config, id, plan);
    };
  }
  const batch = await store.begin(claim, current);
  if (!batch) return;
  ownership(true);
  options.onCaptured?.(current.workspace);
  const auth: Auth = {
    token,
    signal: options.signal,
    check: async () => {
      const live = await readRecordingView();
      ensureCurrent(live);
      if (
        live.syncOwner !== owner ||
        live.baselineHead !== head ||
        (options.automatic && live.autoSync === false)
      )
        throw new SyncError('sync.connectionChanged', 'blocked');
    },
  };
  const result = await pushPending(config, auth, head, batch, prepared);
  const validatedFlight = (s: typeof current) => {
    ensureCurrent(s);
    if (s.syncOwner !== owner || s.flight?.batchId !== batch.batchId)
      throw new AppError('sync.uploadInvalid');
    return s.flight;
  };
  if (result.rejected !== undefined) {
    const stale = /expected|head|changed|stale/i.test(result.rejected);
    await transact((s) => {
      validatedFlight(s);
      s.flight = null;
      if (stale) s.syncOwner = null;
    });
    if (!stale) throw commitRejection(result.rejected);
    ownership(false);
    return { stale: true };
  }
  // Gitee's file guards can accept an unrelated concurrent commit. When
  // that happens read the actual result before advancing the merge base.
  const saved =
    (result.actual ? null : await batch.confirm(result.oid)) ??
    (await transact((s) => {
      const flight = validatedFlight(s);
      integrate(
        s,
        flight.captured,
        result.actual ?? flight.sent,
        result.oid,
        true,
      );
      s.syncOwner = null;
    }));
  ownership(false);
  await releaseSnapshotBodies();
  return { saved };
}
async function syncUnlocked(
  token: string,
  owner: string,
  options: SyncOptions,
  observedHead?: string | null,
  partial = false,
  issued?: ReadonlySet<string>,
  initialView?: LocalState,
): Promise<LocalState> {
  let original = initialView ?? (await readState());
  if (
    partial &&
    (!original.historyProgress?.ready ||
      !original.baseline ||
      !original.historyRemaining ||
      (original.autoSync === false && !original.flight))
  )
    return original;
  // A crash between publication and acknowledgement must be reconciled on
  // the same small projection before processing more historical records.
  if (!partial && original.historyRemaining && original.flight) {
    if (!original.historyProgress?.ready || !original.baseline)
      throw new SyncError('sync.baseInvalid', 'blocked');
    await syncUnlocked(token, owner, options, undefined, true);
    original = await readState();
    if (original.flight) throw new SyncError('sync.publishUncertain', 'retry');
  }
  const receive = partial ? integrateHistory : integrate;
  const projected = () =>
    partial
      ? new Set(
          [
            original.workspace,
            original.baseline,
            original.flight?.sent,
            original.flight?.captured,
          ].flatMap((w) => w?.entries.map(entryPath) ?? []),
        )
      : undefined;
  if (!partial) options.onCaptured?.(original.workspace);
  if (!original.remote) throw new Error('请先保存仓库配置');
  if (
    original.conflicts.length &&
    (!individualConflicts(original.conflicts) ||
      options.forceJoin ||
      !original.baseline)
  )
    throw new SyncError('sync.conflictScope', 'blocked');
  const config = original.remote;
  const gitOnly = isGitRemote(config);
  const request = <T>(path: string, auth: Auth, init?: RequestInit) => {
    const hosted = requireHostedRemote(config);
    return providerRequest<T>(path, auth, init, hosted.provider);
  };
  const auth: Auth = {
    token,
    signal: options.signal,
    check: async () => {
      guard(await readRecordingView());
    },
  };
  let workspaceId = original.workspace.manifest.workspaceId;
  const connectionKey = remoteKey(config);
  const connectionRevision = original.connectionRevision || 0;
  const movingRepository =
    !!original.linkedRemoteKey &&
    !(await remoteKeysEquivalent(original.linkedRemoteKey, connectionKey));
  // On first link to a git-only target, fail closed with a clear reason before
  // parsing any workspace data (writes are independently gated as well).
  if (gitOnly && original.approvedTarget?.key !== connectionKey) {
    const inspected = await inspectGitTarget(config);
    const failure = gitTargetFailure(inspected.kind);
    if (failure) throw failure;
  }
  if (movingRepository && !options.forceJoin)
    throw new Error(
      '已更换数据仓库，请确认后使用“合并本机与仓库”迁入当前工作区',
    );
  const guard = (s: Awaited<ReturnType<typeof readState>>) => {
    if (
      options.signal?.aborted ||
      options.credentialValid?.() === false ||
      s.syncOwner !== owner ||
      (s.connectionRevision || 0) !== connectionRevision ||
      s.workspace.manifest.workspaceId !== workspaceId ||
      remoteKey(s.remote) !== connectionKey
    )
      throw new Error('工作区或连接在同步期间变化，已停止应用旧结果');
  };
  let upgraded = false;
  let approved = false,
    reviewedMerge = false;
  const reviewTarget = async (
    s: LocalState,
    merge = false,
    differentWorkspace = false,
  ) => {
    if (approved && (!merge || reviewedMerge)) return;
    await approveUpload(token, options, s, guard, merge, differentWorkspace);
    if (merge) reviewedMerge = true;
    approved = true;
  };
  const channel = {
    config,
    token,
    guard,
    check: auth.check,
    signal: options.signal,
    request: (<T>(path: string, init?: RequestInit) =>
      request<T>(path, auth, init)) as GithubRequest,
  };
  if (original.initialUpload) {
    const session = await getPlatform().workspace.bulk?.();
    if (!session || original.recoveryPending || movingRepository)
      throw new SyncError('sync.uploadInvalid', 'blocked');
    try {
      const { recoverInitial } = await import('./initial-upload.ts');
      observedHead = await branchHead(config, auth);
      const saved = await recoverInitial(
        channel,
        session,
        observedHead,
        original,
      );
      if (saved) return saved;
      original = await readRecordingView();
      guard(original);
      initialView = original;
    } finally {
      await session.dispose().catch(() => {});
    }
  }
  if (original.recoveryPending) {
    // Never use the imported baseline to satisfy readAtHead's cache shortcut.
    // A converted backup can refer to a pre-day commit. Verify its logical
    // contents without writing a migration or treating the old tree as daily.
    const legacyHeads = new Set<string>();
    const verification: SnapshotBase = {
      head: null,
      workspace: null,
      upgrade:
        !options.automatic && options.review
          ? async (files, head) => {
              const { inspectEntryLayout } = await import('./entry-upgrade.ts');
              const plan = inspectEntryLayout(files);
              if (plan.duplicates.length)
                throw new AppError('migration.duplicates');
              if (!plan.workspace || plan.current)
                throw new AppError('migration.invalid');
              legacyHeads.add(head);
              return plan.workspace;
            }
          : undefined,
    };
    const live = await readRemote(config, auth, verification);
    const saved = original.baselineHead;
    const replaced =
      live.workspace && live.workspace.manifest.workspaceId !== workspaceId;
    if (replaced && !options.forceJoin)
      throw new SyncError(
        '已连接的仓库工作区发生变化。请确认仓库后使用“合并本机与仓库”。',
        'blocked',
      );
    if (!live.workspace) throw new SyncError('backup.unverified', 'blocked');
    const confirmed =
      replaced || !saved
        ? null
        : saved === live.head
          ? live.workspace
          : (await readAtHead(config, auth, saved, verification)).workspace;
    if (!replaced)
      await verifyProgress(
        original,
        connectionKey,
        workspaceId,
        live.workspace,
        confirmed,
      );
    if (replaced && hasUserData(original.workspace))
      await reviewTarget(original, true, true);
    await transact(
      (s) => {
        guard(s);
        if (replaced) guardReviewed(original, s);
        if (!s.recoveryPending || s.baselineHead !== saved)
          throw new AppError('sync.connectionChanged');
        delete s.recoveryPending;
        if (replaced) {
          s.baseline = null;
          s.baselineHead = null;
          s.flight = null;
        }
        if (confirmed) {
          s.baseline = confirmed;
          // Require the normal, separately approved repository migration.
          if (saved && legacyHeads.has(saved)) s.baselineHead = null;
        }
      },
      { withBaseline: true },
    );
    original = await readState();
    observedHead = live.head;
  }
  const saveUpload = (batchId: string) => async (progress: UploadProgress) => {
    if (
      await getPlatform().workspace.saveUploadProgress?.(
        batchId,
        progress,
        guard,
      )
    )
      return;
    await transact((s) => {
      guard(s);
      if (s.flight?.batchId !== batchId)
        throw new SyncError('sync.uploadInvalid', 'blocked');
      s.flight.upload = progress;
    });
  };
  if (original.flight) {
    observedHead = undefined;
    const flight = original.flight;
    const head = await branchHead(config, auth);
    const guardFlight = (s: LocalState) => {
      guard(s);
      if (
        s.flight?.batchId !== flight.batchId ||
        s.flight.expectedHead !== flight.expectedHead
      )
        throw new SyncError('sync.uploadInvalid', 'blocked');
    };
    if (gitOnly && head === null) {
      // The branch is still unborn, so an init batch never reached the remote.
      await transact((s) => {
        guardFlight(s);
        s.flight = null;
      });
    } else if (head !== null && flight.upload && head === flight.expectedHead) {
      const current = await readAtHead(config, auth, head, {
        head: original.baselineHead,
        workspace: original.baseline,
        partialDays: projected(),
      });
      await reviewTarget(original);
      const oid = await uploadSnapshot(
        config,
        (path, init) => request(path, auth, init),
        flight,
        current.workspace,
        saveUpload(flight.batchId),
      );
      if (oid)
        return transact((s) => {
          guardFlight(s);
          receive(s, flight.captured, flight.sent, oid, true);
        });
      // A competing writer won the final compare-and-swap. Start a fresh merge.
      await transact((s) => {
        guardFlight(s);
        s.flight = null;
      });
    } else if (head === null) {
      // Hosted targets never produce an unborn branch; stay defensive.
      throw new SyncError('sync.emptyRepository', 'blocked');
    } else {
      const objects = getPlatform().git?.objects(config);
      const accepted = await findReceipt({
        flight,
        head,
        connectionKey,
        connectionRevision,
        workspaceId,
        read: async (id) => {
          if (objects) {
            await auth.check();
            const cached = await objects.commit(id);
            if (cached) return cached;
          }
          return request<GitCommit>(root(config) + '/git/commits/' + id, auth);
        },
      });
      if (accepted) {
        const recovered = await readSnapshot(
          config,
          (path, init) => request(path, auth, init),
          accepted,
          () => auth.check(),
          partial
            ? {
                head: null,
                workspace: original.baseline,
                partialDays: projected(),
              }
            : undefined,
        );
        if (!recovered || recovered.manifest.workspaceId !== workspaceId)
          throw new SyncError('sync.invalidSnapshot', 'blocked');
        await transact((s) => {
          guardFlight(s);
          receive(s, flight.captured, recovered, accepted, true);
        });
      } else
        await transact((s) => {
          guardFlight(s);
          s.flight = null;
        });
    }
    original = await readState();
  }
  let local = clone(original.workspace),
    base = clone(original.baseline);
  let previewReady = !!original.historyProgress?.ready;
  const report: ReportDownload = async (status, preview, persist) => {
    options.onDownload?.(status);
    if (!persist || initialView) return;
    // Do not turn a populated local workspace into an incomplete one before
    // the user has had the opportunity to export the pre-join revision.
    const joining = !original.baseline && !previewReady;
    if (joining && !reviewedMerge) {
      if (!preview) return;
      const current = await readState();
      guard(current);
      if (!current.historyProgress?.ready && !current.baseline) {
        original = current;
        if (hasUserData(current.workspace))
          await reviewTarget(
            current,
            true,
            movingRepository ||
              (!!preview &&
                preview.manifest.workspaceId !==
                  current.workspace.manifest.workspaceId),
          );
      }
    }
    const saved = await transact(
      (s) => {
        guard(s);
        if (
          joining &&
          !s.historyProgress?.ready &&
          !s.baseline &&
          hasUserData(s.workspace)
        ) {
          if (!reviewedMerge) throw new AppError('backup.staleReview');
          if (!s.historyProgress) guardReviewed(original, s);
        }
        // A live receipt can overtake the background tree. Its own verified
        // head wins until the outer pass rechecks the branch.
        if (s.flight) return;
        if (
          s.historyProgress?.ready &&
          s.historyProgress.head !== status.head
        ) {
          s.historyProgress = {
            ...status,
            head: s.historyProgress.head,
            ready: true,
          };
          s.historyRemaining = status.total - status.downloaded;
          return;
        }
        downloadProgress(s, status, preview);
      },
      { withBaseline: true, withJoinBackups: true },
    );
    workspaceId = saved.workspace.manifest.workspaceId;
    previewReady = !!saved.historyProgress?.ready;
  };
  const review = options.review;
  const upgrade: SnapshotBase['upgrade'] =
    !partial && !options.automatic && review
      ? async (files, head) => {
          if (
            original.flight ||
            original.historyRemaining ||
            original.conflicts.length
          )
            throw new AppError('migration.pending');
          const check = async () => {
            const current = await readRecordingView();
            guard(current);
            guardReviewed(original, current);
          };
          const { upgradeRemote } = await import('./remote-upgrade.ts');
          const converted = await upgradeRemote({
            files,
            head,
            target: config,
            token,
            check,
            signal: options.signal,
            request: async (path, init) => {
              await check();
              return request(path, auth, init);
            },
            liveHead: () => hostedHead(config, auth),
            expectedWorkspaceId:
              !options.forceJoin &&
              (original.linkedWorkspaceId || original.baseline)
                ? workspaceId
                : undefined,
            review: async (prompt, signal) => {
              await review(prompt, signal);
              // If the branch write succeeds but its acknowledgement is lost,
              // even the next sync must ask before uploading any local data.
              if (original.approvedTarget)
                original = await transact(
                  (s) => {
                    guard(s);
                    guardReviewed(original, s);
                    delete s.approvedTarget;
                  },
                  { withBaseline: true },
                );
            },
          });
          upgraded = true;
          return converted;
        }
      : undefined;
  const nonEmpty = (h: string | null): string => {
    if (h === null) throw new SyncError('sync.invalidSnapshot', 'blocked');
    return h;
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    const initial =
      !partial &&
      !movingRepository &&
      (!!original.historyRemaining ||
        (!original.baseline && !original.linkedWorkspaceId));
    const open = initial && getPlatform().workspace.bulk;
    const capture: {
      session?: import('./bulk-workspace.ts').BulkSession;
      rows?: import('./entry-pages.ts').EntryPages;
    } = {};
    let head: string | null, remote: Workspace | null;
    try {
      ({ head, workspace: remote } = await readAtHead(
        config,
        auth,
        attempt === 0 && observedHead !== undefined
          ? observedHead
          : await branchHead(config, auth),
        {
          head: original.baselineHead,
          workspace: original.baseline,
          partialDays: projected(),
          download: initial ? report : undefined,
          forcePages: !!initialView,
          openPages: open
            ? async () => {
                capture.session = await open();
                capture.rows = capture.session?.table();
                return capture.rows;
              }
            : undefined,
          upgrade: attempt === 0 ? upgrade : undefined,
          duringHistory:
            initial && !initialView && options.automatic
              ? (fetchHistory, head) =>
                  whileDownloading(head, fetchHistory, (ids) =>
                    syncUnlocked(token, owner, options, undefined, true, ids),
                  )
              : undefined,
        },
      ));
      if (
        capture.session &&
        capture.rows &&
        remote &&
        (!upgraded || attempt > 0)
      ) {
        const view = await readRecordingView();
        guard(view);
        if (
          !view.historyProgress?.ready &&
          !reviewedMerge &&
          (hasUserData(view.workspace) ||
            !!view.workspace.entryWindow?.total) &&
          (capture.rows.count || hasUserData(remote))
        )
          await reviewTarget(
            view,
            true,
            movingRepository ||
              remote.manifest.workspaceId !==
                view.workspace.manifest.workspaceId,
          );
        const source = await capture.session.current(options.signal);
        guard(source.state);
        if (!source.state.historyProgress?.ready)
          guardReviewed(view, source.state);
        const { mergeInitial } = await import('./bulk-merge.ts');
        const joined = await mergeInitial(
          capture.session,
          source,
          remote,
          capture.rows,
          nonEmpty(head),
        );
        if ((await branchHead(config, auth)) !== head) continue;
        await auth.check();
        const saved = await capture.session.commit(source, joined);
        return saved;
      }
    } finally {
      await capture.session?.dispose().catch(() => {});
    }
    if (initialView && initial && !remote && open && !upgraded) {
      const view = await readRecordingView();
      guard(view);
      await reviewTarget(view);
      const session = await open();
      if (session) {
        try {
          const { uploadInitial } = await import('./initial-upload.ts');
          const saved = await uploadInitial(channel, session, head);
          if (saved) return saved;
          continue;
        } finally {
          await session.dispose().catch(() => {});
        }
      }
    }
    if (initialView && (!remote || (!capture.rows && !upgraded))) {
      return syncUnlocked(token, owner, options, head);
    }
    // A separate conversion authorizes neither a local upload nor a merge.
    // Read the actual new tip, even if another client committed immediately.
    if (upgraded && !attempt) continue;
    if (partial && base && remote) {
      // A peer may have moved an ID to an unloaded day. Its old day no
      // longer tells us where it went. Let the full pass reconcile it.
      const ids = new Set(remote.entries.map((e) => e.id));
      if (base.entries.some((e) => !ids.has(e.id))) return original;
      const verified = new Set(base.entries.map((e) => e.id));
      if (local.entries.some((e) => !verified.has(e.id) && !issued?.has(e.id)))
        return original;
    }
    if (initial) {
      const partial = await readState();
      guard(partial);
      if (
        !partial.historyRemaining &&
        !base &&
        partial.revision !== original.revision
      ) {
        original = partial;
        local = clone(partial.workspace);
      }
      if (partial.historyRemaining) {
        if (!remote) throw new SyncError('sync.invalidSnapshot', 'blocked');
        // An interrupted first join may span hours or days. Recheck the
        // branch before treating the complete, immutable tree as current.
        if ((await branchHead(config, auth)) !== head) {
          original = partial;
          local = clone(original.workspace);
          base = clone(original.baseline);
          continue;
        }
        if (partial.historyProgress?.ready && partial.baseline) {
          if (
            partial.baseline.manifest.workspaceId !==
            remote.manifest.workspaceId
          )
            throw new SyncError('sync.connectionChanged', 'blocked');
          await transact(
            (s) => {
              guard(s);
              if (!s.baseline || !s.historyProgress?.ready)
                throw new SyncError('sync.connectionChanged', 'blocked');
              receive(s, s.baseline, remote, nonEmpty(head), false);
            },
            { withBaseline: true },
          );
          original = await readState();
          local = clone(original.workspace);
          base = clone(original.baseline);
          await getPlatform().syncCache.finishDownload(connectionKey);
          if (original.conflicts.length)
            throw new AppError('sync.conflicts', {
              count: original.conflicts.length,
            });
        } else {
          await transact((s) => {
            guard(s);
            finishHistory(s);
          });
        }
      }
    }
    if (
      (partial || original.conflicts.length) &&
      (!remote ||
        remote.manifest.workspaceId !== local.manifest.workspaceId ||
        movingRepository)
    )
      throw new SyncError('sync.conflictScope', 'blocked');
    if (!remote && base)
      throw new Error('远端工作区清单被移除，已停止同步，请恢复数据文件');
    const needsJoin =
      remote &&
      (!base ||
        movingRepository ||
        remote.manifest.workspaceId !== local.manifest.workspaceId);
    if (
      remote &&
      needsJoin &&
      !original.historyProgress?.ready &&
      hasUserData(original.workspace) &&
      hasUserData(remote)
    )
      await reviewTarget(
        original,
        true,
        movingRepository ||
          remote.manifest.workspaceId !== local.manifest.workspaceId,
      );
    if (
      remote &&
      (remote.manifest.workspaceId !== local.manifest.workspaceId ||
        (movingRepository && attempt === 0))
    ) {
      await transact(
        (s) => {
          guard(s);
          if (
            !base &&
            !s.historyProgress &&
            hasUserData(s.workspace) &&
            hasUserData(remote)
          )
            guardReviewed(original, s);
          joinRemoteState(s, remote, nonEmpty(head), options.forceJoin);
        },
        { withBaseline: true, withJoinBackups: true },
      );
      original = await readState();
      workspaceId = original.workspace.manifest.workspaceId;
      local = clone(original.workspace);
      base = clone(original.baseline);
      if (original.conflicts.length)
        throw new SyncError(
          '已合并两个工作区，有内容冲突需要选择版本',
          'blocked',
        );
    }
    const captured = isolatedCapture(original.conflicts, base, local, remote);
    const merged = remote
      ? await runLocal(mergeWorkspaceSteps(base, captured, remote))
      : { workspace: captured, conflicts: [] };
    if (merged.conflicts.length) {
      await transact((s) => {
        guard(s);
        const ongoing = mergeWorkspaces(
          captured,
          s.workspace,
          merged.workspace,
        );
        s.workspace = ongoing.workspace;
        s.conflicts = combineConflicts(
          s.conflicts,
          merged.conflicts,
          ongoing.conflicts,
        );
        const confirmedHead = nonEmpty(head);
        s.baseline = remote;
        if (partial && s.historyProgress) {
          s.historyProgress.head = confirmedHead;
          s.baselineHead = null;
        } else s.baselineHead = confirmedHead;
        delete s.dirty;
        s.revision++;
      });
      // An urgent local timer may be in the very batch that discovered
      // an unrelated conflict. Keep its automatic request alive.
      if (
        options.automatic &&
        attempt < 2 &&
        individualConflicts(merged.conflicts)
      ) {
        original = await readState();
        guard(original);
        local = clone(original.workspace);
        base = clone(original.baseline);
        continue;
      }
      throw new AppError('sync.conflicts', { count: merged.conflicts.length });
    }
    const plan = await planChanges(remote, merged.workspace);
    const { changes } = plan;
    if (!changes.length && head !== null) {
      return transact((s) => {
        guard(s);
        receive(s, captured, merged.workspace, head, true);
      });
    }
    await reviewTarget(original);
    if (gitOnly) {
      const git = gitPort();
      const batchId = uid();
      const flight: Flight = {
        batchId,
        expectedHead: head ?? '',
        remoteKey: connectionKey,
        captured,
        sent: merged.workspace,
      };
      await transact((s) => {
        guard(s);
        s.flight = flight;
      });
      const pushed = await git.pushGit(
        config,
        head,
        batchId,
        changes,
        auth.check,
      );
      if (pushed.status === 'rejected') {
        await transact((s) => {
          guard(s);
          if (s.flight?.batchId !== batchId)
            throw new SyncError('sync.uploadInvalid', 'blocked');
          s.flight = null;
        });
        continue;
      }
      if (pushed.status !== 'ok')
        // Keep the persisted flight for receipt recovery on retry; never fall back to APIs.
        throw new SyncError('sync.gitUnavailable', 'retry', 0, {
          transport: 'git.pushUnavailable',
        });
      return transact((s) => {
        guard(s);
        if (s.flight?.batchId !== batchId)
          throw new SyncError('sync.uploadInvalid', 'blocked');
        receive(s, captured, merged.workspace, pushed.oid, true);
      });
    }
    if (head === null) throw new SyncError('sync.emptyRepository', 'blocked');
    const gitee =
      config.provider === 'gitee' ? await import('./gitee.ts') : null;
    const batchId = uid();
    const git = getPlatform().git;
    const native = git?.objects(config)?.tip.head === head;
    const giteeUpload = native
      ? undefined
      : gitee?.prepareGiteeUpload(config, batchId, plan);
    const staged =
      config.provider === 'github' && (await needsStaging(changes));
    const flight: Flight = {
      batchId,
      expectedHead: head,
      remoteKey: connectionKey,
      captured,
      sent: merged.workspace,
      ...(staged && !native ? { upload: await newUpload(changes) } : {}),
    };
    await transact((s) => {
      guard(s);
      s.flight = flight;
    });
    const pushed = await git?.commit(
      config,
      token,
      head,
      batchId,
      changes,
      auth.check,
    );
    if (pushed) {
      if (pushed.rejected !== undefined) {
        await transact((s) => {
          guard(s);
          if (s.flight?.batchId !== batchId)
            throw new SyncError('sync.uploadInvalid', 'blocked');
          s.flight = null;
        });
        continue;
      }
      return transact((s) => {
        guard(s);
        if (s.flight?.batchId !== batchId)
          throw new SyncError('sync.uploadInvalid', 'blocked');
        receive(s, captured, merged.workspace, pushed.oid, true);
      });
    }
    if (staged) {
      // Create an API checkpoint only after preflight has ruled out a Git
      // publication. An uncertain native push must never resume via the API.
      if (!flight.upload) {
        const progress = await newUpload(changes);
        await saveUpload(batchId)(progress);
        flight.upload = progress;
      }
      const oid = await uploadSnapshot(
        config,
        (path, init) => request(path, auth, init),
        flight,
        remote,
        saveUpload(batchId),
      );
      if (!oid) {
        await transact((s) => {
          guard(s);
          s.flight = null;
        });
        continue;
      }
      return transact((s) => {
        guard(s);
        if (s.flight?.batchId !== batchId)
          throw new SyncError('sync.uploadInvalid', 'blocked');
        receive(s, captured, merged.workspace, oid, true);
      });
    }
    if (gitee) {
      const oid = await gitee.publishGitee(
        config,
        (path, init) => request(path, auth, init),
        flight,
        giteeUpload ?? gitee.prepareGiteeUpload(config, batchId, plan),
      );
      if (!oid) {
        await transact((s) => {
          guard(s);
          s.flight = null;
        });
        continue;
      }
      // Gitee guards every changed file. Unrelated concurrent commits can be
      // retained by the server; integrate the actual immutable result, not our
      // projected snapshot. If reading fails the persisted flight recovers it.
      const committed = await readSnapshot(
        config,
        (path, init) => request(path, auth, init),
        oid,
        () => auth.check(),
        partial
          ? {
              head: null,
              workspace: original.baseline,
              partialDays: projected(),
            }
          : undefined,
      );
      if (!committed) throw new SyncError('sync.invalidSnapshot', 'blocked');
      return transact((s) => {
        guard(s);
        receive(s, captured, committed, oid, true);
      });
    }
    const reply = await commitFiles(
      config,
      (path, init) => request(path, auth, init),
      head,
      batchId,
      changes,
    );
    if (reply.rejected !== undefined) {
      await transact((s) => {
        guard(s);
        if (s.flight?.batchId === batchId) s.flight = null;
      });
      if (/expected|head|changed|stale/i.test(reply.rejected) && attempt < 2)
        continue;
      throw commitRejection(reply.rejected);
    }
    const oid = reply.oid;
    return transact((s) => {
      guard(s);
      if (s.flight?.batchId !== batchId)
        throw new Error('在途批次已变化，请重新核对');
      receive(s, captured, merged.workspace, oid, true);
    });
  }
  throw new SyncError('sync.concurrent', 'retry');
}
export async function adoptRemote(
  token: string,
  onBackup: (s: Awaited<ReturnType<typeof readState>>) => void | Promise<void>,
  options: SyncOptions = {},
) {
  return withSyncLock(async (lock) => {
    if (!lock) throw new SyncError('sync.busy', 'busy', 2000);
    const state = await readState();
    if (state.initialUpload?.publishing)
      throw new SyncError('sync.publishUncertain', 'retry');
    if (!state.remote) throw new Error('请先保存连接配置');
    const key = options.expectedRemoteKey ?? remoteKey(state.remote);
    const revision =
      options.expectedConnectionRevision ?? (state.connectionRevision || 0);
    const owner = uid();
    const guard = (s: typeof state) => {
      if (options.signal?.aborted || options.credentialValid?.() === false)
        throw new SyncError('令牌已清除或更新，已取消载入', 'blocked');
      if (
        remoteKey(s.remote) !== key ||
        (s.connectionRevision || 0) !== revision ||
        s.revision !== state.revision ||
        s.workspace.manifest.workspaceId !==
          state.workspace.manifest.workspaceId
      )
        throw new Error(
          '读取期间本机数据或连接发生变化，已取消替换。请重新备份后重试',
        );
    };
    await transact((s) => {
      guard(s);
      delete s.initialUpload;
      s.syncOwner = owner;
    });
    try {
      await onBackup(state);
      const auth: Auth = {
        token,
        signal: options.signal,
        check: async () => {
          const s = await readState();
          guard(s);
          if (s.syncOwner !== owner)
            throw new Error('同步锁已变化，已取消载入');
        },
      };
      const remote = await readRemote(state.remote, auth);
      if (!remote.workspace) throw new Error('远端还没有 LifeLog 工作区');
      const loaded = await transact((s) => {
        guard(s);
        if (s.syncOwner !== owner) throw new Error('同步锁已变化，已取消载入');
        finishHistory(s);
        delete s.approvedTarget;
        s.workspace = clone(remote.workspace!);
        s.baseline = clone(remote.workspace);
        s.baselineHead = remote.head;
        delete s.dirty;
        s.linkedWorkspaceId = remote.workspace!.manifest.workspaceId;
        s.linkedRemoteKey = remoteKey(s.remote);
        s.connectionRevision = (s.connectionRevision || 0) + 1;
        s.autoBlocked = null;
        s.autoBlockedError = null;
        s.nextAutoAttemptAt = 0;
        s.conflicts = [];
        s.flight = null;
        s.lastSyncedAt = new Date().toISOString();
        s.revision++;
      });
      await releaseSnapshotBodies();
      return loaded;
    } finally {
      await transact((s) => {
        if (s.syncOwner === owner) s.syncOwner = null;
      });
    }
  });
}
