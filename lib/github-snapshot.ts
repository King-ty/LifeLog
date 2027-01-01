import {
  recentFile,
  prepareDownload,
  type ReportDownload,
} from './history-download.ts';
import {
  encodeDataFile,
  workspaceFiles,
  workspaceFromRows,
  type Workspace,
} from './core.ts';
import {
  runLocal,
  batches,
  BATCH_BYTES,
  MAX_READ_BYTES,
  initialWindow,
} from './sync-batches.ts';
import {
  listDataTree,
  validVersions,
  type GitFile as Path,
  type GitListing,
  type TreeVersions,
} from './git-tree.ts';
import { getPlatform } from './platform/index.ts';
import { budgetedBodies, SYNC_CACHE_BYTES } from './platform/sync-cache.ts';
import { DAY_FEATURE, legacyEntryPath } from './entry-path.ts';
import { SyncError } from './sync-error.ts';
import { remoteKey, type RemoteConfig } from './browser-store.ts';
import { isGitRemote, requireHostedRemote } from './remote-target.ts';

export type GithubRequest = <T>(path: string, init?: RequestInit) => Promise<T>;
export type GitCommit = {
  tree: { sha: string };
  message: string;
  parents?: { sha: string }[];
};
export type GitRef = { object: { sha: string } };
export type GraphResult<T> = { data?: T; errors?: { message: string }[] };
export const repoRoot = (c: RemoteConfig) => {
  const hosted = requireHostedRemote(c);
  return (
    '/repos/' +
    encodeURIComponent(hosted.owner) +
    '/' +
    encodeURIComponent(hosted.repo)
  );
};
export const CACHE_BYTES = SYNC_CACHE_BYTES;
export function syncCapacityFromFiles(files: Record<string, string>) {
  const encoder = new TextEncoder();
  let bytes = 0,
    count = 0;
  for (const text of Object.values(files)) {
    bytes += encoder.encode(text).length;
    count++;
  }
  return { files: count, bytes };
}
export function workspaceSize(w: Workspace) {
  const encoder = new TextEncoder();
  let bytes = 0,
    files = 0;
  for (const [, entity] of workspaceFiles(w)) {
    bytes += encoder.encode(encodeDataFile(entity)).length;
    files++;
  }
  return { files, bytes };
}
let cacheGeneration = 0;
let snapshotCache: { key: string; blobs: Map<string, string> } | null = null;
// A confirmed workspace now supplies all reusable bodies locally. Keep the
// much smaller tree inventory across syncs and explicit cache maintenance.
export async function releaseSnapshotBodies() {
  cacheGeneration++;
  snapshotCache = null;
  await getPlatform().syncCache.clearBodies();
}
export async function syncCacheBytes() {
  const platform = getPlatform();
  const [bodies, git] = await Promise.all([
    platform.syncCache.bodyBytes(),
    platform.git ? platform.git.bytes() : 0,
  ]);
  return bodies === null || git === null ? null : bodies + git;
}

// Only an explicit user action removes the bare repos. Neither the durable
// workspace nor a pending publication depends on their objects or refs.
export async function clearSyncCaches() {
  const { git, syncLock } = getPlatform();
  async function clear() {
    const before = await syncCacheBytes();
    if (before === null) return null;
    await releaseSnapshotBodies();
    if (git && !(await git.clear())) return null;
    return (await syncCacheBytes()) === 0 ? before : null;
  }
  return git ? syncLock.run(async (lock) => (lock ? clear() : null)) : clear();
}

