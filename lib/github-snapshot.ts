import { prepareDownload, type ReportDownload } from './history-download.ts';
import { fromFiles, toFiles, type Workspace } from './core.ts';
import type { EntryLocations } from './entry-path.ts';
import {
  listDataTree,
  validVersions,
  type GitFile as Path,
  type GitListing,
  type TreeVersions,
} from './git-tree.ts';
import { getPlatform } from './platform/index.ts';
import { SYNC_CACHE_BYTES } from './platform/sync-cache.ts';
import { SyncError } from './sync-error.ts';
import { remoteKey, type RemoteConfig } from './browser-store.ts';

export type GithubRequest = <T>(path: string, init?: RequestInit) => Promise<T>;
export type GitCommit = {
  tree: { sha: string };
  message: string;
  parents?: { sha: string }[];
};
export type GitRef = { object: { sha: string } };
export type GraphResult<T> = { data?: T; errors?: { message: string }[] };
export const repoRoot = (c: RemoteConfig) =>
  '/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo);
export const CACHE_BYTES = SYNC_CACHE_BYTES;
export const MAX_FILES = 60000,
  MAX_BYTES = 64 * 1024 * 1024,
  SYNC_CAPACITY_WARN_RATIO = 0.8;
export function syncCapacityFromFiles(files: Record<string, string>) {
  const encoder = new TextEncoder();
  let bytes = 0;
  for (const text of Object.values(files)) bytes += encoder.encode(text).length;
  const count = Object.keys(files).length;
  return {
    files: count,
    bytes,
    fileLimit: MAX_FILES,
    byteLimit: MAX_BYTES,
    ratio: Math.max(count / MAX_FILES, bytes / MAX_BYTES),
    exceeded: count > MAX_FILES || bytes > MAX_BYTES,
    nearLimit:
      count > MAX_FILES ||
      bytes > MAX_BYTES ||
      count >= MAX_FILES * SYNC_CAPACITY_WARN_RATIO ||
      bytes >= MAX_BYTES * SYNC_CAPACITY_WARN_RATIO,
  };
}
let snapshotCache: { key: string; blobs: Map<string, string> } | null = null;
// A confirmed workspace now supplies all reusable bodies locally. Keep the
// much smaller tree inventory across syncs and explicit cache maintenance.
export async function releaseSnapshotBodies() {
  snapshotCache = null;
  await getPlatform().syncCache.clearBodies();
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
    stored.body.length > 24 * 1024 * 1024 ||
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
    let bytes = 0;
    for (const item of stored.blobs) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [sha, text] = item;
      if (
        typeof sha !== 'string' ||
        !/^[a-f0-9]{40}$/.test(sha) ||
        typeof text !== 'string'
      )
        continue;
      bytes += text.length * 2;
      if (bytes > CACHE_BYTES) break;
      if ((await blobOid(text)) === sha) blobs.set(sha, text);
    }
  }
  return blobs;
}

