import { isGitRemote, remoteIdentityKey } from '../../../lib/remote-target.ts';
import { readCredential } from '../../../lib/github-credential.ts';
import {
  saveConnectionCredential,
  saveGithubConnection,
} from '../../../lib/github-connection.ts';
import { getPlatform } from '../../../lib/platform/index.ts';
import { AppError } from '../../../lib/errors.ts';
import { SyncError } from '../../../lib/sync-error.ts';
import { exportWorkspaceZip } from '../shared/backup-ops.ts';

export const credentialKeyFor = (remote) => remoteIdentityKey(remote);

export function remoteTokenStatus(remote) {
  const stored = remote ? readCredential(remoteIdentityKey(remote)) : null;
  return stored?.token ? 'stored' : 'token-required';
}

/** Persist (or explicitly clear) connection credentials through the shared keychain port. */
export async function saveSharedConnection({
  session: _session,
  remote,
  token,
  remember,
  rememberExplicit = false,
  forgetToken,
}) {
  if (forgetToken) await clearCredentialIfMatch(remote);
  if (isGitRemote(remote)) {
    const saved = await saveGithubConnection(remote, '', false);
    return saved.state;
  }
  if (rememberExplicit && !remember) {
    // Explicit --remember false (mirrors the GUI unremembered semantics):
    // persist connection metadata without writing the supplied token and clear
    // any previously stored workspace token; per-run tokens go to sync.
    const saved = await saveGithubConnection(
      remote,
      '',
      false,
      undefined,
      undefined,
      { credential: 'unremembered' },
    );
    return saved.state;
  }
  const supplied = token.trim();
  const stored = readCredential(remoteIdentityKey(remote));
  if (supplied && remember) {
    const saved = await saveGithubConnection(remote, supplied, true);
    return saved.state;
  }
  if (stored.token && !supplied) {
    const saved = await saveGithubConnection(
      remote,
      '',
      stored.remembered,
      stored,
    );
    return saved.state;
  }
  throw new AppError('sync.tokenRequired');
}

export async function clearCredentialIfMatch(remote) {
  if (!remote || isGitRemote(remote)) return;
  const key = remoteIdentityKey(remote);
  await getPlatform().credentials.save({ key, token: '', remembered: false });
}

/** Translate the shared GUI-oriented repository-moved guard into CLI flag guidance. */
function cliSyncGuarded(promise) {
  return promise.catch((error) => {
    if (
      /已更换数据仓库|仓库属于另一个工作区|仓库工作区发生变化/.test(
        String(error?.message ?? ''),
      )
    )
      throw new AppError('cli.mergeWorkspaceRequired');
    throw error;
  });
}

export async function syncWithReview({
  session,
  review,
  forceJoin,
  backupDest,
  oneOffToken,
  remember,
  syncGithubImpl,
}) {
  const before = await session.readView();
  const remote = before.remote;
  if (!remote) throw new SyncError('sync.invalidConnection', 'blocked');
  const key = remoteIdentityKey(remote);
  const guardedReview = async (request, signal) => {
    await review(request, signal);
    if (backupDest && request.kind !== 'upgrade')
      await exportWorkspaceZip(session.context, backupDest);
  };
  const syncGithub = syncGithubImpl ?? (await import('../../../lib/github.ts')).syncGithub;
  if (isGitRemote(remote))
    return cliSyncGuarded(
      syncGithub('', {
        review: guardedReview,
        forceJoin,
        expectedRemoteKey: key,
      }),
    );
  const token = oneOffToken?.trim() || readCredential(key).token;
  if (oneOffToken?.trim() && remember)
    await saveConnectionCredential(key, oneOffToken.trim(), true);
  if (!token) throw new AppError('sync.tokenRequired');
  const generation = readCredential(key).generation;
  return cliSyncGuarded(
    syncGithub(token, {
      review: guardedReview,
      forceJoin,
      expectedRemoteKey: key,
      credentialValid: () => {
        const current = readCredential(key);
        return (
          current.generation === generation &&
          (current.token === token || !!oneOffToken?.trim())
        );
      },
    }),
  );
}