export async function digest(text: string, algorithm = 'SHA-256') {
  const hash = await crypto.subtle.digest(
    algorithm,
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export const blobOid = (text: string) =>
  digest(`blob ${new TextEncoder().encode(text).length}\0${text}`, 'SHA-1');
function decode(value: string) {
  return new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(atob(value.replace(/\s/g, '')), (c) => c.charCodeAt(0)),
  );
}
async function previousVersions(key: string): Promise<TreeVersions | null> {
  const stored = await getPlatform().syncCache.versions();
  if (
    !stored ||
    typeof stored.body !== 'string' ||
    (await digest(stored.body)) !== stored.checksum
  )
    return null;
  try {
    const parsed = JSON.parse(stored.body);
    return validVersions(parsed, key) ? parsed : null;
  } catch {
    return null;
  }
}
async function cachedBlobs(key: string) {
  if (snapshotCache?.key === key) return new Map(snapshotCache.blobs);
  // Treat persistent content as untrusted: even parseable modified JSON must
  // not influence a merge. A corrupt item is a cache miss, not workspace loss.
  const stored = await getPlatform().syncCache.read();
  const blobs = new Map<string, string>();
  if (stored?.key === key && Array.isArray(stored.blobs)) {
    for (const page of batches(
      budgetedBodies(stored.blobs),
      (pair) => pair[1].length * 3,
    ))
      await Promise.all(
        page.map(async ([sha, text]) => {
          if (/^[a-f0-9]{40}$/.test(sha) && (await blobOid(text)) === sha)
            blobs.set(sha, text);
        }),
      );
  }
  return blobs;
}

export type SnapshotBase = {
  head: string | null;
  workspace: Workspace | null;
  download?: ReportDownload;
  // Only the initial-join coordinator can accept a catalog without entries.
  forcePages?: boolean;
  openPages?: () => Promise<import('./entry-pages.ts').EntryPages | undefined>;
  partialDays?: Set<string>;
  // Only an explicit full sync may review the old tree. Never expose it to
  // history checkpoints, ordinary merges or the current-layout cache.
  upgrade?: (files: Record<string, string>, head: string) => Promise<Workspace>;
  duringHistory?: (
    fetchHistory: () => Promise<void>,
    head: string,
  ) => Promise<void>;
};

export async function snapshotTree(
  config: RemoteConfig,
  request: GithubRequest,
  head: string,
  upgrade = false,
  prior?: TreeVersions,
) {
  const gitOnly = isGitRemote(config);
  const local = getPlatform().git?.objects(config);
  const pinned =
    local?.tip.head === head
      ? { tree: { sha: local.tip.tree } }
      : await local?.commit(head);
  if (!pinned && gitOnly) throw new SyncError('sync.gitUnavailable', 'retry');
  const commit =
    pinned ??
    (await request<GitCommit>(repoRoot(config) + '/git/commits/' + head));
  const source = pinned ? local : undefined;
  const key = remoteKey(config);
  const known = prior ?? (await previousVersions(key));
  const versions = await listDataTree(
    key,
    head,
    commit.tree.sha,
    async (oid, recursive) => {
      if (source) {
        const page = await source.tree(oid).catch(() => null);
        if (page) return page;
      }
      if (gitOnly) throw new SyncError('sync.gitUnavailable', 'retry');
      return request<GitListing>(
        repoRoot(config) +
          '/git/trees/' +
          oid +
          (recursive ? '?recursive=1' : ''),
      );
    },
    known,
    !source,
    upgrade,
  );
  const oldPaths = versions.files.some((p) => legacyEntryPath.test(p.path));
  const hasDays = versions.files.some(
    (p) => p.path.startsWith('entries/') && !legacyEntryPath.test(p.path),
  );
  if (hasDays && oldPaths) throw new SyncError('migration.invalid', 'blocked');
  if (
    !versions.files.some((p) => p.path === 'manifest.json') &&
    versions.files.some((p) => p.path.startsWith('entries/'))
  )
    throw new SyncError('sync.invalidSnapshot', 'blocked');
  return { key, versions, source, gitOnly, hasDays, oldPaths };
}
export async function baselineTree(
  config: RemoteConfig,
  request: GithubRequest,
  head: string,
) {
  const cached = await previousVersions(remoteKey(config));
  if (cached?.head === head) return cached;
  if (
    isGitRemote(config) &&
    !(await getPlatform().git?.objects(config)?.commit(head))
  )
    return null;
  try {
    return (
      await snapshotTree(config, request, head, false, cached ?? undefined)
    ).versions;
  } catch (error) {
    // Force-push or a pruned shallow cache can leave the old commit
    // unavailable. The current head still needs full reconciliation.
    if (error instanceof SyncError && error.code === 'sync.notFound')
      return null;
    throw error;
  }
}

export async function saveVersions(versions: TreeVersions) {
  const body = JSON.stringify(versions);
  await getPlatform().syncCache.saveVersions({
    body,
    checksum: await digest(body),
  });
}
export async function readBlobText(
  config: RemoteConfig,
  request: GithubRequest,
  sha: string,
) {
  const blob = await request<{ encoding: string; content: string }>(
    repoRoot(config) + '/git/blobs/' + sha,
  );
  if (blob.encoding !== 'base64' || typeof blob.content !== 'string')
    throw new SyncError('sync.invalidSnapshot', 'blocked');
  return decode(blob.content);
}
export async function readSnapshot(
  config: RemoteConfig,
  request: GithubRequest,
  head: string,
  check: () => Promise<void>,
  baseline?: SnapshotBase,
) {
  const { key, versions, source, gitOnly, hasDays, oldPaths } =
    await snapshotTree(config, request, head, !!baseline?.upgrade);
  // A preview may publish only after loading complete days, including both
  // sides of a move. Unrelated history keeps downloading independently.
  const days = baseline?.partialDays,
    recent = recentFile();
  const paths = days
    ? versions.files.filter((p) => recent(p) || days.has(p.path))
    : versions.files;
  if (paths.some((p) => (p.size || 0) > MAX_READ_BYTES))
    throw new SyncError('sync.capacity', 'blocked');
  const previous = await cachedBlobs(key);
  // Encode only candidates for reuse and keep the hash work bounded. Comparing
  // a tree must never require building a second serialized workspace.
  if (baseline?.workspace && paths.some((p) => !previous.has(p.sha))) {
    const wanted = new Map(paths.map((p) => [p.path, p.sha]));
    function* candidates(w: Workspace): Generator<[string, string]> {
      for (const [path, item] of workspaceFiles(w)) {
        const sha = wanted.get(path);
        if (sha && !previous.has(sha)) yield [sha, encodeDataFile(item)];
      }
    }
    for (const page of batches(
      candidates(baseline.workspace),
      (pair) => pair[1].length * 3,
    )) {
      await Promise.all(
        page.map(async ([sha, body]) => {
          if ((await blobOid(body)) === sha) previous.set(sha, body);
        }),
      );
    }
  }
  const dayBytes = paths.reduce(
    (size, p) =>
      p.path.startsWith('entries/') ? size + (p.size ?? BATCH_BYTES) : size,
    0,
  );
  const pages =
    baseline?.download &&
    !days &&
    !oldPaths &&
    paths.some((p) => p.path === `manifest.json`) &&
    (baseline.forcePages || (hasDays && dayBytes > BATCH_BYTES))
      ? await baseline.openPages?.()
      : undefined;
  const download =
    baseline?.download && hasDays
      ? await prepareDownload(
          key,
          head,
          paths,
          previous,
          blobOid,
          baseline.download,
          pages,
        )
      : null;
  const batch: [string, string][] = [];
  const checkpoint = async (force = false) => {
    if (!download) return;
    await check();
    await download.flush(batch.splice(0), force);
  };
  const contents = new Map<string, string>();
  const missing = [
    ...new Map((download?.ordered ?? paths).map((p) => [p.sha, p])).values(),
  ].filter((p) => {
    const found = previous.get(p.sha);
    if (found !== undefined) {
      contents.set(p.sha, found);
      return false;
    }
    return true;
  });
  const localLimit = Math.min(40, initialWindow());
  const receive = async (p: Path, text: string) => {
    if ((await blobOid(text)) !== p.sha)
      throw new SyncError('sync.invalidSnapshot', 'blocked');
    if (new TextEncoder().encode(text).length > MAX_READ_BYTES)
      throw new SyncError('sync.capacity', 'blocked');
    if (!pages || !p.path.startsWith('entries/')) contents.set(p.sha, text);
    if (download) batch.push([p.sha, text]);
  };
  const readBlob = async (p: Path) => {
    await receive(p, await readBlobText(config, request, p.sha));
  };
  // Batch ordinary text blobs to avoid exhausting the REST quota on first join.
  // Large/truncated/binary GraphQL values fall back to the immutable REST blob.
  const graphql =
    !isGitRemote(config) &&
    config.provider === 'github' &&
    missing.length > 100;
  const fetchBatch = async (missing: Path[]) => {
    if (source) {
      for (const group of batches(
        missing,
        (p) => p.size ?? BATCH_BYTES,
        Math.min(initialWindow(), 128),
      )) {
        await check();
        const rows = await source
          .blobs(group.map((p) => p.sha))
          .catch(() => null);
        // A local cache miss can only fetch the same immutable objects.
        // Git-only targets have no API to fall back to; refetch instead.
        if (!rows) {
          if (gitOnly) throw new SyncError('sync.gitUnavailable', 'retry');
          for (const p of group) await readBlob(p);
        } else {
          await Promise.all(rows.map((row, i) => receive(group[i], row)));
        }
        await checkpoint();
      }
      return;
    }
    if (graphql) {
      for (let offset = 0; offset < missing.length;) {
        const group: Path[] = [];
        let estimated = 0;
        while (offset < missing.length && group.length < localLimit) {
          const p = missing[offset];
          if (group.length && estimated + (p.size ?? BATCH_BYTES) > BATCH_BYTES)
            break;
          if ((p.size || 0) > BATCH_BYTES) {
            await readBlob(p);
            offset++;
            break;
          }
          group.push(p);
          estimated += p.size ?? BATCH_BYTES;
          offset++;
        }
        if (!group.length) {
          await checkpoint();
          continue;
        }
        const fields = group
          .map(
            (p, i) =>
              `b${i}: object(oid: ${JSON.stringify(p.sha)}) { ... on Blob { oid text isTruncated } }`,
          )
          .join('\n');
        const data = await request<
          GraphResult<{
            repository?: Record<
              string,
              { oid: string; text: string; isTruncated: boolean }
            >;
          }>
        >('/graphql', {
          method: 'POST',
          body: JSON.stringify({
            query: `query TimeFlowBlobs($owner:String!, $name:String!) { repository(owner:$owner,name:$name) { ${fields} } }`,
            variables: (() => {
              const hosted = requireHostedRemote(config);
              return { owner: hosted.owner, name: hosted.repo };
            })(),
          }),
        });
        if (data.errors?.length)
          throw new SyncError('sync.readRejected', 'retry', 60000);
        for (const [i, p] of group.entries()) {
          const blob = data.data?.repository?.[`b${i}`];
          if (
            blob?.oid === p.sha &&
            typeof blob.text === 'string' &&
            blob.isTruncated === false
          )
            await receive(p, blob.text);
          else await readBlob(p);
        }
        await checkpoint();
      }
    } else {
      // Leave connection slots for live commits while older blobs are pending.
      for (const page of batches(
        missing,
        (p) => p.size ?? BATCH_BYTES,
        baseline?.duringHistory ? 4 : 6,
      )) {
        const results = await Promise.allSettled(page.map(readBlob));
        const rejected = results.find((r) => r.status === 'rejected');
        if (rejected) throw rejected.reason;
        await checkpoint();
      }
    }
  };
  await checkpoint();
  try {
    if (download) {
      await fetchBatch(missing.filter(download.first));
      const history = missing.filter((p) => !download.first(p));
      if (history.length && baseline?.duringHistory)
        await baseline.duringHistory(() => fetchBatch(history), head);
      else await fetchBatch(history);
    } else await fetchBatch(missing);
  } catch (error) {
    if (download) await checkpoint(true);
    throw error;
  }
  await check();
  function* rows(): Generator<[string, string]> {
    for (const p of paths) {
      if (pages && p.path.startsWith('entries/')) continue;
      const body = contents.get(p.sha);
      if (body === undefined)
        throw new SyncError('sync.invalidSnapshot', 'blocked');
      yield [p.path, body];
    }
  }
  if (!hasDays) {
    const manifest = paths.find((p) => p.path === 'manifest.json');
    if (manifest) {
      const raw = contents.get(manifest.sha);
      if (raw === undefined)
        throw new SyncError('sync.invalidSnapshot', 'blocked');
      const features = JSON.parse(raw)?.requiredFeatures;
      if (!Array.isArray(features))
        throw new SyncError('sync.invalidSnapshot', 'blocked');
      if (!features.includes(DAY_FEATURE)) {
        if (!baseline?.upgrade || days)
          throw new SyncError('migration.remoteRequired', 'blocked');
        return baseline.upgrade(Object.fromEntries(rows()), head);
      }
      if (oldPaths) throw new SyncError('migration.invalid', 'blocked');
    }
  }
  const workspace = paths.some((p) => p.path === 'manifest.json')
    ? await runLocal(workspaceFromRows(rows()))
    : null;
  if (pages) {
    if (!workspace) throw new SyncError('sync.invalidSnapshot', 'blocked');
    await pages.validate(workspace);
  }
  if (days) {
    await check();
    return workspace;
  }
  // Only complete, validated snapshots replace the last cache; no credentials.
  await saveVersions(versions);
  const generation = cacheGeneration;
  const retained = await getPlatform().syncCache.write({
    key,
    blobs: workspace && !download ? [...contents] : [],
  });
  // A clear that finished during the await also invalidated this copy.
  if (generation === cacheGeneration)
    snapshotCache = { key, blobs: new Map(retained) };
  await check();
  return workspace;
}