export async function readSnapshot(
  config: RemoteConfig,
  request: GithubRequest,
  head: string,
  check: () => Promise<void>,
  baseline?: {
    head: string | null;
    workspace: Workspace | null;
    locations?: EntryLocations;
    download?: ReportDownload;
  },
) {
  const commit = await request<GitCommit>(
    repoRoot(config) + '/git/commits/' + head,
  );
  const key = remoteKey(config);
  const known = await previousVersions(key);
  const versions = await listDataTree(
    key,
    head,
    commit.tree.sha,
    (oid, recursive) =>
      request<GitListing>(
        repoRoot(config) +
          '/git/trees/' +
          oid +
          (recursive ? '?recursive=1' : ''),
      ),
    known,
  );
  const paths = versions.files;
  if (
    paths.length > MAX_FILES ||
    paths.reduce((n, p) => n + (p.size || 0), 0) > MAX_BYTES
  )
    throw new SyncError('sync.capacity', 'blocked');
  const previous = await cachedBlobs(key);
  // Clearing raw blob caches keeps the proven local baseline. Only reuse an
  // encoded body when its Git blob id still agrees with the requested tree.
  if (baseline?.workspace && paths.some((p) => !previous.has(p.sha))) {
    const existing = toFiles(baseline.workspace, baseline.locations);
    for (let i = 0; i < paths.length; i += 64) {
      await Promise.all(
        paths.slice(i, i + 64).map(async ({ path, sha }) => {
          if (previous.has(sha) || !existing[path]) return;
          if ((await blobOid(existing[path])) === sha)
            previous.set(sha, existing[path]);
        }),
      );
    }
  }
  const download =
    baseline?.download && paths.length
      ? await prepareDownload(
          key,
          head,
          paths,
          previous,
          blobOid,
          baseline.download,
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
  let bytes = [...contents.values()].reduce(
    (n, v) => n + new TextEncoder().encode(v).length,
    0,
  );
  const receive = async (p: Path, text: string) => {
    if ((await blobOid(text)) !== p.sha)
      throw new SyncError('sync.invalidSnapshot', 'blocked');
    bytes += new TextEncoder().encode(text).length;
    if (bytes > MAX_BYTES) throw new SyncError('sync.capacity', 'blocked');
    contents.set(p.sha, text);
    if (download) batch.push([p.sha, text]);
  };
  const readBlob = async (p: Path) => {
    const blob = await request<{ encoding: string; content: string }>(
      repoRoot(config) + '/git/blobs/' + p.sha,
    );
    if (blob.encoding !== 'base64' || typeof blob.content !== 'string')
      throw new SyncError('sync.invalidSnapshot', 'blocked');
    await receive(p, decode(blob.content));
  };
  // Batch ordinary text blobs to avoid exhausting the REST quota on first join.
  // Large/truncated/binary GraphQL values fall back to the immutable REST blob.
  const graphql = config.provider === 'github' && missing.length > 100;
  const fetchBatch = async (missing: Path[]) => {
    if (graphql) {
      for (let offset = 0; offset < missing.length;) {
        const group: Path[] = [];
        let estimated = 0;
        while (offset < missing.length && group.length < 40) {
          const p = missing[offset];
          if (group.length && estimated + (p.size || 0) > 512 * 1024) break;
          if ((p.size || 0) > 512 * 1024) {
            await readBlob(p);
            offset++;
            break;
          }
          group.push(p);
          estimated += p.size || 0;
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
            variables: { owner: config.owner, name: config.repo },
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
      for (let i = 0; i < missing.length; i += 6) {
        const results = await Promise.allSettled(
          missing.slice(i, i + 6).map(readBlob),
        );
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
      await fetchBatch(missing.filter((p) => !download.first(p)));
    } else await fetchBatch(missing);
  } catch (error) {
    if (download) await checkpoint(true);
    throw error;
  }
  await check();
  const files = Object.fromEntries(
    paths.map((p) => [p.path, contents.get(p.sha)!]),
  );
  if (
    Object.values(files).reduce(
      (n, text) => n + new TextEncoder().encode(text).length,
      0,
    ) > MAX_BYTES
  )
    throw new SyncError('sync.capacity', 'blocked');
  const workspace = fromFiles(files);
  const next = new Map<string, string>();
  let retained = 0;
  if (workspace && !download)
    for (const p of paths) {
      const text = files[p.path];
      if (
        !next.has(p.sha) &&
        /^[a-f0-9]{40}$/.test(p.sha) &&
        retained + text.length * 2 <= CACHE_BYTES
      ) {
        next.set(p.sha, text);
        retained += text.length * 2;
      }
    }
  // Only complete, validated snapshots replace the last cache; no credentials.
  const body = JSON.stringify(versions);
  await getPlatform().syncCache.saveVersions({
    body,
    checksum: await digest(body),
  });
  snapshotCache = { key, blobs: next };
  await getPlatform().syncCache.write({ key, blobs: [...next] });
  await check();
  return workspace;
}
