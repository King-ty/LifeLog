import type { BulkSession, BulkSource } from './bulk-workspace.ts';
import { encodeDataFile, uid, workspaceFiles, type Workspace } from './core.ts';
import { AppError } from './errors.ts';
import { entryPath } from './entry-path.ts';
import type { EntryPages } from './entry-pages.ts';
import { pagedFileVersion } from './file-base-version.ts';
import { gitPort } from './git-target.ts';
import {
  digest,
  readSnapshot,
  repoRoot,
  type GitCommit,
  type GithubRequest,
} from './github-snapshot.ts';
import {
  commitFiles,
  needsStaging,
  uploadPages,
  type Change,
  type UploadProgress,
} from './github-upload.ts';
import type { InitialUpload, LocalState, RemoteConfig } from './local-state.ts';
import { getPlatform } from './platform/index.ts';
import { findReceipt } from './receipt-history.ts';
import { isGitRemote, remoteIdentityKey } from './remote-target.ts';
import { BATCH_BYTES, MAX_OBJECT_BYTES } from './sync-batches.ts';
import { SyncError } from './sync-error.ts';

type Channel = {
  config: RemoteConfig;
  token: string;
  check: () => Promise<void>;
  guard: (state: LocalState) => void;
  request: GithubRequest;
  signal?: AbortSignal;
};
const invalid = () => new SyncError('sync.uploadInvalid', 'blocked');
const encoder = new TextEncoder();
const bytes = (c: Change) => encoder.encode(JSON.stringify(c)).length;
const change = (path: string, entity: unknown): Change => ({
  path,
  type: 'blob',
  mode: '100644',
  content: encodeDataFile(entity),
});

// Only the projection of a verified, empty remote may enter this path.
// Preserve the single-day file even if it exceeds the normal page budget.
async function* additions({ state, entries }: BulkSource) {
  for (const [path, item] of workspaceFiles(state.workspace))
    yield change(path, item);
  for await (const rows of entries.days())
    yield change(entryPath(rows[0]), rows);
}
export async function* initialPages(source: BulkSource, signal?: AbortSignal) {
  let batch: Change[] = [],
    size = 0;
  for await (const row of additions(source)) {
    signal?.throwIfAborted();
    const cost = bytes(row);
    if (cost > MAX_OBJECT_BYTES)
      throw new SyncError('sync.capacity', 'blocked');
    if (batch.length && (batch.length >= 100 || size + cost > BATCH_BYTES)) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(row);
    size += cost;
  }
  if (batch.length) yield batch;
}

async function apiUpload(
  channel: Channel,
  marker: InitialUpload,
  pages: () => AsyncIterable<Change[]>,
  save: (publishing: boolean, upload?: UploadProgress) => Promise<void>,
) {
  const { config, request } = channel;
  const head = marker.expectedHead;
  if (!head || isGitRemote(config)) throw invalid();
  if (config.provider === 'gitee') {
    // The multi-file endpoint has one fixed-size request. Never issue
    // separate commits or accumulate a body beyond its published budget.
    const changes: Change[] = [];
    let size = 0;
    for await (const page of pages()) {
      for (const row of page) {
        if (
          changes.length >= 1000 ||
          (size += encoder.encode('content' in row ? row.content : '').length) >
            8 * 1024 * 1024
        )
          throw new SyncError('sync.giteeCapacity', 'blocked');
        changes.push(row);
      }
    }
    const { publishGitee, prepareGiteeUpload } = await import('./gitee.ts');
    const prepared = prepareGiteeUpload(config, marker.batchId, {
      changes,
      existing: new Set(),
    });
    await save(true);
    const oid = await publishGitee(config, request, marker, prepared);
    if (oid) {
      const commit = await request<GitCommit>(
        repoRoot(config) + '/git/commits/' + oid,
      );
      if (commit.parents?.length !== 1 || commit.parents[0].sha !== head)
        throw new SyncError('sync.publishUncertain', 'retry');
    }
    return oid;
  }
  // Only digests and offsets survive between requests. A changed local
  // snapshot starts a fresh tree, never a mix of two different revisions.
  const hashes: string[] = [];
  let total = 0,
    small: Change[] | undefined;
  for await (const batch of pages()) {
    hashes.push(await digest(JSON.stringify(batch)));
    total += batch.length;
    small =
      hashes.length === 1 && !(await needsStaging(batch)) ? batch : undefined;
  }
  if (small) {
    await save(true);
    const result = await commitFiles(
      config,
      request,
      head,
      marker.batchId,
      small,
    );
    return result.oid ?? null;
  }
  const changesHash = 'pages:' + (await digest(hashes.join('')));
  const prior = marker.upload;
  const progress: UploadProgress =
    prior &&
    prior.version === 1 &&
    prior.changesHash === changesHash &&
    prior.total === total
      ? prior
      : {
          version: 1,
          changesHash,
          total,
          next: 0,
          tree: null,
          commit: null,
          repositoryId: null,
        };
  // File-backed checkpointing verifies the complete local inventory. Bound
  // its frequency on the API fallback. IndexedDB only updates a header.
  let last = progress.next;
  return uploadPages(
    config,
    request,
    marker,
    progress,
    pages(),
    async (step) => {
      if (
        getPlatform().kind !== 'web' &&
        !step.commit &&
        step.next - last < 2048
      )
        return;
      await save(false, step);
      last = step.next;
    },
    (step) => save(true, step),
  );
}

