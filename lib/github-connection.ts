import { AppError } from './errors.ts';
import { readState, remoteKey, transact } from './browser-store.ts';
import type { LocalState, RemoteConfig } from './local-state.ts';
import {
  credentialIsCurrent,
  getCredentialError,
  readCredential,
  saveCredential,
  type Credential,
} from './github-credential.ts';

// Repository identity is portable; credentials are not. Only accept identities
// this client could produce, including branches with slashes and Unicode.
export function githubRemoteFromKey(key?: string | null): RemoteConfig | null {
  const match =
    /^(github|gitee):([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+):(.+)$/.exec(key || '');
  if (!match || match[0] !== key) return null;
  const [, provider, owner, repo, branch] = match;
  if (provider === 'github' && owner.includes('_')) return null;
  if (
    repo === '.' ||
    repo === '..' ||
    /\s/u.test(branch) ||
    Array.from(branch).some(
      (char) =>
        char.charCodeAt(0) < 32 ||
        char.charCodeAt(0) === 127 ||
        '~^:?*[\\'.includes(char),
    ) ||
    branch.includes('..') ||
    branch.includes('@{') ||
    branch === '@' ||
    branch
      .split('/')
      .some(
        (part) =>
          !part ||
          part.startsWith('.') ||
          part.endsWith('.') ||
          part.endsWith('.lock'),
      )
  )
    return null;
  return {
    provider: provider as RemoteConfig['provider'],
    owner,
    repo,
    branch,
  };
}

export function reconnectRemote(state: LocalState | null): RemoteConfig | null {
  if (!state || state.remote || state.nativeRemoteUrl) return null;
  return githubRemoteFromKey(state.linkedRemoteKey);
}

export function availableCredential(
  key: string,
  current?: Credential,
): Credential {
  const stored = readCredential(key);
  if (credentialIsCurrent(stored)) return stored;
  // Web session-only credentials live in the hook, not browser storage.
  if (current?.key === key && credentialIsCurrent(current)) return current;
  return { ...stored, token: '' };
}

export async function saveConnectionCredential(
  key: string,
  token: string,
  remembered: boolean,
  current?: Credential,
): Promise<Credential> {
  if (!key) throw new AppError('sync.connectionChanged');
  const previous = availableCredential(key, current);
  const nextToken = token.trim() || previous.token;
  if (!nextToken) {
    const failure = getCredentialError();
    if (failure) throw new Error(failure);
    throw new AppError('sync.tokenRequired');
  }
  // Blank means reuse, never clear. Clearing has its own explicit action.
  // Avoid rewriting secure storage on every sync or reconnect.
  if (nextToken === previous.token && remembered === previous.remembered)
    return previous;
  return saveCredential({ key, token: nextToken, remembered });
}

export async function saveGithubConnection(
  remote: RemoteConfig,
  token: string,
  remembered: boolean,
  current?: Credential,
  expected?: { workspaceId: string; connectionRevision: number },
) {
  const config = githubRemoteFromKey(remoteKey(remote));
  if (!config) throw new AppError('sync.invalidConnection');
  const original = await readState();
  const beforeKey = remoteKey(original.remote);
  const nextKey = remoteKey(config);
  const guard = (s: LocalState) => {
    if (
      s.workspace.manifest.workspaceId !==
        original.workspace.manifest.workspaceId ||
      (s.connectionRevision || 0) !== (original.connectionRevision || 0) ||
      remoteKey(s.remote) !== beforeKey ||
      (expected &&
        (s.workspace.manifest.workspaceId !== expected.workspaceId ||
          (s.connectionRevision || 0) !== expected.connectionRevision))
    )
      throw new AppError('sync.connectionChanged');
    if (s.syncOwner) throw new AppError('sync.busy');
    if (s.historyProgress && nextKey && s.historyProgress.key !== nextKey)
      throw new AppError('storage.incomplete');
    if (beforeKey !== nextKey && s.flight)
      throw new Error('请先核对上次提交结果再切换仓库');
  };
  guard(original);
  // A keychain failure must leave a restored workspace disconnected.
  const credential = await saveConnectionCredential(
    nextKey,
    token,
    remembered,
    current,
  );
  const state = await transact(
    (s) => {
      guard(s);
      if (!credentialIsCurrent(credential)) throw new AppError('sync.revoked');
      if (beforeKey !== nextKey && !s.historyRemaining) {
        if (s.baseline) {
          s.linkedWorkspaceId ||= s.baseline.manifest.workspaceId;
          s.linkedRemoteKey ||= beforeKey;
        }
        s.baseline = null;
        delete s.baselineLocations;
        s.baselineHead = null;
        s.lastSyncedAt = null;
      }
      if (beforeKey !== nextKey)
        s.connectionRevision = (s.connectionRevision || 0) + 1;
      s.remote = config;
      delete s.nativeRemoteUrl;
      s.autoBlocked = null;
      s.autoBlockedError = null;
      s.autoFailures = 0;
      s.nextAutoAttemptAt = 0;
      s.revision++;
    },
    { withBaseline: true },
  );
  return { state, credential };
}
