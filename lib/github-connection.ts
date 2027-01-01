import { AppError } from './errors.ts';
import { getPlatform } from './platform/index.ts';
import {
  readRecordingView,
  readState,
  remoteKey,
  transact,
} from './browser-store.ts';
import type { LocalState, RemoteConfig } from './local-state.ts';
import {
  credentialIsCurrent,
  getCredentialError,
  readCredential,
  saveCredential,
  type Credential,
} from './github-credential.ts';

import { githubRemoteFromKey } from './remote-identity.ts';
import { isGitRemote, remoteKeysEquivalent } from './remote-target.ts';
export { githubRemoteFromKey };

export function reconnectRemote(state: LocalState | null): RemoteConfig | null {
  if (!state || state.remote || state.nativeRemoteUrl) return null;
  return githubRemoteFromKey(state.linkedRemoteKey);
}

// Folder and direct URL connections use native Git authentication. The
// sync owner still checks the connection revision, workspace and abort signal.
export function syncCredentialValid(
  remote: RemoteConfig | null | undefined,
  issued: Credential,
  active: Credential,
): boolean {
  if (!remote || issued.key !== remoteKey(remote)) return false;
  if (isGitRemote(remote)) return issued.token === '';
  return (
    credentialIsCurrent(issued) &&
    active.key === issued.key &&
    active.generation === issued.generation &&
    active.token === issued.token
  );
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
  options?: { credential?: 'current' | 'unremembered' },
) {
  const config = isGitRemote(remote)
    ? remote
    : githubRemoteFromKey(remoteKey(remote));
  if (!config) throw new AppError('sync.invalidConnection');
  const gitOnly = isGitRemote(config);
  const store = getPlatform().workspace;
  const view = await readRecordingView(true);
  // The first connection has no baseline to discard. Check the persisted
  // header inside the write as a projection cannot prove absence of a flight.
  const connect =
    store.syncStatus &&
    view.workspace.entryWindow &&
    !view.remote &&
    !view.nativeRemoteUrl &&
    !view.baselineHead &&
    !view.linkedRemoteKey &&
    !view.linkedWorkspaceId &&
    !view.historyProgress &&
    !view.recoveryPending &&
    !view.initialUpload
      ? store.syncStatus
      : undefined;
  const original =
    connect || !view.workspace.entryWindow ? view : await readState();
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
    if (
      beforeKey !== nextKey &&
      (s.flight || s.initialUpload?.publishing) &&
      !s.recoveryPending
    )
      throw new Error('请先核对上次提交结果再切换仓库');
  };
  guard(original);
  // Git-only targets (local folders, SSH agent, credential helpers) carry no
  // app-stored token and must never touch the OS keychain.
  const unremembered = options?.credential === 'unremembered';
  // Explicit "do not remember": clear the workspace's stored keychain entry
  // (same semantics as the GUI unremembered toggle) and persist only the
  // connection metadata — callers (CLI one-shot runs) pass a token per sync.
  const credential: Credential = gitOnly
    ? { key: nextKey, token: '', remembered: false, generation: '' }
    : unremembered
      ? await saveCredential({ key: '', token: '', remembered: false }).then(
          () => ({
            ...readCredential(nextKey),
            key: nextKey,
            token: '',
            remembered: false,
          }),
        )
      : await saveConnectionCredential(nextKey, token, remembered, current);
  // Restored backups carry a one-way portable hash for local/URL remotes;
  // keep recovered progress when reconnecting that same repository.
  const portableReconnect = original.recoveryPending
    ? await remoteKeysEquivalent(nextKey, original.linkedRemoteKey)
    : false;
  const apply = (s: LocalState) => {
    guard(s);
    if (!gitOnly && !unremembered && !credentialIsCurrent(credential))
      throw new AppError('sync.revoked');
    if (
      beforeKey !== nextKey &&
      !s.historyRemaining &&
      !(
        s.recoveryPending &&
        (nextKey === s.linkedRemoteKey ||
          (portableReconnect &&
            s.linkedRemoteKey === original.linkedRemoteKey &&
            s.recoveryPending === original.recoveryPending))
      )
    ) {
      if (s.baseline) {
        s.linkedWorkspaceId ||= s.baseline.manifest.workspaceId;
        s.linkedRemoteKey ||= beforeKey;
      }
      if (s.recoveryPending) {
        s.flight = null;
        delete s.recoveryPending;
      }
      s.baseline = null;
      s.baselineHead = null;
      s.lastSyncedAt = null;
    }
    if (beforeKey !== nextKey) {
      delete s.approvedTarget;
      delete s.initialUpload;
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
  };
  const state = connect
    ? await connect(apply, 'connect')
    : await transact(apply, { withBaseline: true });
  return { state, credential };
}