async function publish(
  channel: Channel,
  session: BulkSession,
  source: BulkSource,
  marker: InitialUpload,
) {
  const { config, token, check } = channel;
  const pages = () => initialPages(source, channel.signal);
  const save = async (publishing: boolean, upload?: UploadProgress) => {
    await check();
    try {
      await session.checkpoint(source, { ...marker, publishing, upload });
    } catch (error) {
      if (error instanceof AppError && error.code === 'backup.staleReview')
        throw new SyncError('sync.branchStateChanged', 'retry');
      throw error;
    }
    await check();
  };
  const beforePush = () => save(true);
  const head = marker.expectedHead;
  if (isGitRemote(config)) {
    const result = await gitPort().pushGit(
      config,
      head || null,
      marker.batchId,
      pages,
      check,
      false,
      beforePush,
    );
    if (result.status === 'ok') return result.oid;
    if (result.status === 'rejected') return null;
    throw new SyncError('sync.gitUnavailable', 'retry');
  }
  if (!head) throw new SyncError('sync.emptyRepository', 'blocked');
  const result = await getPlatform().git?.commit(
    config,
    token,
    head,
    marker.batchId,
    pages,
    check,
    false,
    beforePush,
  );
  if (result) return result.oid ?? null;
  return apiUpload(channel, marker, pages, save);
}

async function acknowledge(
  channel: Channel,
  session: BulkSession,
  source: BulkSource,
  sent: Workspace,
  records: EntryPages,
  oid: string,
  marker: InitialUpload,
) {
  await channel.check();
  channel.guard(source.state);
  if (
    source.state.initialUpload?.batchId !== marker.batchId ||
    !source.state.initialUpload.publishing ||
    sent.manifest.workspaceId !== source.state.workspace.manifest.workspaceId
  )
    throw invalid();
  const same =
    source.entries === records ||
    (await pagedFileVersion(source.state.workspace, source.entries.days())) ===
      marker.checksum;
  const state: LocalState = {
    ...source.state,
    revision: source.state.revision + 1,
    baselineHead: oid,
    baseline: same ? source.state.workspace : sent,
    dirty: !same,
    linkedRemoteKey: marker.remoteKey,
    linkedWorkspaceId: marker.workspaceId,
    lastSyncedAt: new Date().toISOString(),
    autoBlocked: null,
    autoBlockedError: null,
    nextAutoAttemptAt: 0,
    autoFailures: 0,
  };
  delete state.initialUpload;
  await channel.check();
  return session.commit(source, {
    state,
    entries: source.entries,
    base: same ? source.entries : records,
  });
}

function verifyTarget(channel: Channel, state: LocalState) {
  channel.guard(state);
  if (
    state.baseline ||
    state.baselineHead ||
    state.linkedWorkspaceId ||
    state.flight ||
    state.conflicts.length ||
    state.historyRemaining ||
    state.historyProgress ||
    state.recoveryPending
  )
    throw invalid();
}

