import { allowIncremental } from './transfer.ts';
import {
  encodeDataFile,
  validateWorkspace,
  type Entry,
  type Workspace,
} from './core.ts';
import { entryDays, entryPath, readEntryDay } from './entry-path.ts';
import { sameContent } from './content-equal.ts';
import { type EntryChange, type EntryUploadStore } from './entry-upload.ts';
import {
  baselineTree,
  blobOid,
  readBlobText,
  saveVersions,
  snapshotTree,
  type GithubRequest,
} from './github-snapshot.ts';
import type { LocalState, RemoteConfig } from './local-state.ts';
import { BATCH_BYTES, MAX_READ_BYTES, batches } from './sync-batches.ts';
import { changedDays } from './git-tree.ts';
import { getPlatform } from './platform/index.ts';
import { isGitRemote } from './remote-target.ts';
import { SyncError } from './sync-error.ts';

type Target = {
  previous: string;
  head: string;
  key: string;
  manual: boolean;
  check: (s: LocalState) => void;
};
export type IncomingDays = Target & {
  before: Map<string, string | undefined>;
  after: Map<string, Entry[]>;
};
type Pull = Target & {
  config: RemoteConfig;
  request: GithubRequest;
  view: LocalState;
  receive: NonNullable<EntryUploadStore['receive']>;
};

async function dayDiff(
  config: RemoteConfig,
  request: GithubRequest,
  previous: string,
  head: string,
) {
  const local = getPlatform().git?.objects(config);
  const original =
    local?.tip.head === head ? await local.commit(previous) : undefined;
  if (local && original) {
    try {
      const diff = await changedDays(original.tree.sha, local.tip.tree, (oid) =>
        local.tree(oid),
      );
      return (
        diff && {
          ...diff,
          source: local,
          gitOnly: isGitRemote(config),
          versions: undefined,
        }
      );
    } catch (error) {
      // On a shallow or incomplete clone the provider may still have the tree.
      if (isGitRemote(config)) return null;
      if (error instanceof SyncError && error.kind === 'blocked') throw error;
    }
  }
  const prior = await baselineTree(config, request, previous);
  if (!prior || !prior.files.some((item) => item.path === 'manifest.json'))
    return null;
  const { versions, source, gitOnly } = await snapshotTree(
    config,
    request,
    head,
    false,
    prior,
  );
  return {
    before: prior.files,
    after: versions.files,
    versions,
    source,
    gitOnly,
  };
}

// Only data-file differences matter. An unknown baseline, metadata change
// or a delta beyond the byte budget needs full reconciliation. Existing
// tree hashes let us descend through just the changed directories.
export async function pullEntries({
  config,
  request,
  view,
  receive,
  ...target
}: Pull) {
  const { previous, head, check } = target;
  check(view);
  const diff = await dayDiff(config, request, previous, head);
  if (!diff) return null;
  check(view);
  const { versions, source, gitOnly } = diff;
  const next = new Map(diff.after.map((item) => [item.path, item]));
  const old = new Map(diff.before.map((item) => [item.path, item.sha]));
  const before = new Map<string, string | undefined>();
  const after = new Map<string, Entry[]>();
  const changed = [];
  let size = 0;
  for (const path of new Set([...old.keys(), ...next.keys()])) {
    const item = next.get(path);
    if (item?.sha === old.get(path)) continue;
    if (!path.startsWith('entries/')) return null;
    before.set(path, old.get(path));
    if (item) {
      size += item.size ?? 0;
      if (size > MAX_READ_BYTES) return null;
      changed.push(item);
    }
  }
  if (!changed.length) return null;
  let actual = 0;
  for (const page of batches(changed, (p) => p.size ?? BATCH_BYTES, 32)) {
    check(view);
    const bodies = await source
      ?.blobs(page.map((p) => p.sha))
      .catch(() => null);
    if (!bodies && gitOnly) return null;
    for (const [i, item] of page.entries()) {
      const body =
        bodies?.[i] ?? (await readBlobText(config, request, item.sha));
      if ((actual += new TextEncoder().encode(body).length) > MAX_READ_BYTES)
        return null;
      if ((await blobOid(body)) !== item.sha)
        throw new SyncError('sync.invalidSnapshot', 'blocked');
      after.set(item.path, readEntryDay(item.path, body));
    }
  }
  check(view);
  const saved = await receive({ ...target, before, after }, view);
  if (saved && versions) await saveVersions(versions).catch(() => {});
  return saved;
}

// Derive the old object IDs from local rows, outside any IDB transaction.
// The caller must still compare the selected version when writing.
export async function proveDays(delta: IncomingDays, workspace: Workspace) {
  const old = entryDays(workspace.entries);
  const previous = new Map<string, Entry>();
  for (const [path, sha] of delta.before) {
    const rows = old.get(path);
    if ((rows ? await blobOid(encodeDataFile(rows)) : undefined) !== sha)
      return null;
    for (const e of rows ?? []) previous.set(e.id, e);
  }
  const rows: EntryChange[] = [];
  const entries = workspace.entries.filter(
    (e) => !delta.before.has(entryPath(e)),
  );
  for (const day of delta.after.values()) {
    for (const entry of day) {
      const original = previous.get(entry.id) ?? null;
      previous.delete(entry.id);
      if (!original || !sameContent(original, entry))
        rows.push({ entry, original });
      entries.push(entry);
    }
  }
  // A moved ID must be present at its destination. Deletion is explicit.
  if (previous.size || !rows.length) return null;
  const next = validateWorkspace({ ...workspace, entries });
  return { rows, old, next };
}

export async function currentBase(delta: IncomingDays, view: LocalState) {
  delta.check(view);
  return (
    view.linkedWorkspaceId === view.workspace.manifest.workspaceId &&
    allowIncremental({
      matchingHead: view.baselineHead === delta.previous,
      matchingRemote: view.linkedRemoteKey === delta.key,
      conflicts: !!view.conflicts.length,
      busy: !!(view.syncOwner || view.flight || view.initialUpload),
      recovering: !!view.recoveryPending,
      incomplete: !!(view.historyProgress || view.historyRemaining),
      automatic: !delta.manual,
      enabled: view.autoSync !== false,
      sending: false,
      dirty: !!view.dirty,
    })
  );
}
