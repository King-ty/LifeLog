import { compactRecovery, expandRecovery } from './merge-base.ts';
import { fileBaseVersion } from './file-base-version.ts';
import { locationsOf, retainedLocations } from './entry-path.ts';
import type { Workspace } from './core.ts';
const localTrees = new WeakMap<LocalState, Workspace>();
import { clone, fromFiles, toFiles, validateWorkspace } from './core.ts';
import type { LocalState, RemoteConfig } from './local-state.ts';

export type DesktopSnapshot = {
  files: Record<string, string>;
  meta: Record<string, unknown> | null;
  version: string;
  path: string;
};

type GitRemote = { url: string; branch: string };
type Metadata = Record<string, unknown> & {
  remote?: Partial<GitRemote> | null;
  linkedRemoteKey?: string | null;
};

// The CLI keeps Git URLs (including SSH); the desktop transport uses the host's
// API. Derive its identity without changing an existing Git authentication URL.
export function githubRemote(value: unknown): RemoteConfig | null {
  const remote = value as Partial<GitRemote> | null;
  if (
    !remote ||
    typeof remote.url !== 'string' ||
    typeof remote.branch !== 'string'
  )
    return null;
  let path: string;
  let provider: RemoteConfig['provider'] = 'github';
  const scp = /^git@(github|gitee)\.com:([^?#]+)$/i.exec(remote.url);
  if (scp) {
    provider = scp[1].toLowerCase() as RemoteConfig['provider'];
    path = scp[2];
  } else {
    try {
      const url = new URL(remote.url);
      if (
        !['github.com', 'gitee.com'].includes(url.hostname.toLowerCase()) ||
        url.search ||
        url.hash ||
        url.password ||
        !['https:', 'ssh:'].includes(url.protocol) ||
        (url.protocol === 'https:' && (url.username || url.port)) ||
        (url.protocol === 'ssh:' &&
          (url.username !== 'git' || (url.port && url.port !== '22')))
      )
        return null;
      provider =
        url.hostname.toLowerCase() === 'gitee.com' ? 'gitee' : 'github';
      path = url.pathname.slice(1);
    } catch {
      return null;
    }
  }
  const match = /^([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+)\/?$/.exec(path);
  if (!match || (provider === 'github' && match[1].includes('_'))) return null;
  const repo = match[2].replace(/\.git$/i, '');
  if (!repo || repo === '.' || repo === '..') return null;
  return { provider, owner: match[1], repo, branch: remote.branch };
}

function key(remote: RemoteConfig | null) {
  return remote
    ? `${remote.provider}:${remote.owner.toLowerCase()}/${remote.repo.toLowerCase()}:${remote.branch}`
    : '';
}

function linkedKey(meta: Metadata): string | null {
  if (typeof meta.linkedRemote === 'string' && meta.linkedRemote) {
    try {
      const parsed = githubRemote(JSON.parse(meta.linkedRemote));
      return parsed
        ? key(parsed)
        : meta.linkedRemoteKey?.startsWith('git-local:')
          ? meta.linkedRemoteKey
          : `git:${meta.linkedRemote}`;
    } catch {
      return `git:${meta.linkedRemote}`;
    }
  }
  return meta.linkedRemoteKey || null;
}

const SHARED_FIELDS = [
  'version',
  'revision',
  'deviceId',
  'entryUndo',
  'historyRemaining',
  'historyProgress',
  'widgetSettings',
  'habitWidgetReceipts',
  'baseline',
  'baselineHead',
  'recoveryPending',
  'baselineLocations',
  'conflicts',
  'lastSyncedAt',
  'flight',
  'autoSync',
  'approvedTarget',
  'localRevision',
  'linkedWorkspaceId',
  'connectionRevision',
  'nextAutoAttemptAt',
  'autoBlocked',
  'autoBlockedError',
  'autoFailures',
  'joinBackups',
  'syncOwner',
] as const;

export function decodeDesktopState(
  snapshot: DesktopSnapshot,
  makeInitial: () => LocalState,
): LocalState {
  const state = makeInitial();
  if (!Object.keys(snapshot.files).length && !snapshot.meta) return state;
  const workspace = fromFiles(snapshot.files);
  if (!workspace) throw new Error('本机工作区清单缺失，未覆盖现有记录');
  state.workspace = workspace;
  if (Object.keys(locationsOf(workspace) || {}).length)
    localTrees.set(state, workspace);
  // A cloned data repository intentionally excludes .timeflow-local. Attach
  // a new device identity while retaining all portable records verbatim.
  if (!snapshot.meta) return state;
  const meta = snapshot.meta as Metadata | null;
  if (
    !meta ||
    meta.version !== 1 ||
    typeof meta.deviceId !== 'string' ||
    !meta.deviceId
  )
    throw new Error('本机工作区状态文件缺失或格式不受支持，未覆盖现有记录');
  for (const field of SHARED_FIELDS)
    if (meta[field] !== undefined)
      Object.assign(state, { [field]: clone(meta[field]) });
  expandRecovery(workspace, state);
  if (state.baseline) validateWorkspace(state.baseline);
  state.remote = githubRemote(meta.remote);
  state.nativeRemoteUrl =
    !state.remote && typeof meta.remote?.url === 'string'
      ? meta.remote.url
      : undefined;
  state.linkedRemoteKey = linkedKey(meta);
  if (meta.localRevision === undefined) state.localRevision = state.revision;
  return state;
}

export function encodeDesktopState(
  state: LocalState,
  previousMeta: Metadata | null,
  visitEntry?: Parameters<typeof toFiles>[2],
): { files: Record<string, string>; meta: Metadata } {
  validateWorkspace(state.workspace);
  const previous = previousMeta || {};
  const meta: Metadata = clone(previous);
  for (const field of SHARED_FIELDS) {
    if (state[field] === undefined) delete meta[field];
    else meta[field] = clone(state[field]);
  }
  const previousGithub = githubRemote(previous.remote);
  if (state.remote) {
    meta.remote =
      key(previousGithub) === key(state.remote)
        ? clone(previous.remote)
        : {
            url: `https://${state.remote.provider}.com/${state.remote.owner}/${state.remote.repo}.git`,
            branch: state.remote.branch,
          };
  } else {
    // Unsupported Git providers remain available through CLI. Ordinary UI
    // writes must not disconnect them just because the API adapter is absent.
    meta.remote =
      state.nativeRemoteUrl &&
      state.nativeRemoteUrl === previous.remote?.url &&
      !previousGithub
        ? clone(previous.remote)
        : null;
  }
  meta.linkedRemoteKey = state.linkedRemoteKey || null;
  if (!state.linkedRemoteKey) meta.linkedRemote = null;
  else if (state.linkedRemoteKey === key(state.remote) && meta.remote)
    meta.linkedRemote = JSON.stringify(meta.remote);
  else if (state.linkedRemoteKey !== linkedKey(previous)) {
    const parts = /^(github|gitee):([^/]+)\/([^:]+):(.+)$/.exec(
      state.linkedRemoteKey,
    );
    meta.linkedRemote = parts
      ? JSON.stringify({
          url: `https://${parts[1]}.com/${parts[2]}/${parts[3]}.git`,
          branch: parts[4],
        })
      : null;
  }
  if (
    state.remote?.provider === 'github' &&
    state.linkedRemoteKey === key(state.remote)
  )
    compactRecovery(state.workspace, meta, fileBaseVersion, 'by-id');
  else compactRecovery(state.workspace, meta);
  const previousTree = localTrees.get(state);
  return {
    files: toFiles(
      state.workspace,
      previousTree ? retainedLocations(previousTree, state.workspace) : {},
      visitEntry,
    ),
    meta,
  };
}