export async function uploadInitial(
  channel: Channel,
  session: BulkSession,
  head: string | null,
) {
  const source = await session.current(channel.signal);
  const { state, entries } = source;
  verifyTarget(channel, state);
  const remoteKey = remoteIdentityKey(channel.config);
  if (state.approvedTarget?.key !== remoteKey) throw invalid();
  const checksum = await pagedFileVersion(state.workspace, entries.days());
  const prior = state.initialUpload;
  const workspaceId = state.workspace.manifest.workspaceId;
  const expectedHead = head ?? '';
  if (prior?.publishing) throw invalid();
  const marker: InitialUpload =
    prior &&
    prior.remoteKey === remoteKey &&
    prior.workspaceId === workspaceId &&
    prior.expectedHead === expectedHead &&
    prior.checksum === checksum
      ? prior
      : {
          batchId: uid(),
          expectedHead,
          remoteKey,
          workspaceId,
          checksum,
          publishing: false,
        };
  const oid = await publish(channel, session, source, marker);
  if (!oid) {
    if (source.state.initialUpload) await session.checkpoint(source, undefined);
    return null;
  }
  // Once the ref is accepted, a concurrent local edit must be rebased
  // onto the accepted snapshot and remain pending. A second race leaves
  // the receipt intact for the next invocation.
  try {
    return await acknowledge(
      channel,
      session,
      source,
      state.workspace,
      entries,
      oid,
      marker,
    );
  } catch (error) {
    if (!(error instanceof AppError && error.code === 'backup.staleReview'))
      throw error;
    const fresh = await session.current(channel.signal);
    verifyTarget(channel, fresh.state);
    return acknowledge(
      channel,
      session,
      fresh,
      state.workspace,
      entries,
      oid,
      marker,
    );
  }
}

// Only an accepted batch on the same branch may supply the base. A ref
// change alone says nothing about whether this particular push succeeded.
export async function recoverInitial(
  channel: Channel,
  session: BulkSession,
  head: string | null,
  view: LocalState,
) {
  const marker = view.initialUpload!;
  const { config, check, request } = channel;
  if (
    marker.remoteKey !== remoteIdentityKey(config) ||
    marker.workspaceId !== view.workspace.manifest.workspaceId ||
    !marker.batchId ||
    !marker.checksum
  )
    throw invalid();
  if (!marker.publishing && marker.expectedHead === (head ?? '')) return null;
  const objects = getPlatform().git?.objects(config);
  let accepted: string | null = null;
  if (marker.publishing && head !== (marker.expectedHead || null)) {
    if (!head) throw new SyncError('sync.publishUncertain', 'retry');
    accepted = await findReceipt({
      flight: marker,
      head,
      workspaceId: marker.workspaceId,
      connectionKey: marker.remoteKey,
      connectionRevision: view.connectionRevision || 0,
      read: async (id) => {
        await check();
        const git = await objects?.commit(id);
        if (git) return git;
        if (isGitRemote(config))
          throw new SyncError('sync.publishUncertain', 'retry');
        return request<GitCommit>(repoRoot(config) + '/git/commits/' + id);
      },
    });
  }
  const source = await session.current(channel.signal);
  verifyTarget(channel, source.state);
  if (source.state.initialUpload?.batchId !== marker.batchId) throw invalid();
  if (!accepted) {
    await session.checkpoint(source, undefined);
    return null;
  }
  // The common case after a lost acknowledgement has no further edits.
  // Verify the immutable tree even then, including every entry and sibling.
  const entries = session.table();
  const remote = await readSnapshot(config, request, accepted, check, {
    head: null,
    workspace: null,
    forcePages: true,
    download: async () => {},
    openPages: async () => entries,
  });
  if (!remote || remote.manifest.workspaceId !== marker.workspaceId)
    throw new SyncError('sync.invalidSnapshot', 'blocked');
  if ((await pagedFileVersion(remote, entries.days())) !== marker.checksum) {
    // A concurrent Gitee commit may have added unrelated files under
    // per-file guards. Re-enter the reviewed initial merge in that case.
    if (!isGitRemote(config) && config.provider === 'gitee') {
      await session.checkpoint(source, undefined);
      return null;
    }
    throw new SyncError('sync.baseInvalid', 'blocked');
  }
  return acknowledge(
    channel,
    session,
    source,
    remote,
    entries,
    accepted,
    marker,
  );
}
