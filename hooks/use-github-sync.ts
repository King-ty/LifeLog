'use client';
import { individualConflicts } from '@/lib/conflict-scope';
import { useWorkspaceReview } from '@/components/workspace-review';
import type { DownloadProgress } from '@/lib/local-state';
import { useI18n } from '@/components/i18n-provider';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  AutoSyncQueue,
  queueEdits,
  syncActivity,
  type SyncPhase,
} from '@/lib/auto-sync';
import { countOverlappingEntries } from '@/lib/entry-intervals';
import {
  readState,
  readRecordingView,
  transact,
  remoteKey,
  workspaceDirty,
  type LocalState,
  type RemoteConfig,
} from '@/lib/browser-store';
import {
  availableCredential,
  saveConnectionCredential,
  saveGithubConnection,
} from '@/lib/github-connection';
import {
  readCredential,
  saveCredential,
  getCredentialError,
  type Credential,
  credentialIsCurrent,
} from '@/lib/github-credential';
import { SyncError } from '@/lib/sync-error';
import { getPlatform } from '@/lib/platform';
import { AppError, storedError } from '@/lib/errors';
import { isGitRemote } from '@/lib/remote-target';

const gitOnlyCredential = (key: string): Credential => ({
  key,
  token: '',
  remembered: false,
  generation: '',
});
const hasSyncAuth = (
  remote: RemoteConfig | null | undefined,
  credential: Credential,
) =>
  !!remote &&
  (isGitRemote(remote)
    ? !!getPlatform().git
    : !!credential.token && credential.key === remoteKey(remote));

export function useGithubSync(
  state: LocalState | null,
  demo: boolean,
  onNotice?: (text: string) => void,
) {
  const { tr, message } = useI18n();
  const notifySyncedOverlaps = useEffectEvent((count: number) => {
    onNotice?.(
      tr(
        '同步完成，有 {{count}} 条新同步的记录与已有时间重叠，可在“所有记录”中查看调整',
        {
          count,
        },
      ),
    );
  });

  const { review, pending } = useWorkspaceReview();
  const [download, setDownload] = useState<DownloadProgress>();
  const [online, setOnline] = useState(true);
  const [phase, setPhase] = useState<SyncPhase>({ phase: 'idle' });
  const [credentialError, setCredentialError] = useState(getCredentialError);
  const [credential, setCredentialState] = useState<Credential>({
    key: '',
    token: '',
    remembered: true,
    generation: '',
  });
  const credentialRef = useRef(credential);
  const editingConnection = useRef(false);
  const credentialController = useRef<AbortController | null>(null);
  function resetLease() {
    credentialController.current?.abort();
    credentialController.current = new AbortController();
  }
  const latest = useRef({ state, demo });
  useEffect(() => {
    latest.current = { state, demo };
  }, [state, demo]);
  const queue = useRef<AutoSyncQueue | null>(null);
  const key = remoteKey(state?.remote || null);
  useEffect(() => {
    const allowed = () => {
      const { state: s, demo: d } = latest.current;
      return (
        !!s?.remote &&
        !editingConnection.current &&
        !d &&
        s.autoSync !== false &&
        individualConflicts(s.conflicts) &&
        hasSyncAuth(s.remote, credentialRef.current) &&
        getPlatform().lifecycle.online() &&
        getPlatform().lifecycle.active()
      );
    };
    const q = new AutoSyncQueue(
      async (automatic, requestedAt, forceJoin) => {
        const before = await readRecordingView();
        const gitOnly = isGitRemote(before.remote);
        const c = gitOnly
          ? gitOnlyCredential(remoteKey(before.remote))
          : credentialRef.current;
        if (latest.current.demo) throw new SyncError('sync.demo', 'blocked');
        // Manual retry must reach the server even if a platform's network
        // hint is stale. Automatic work still waits for connectivity.
        // Local folder targets stay usable without a network hint.
        if (
          automatic &&
          before.remote?.kind !== 'path' &&
          !getPlatform().lifecycle.online()
        )
          throw new SyncError('sync.offline', 'retry', 5000);
        if (!gitOnly && (!c.token || c.key !== remoteKey(before.remote)))
          throw new SyncError('sync.tokenRequired', 'blocked');
        const revision = c.generation;
        const signal = credentialController.current?.signal;
        const { syncGithub } = await import('@/lib/github');
        let captured = before.workspace;
        setDownload(undefined);
        const after = await syncGithub(c.token, {
          review,
          onDownload: setDownload,
          onCaptured: (workspace) => {
            captured = workspace;
          },
          automatic,
          requestedAt,
          forceJoin,
          expectedRemoteKey: c.key,
          expectedConnectionRevision: before.connectionRevision || 0,
          signal,
          credentialValid: () =>
            credentialIsCurrent(c) &&
            credentialRef.current.generation === revision &&
            credentialRef.current.token === c.token &&
            credentialRef.current.key === c.key,
        });
        if (
          !after.workspace.entryWindow &&
          !captured.entryWindow &&
          after.revision !== before.revision
        ) {
          const previous = new Map(
            captured.entries.map((e) => [e.id, e.updatedAt]),
          );
          const touched = after.workspace.entries
            .filter((e) => previous.get(e.id) !== e.updatedAt)
            .map((e) => e.id);
          const overlaps = countOverlappingEntries(
            after.workspace.entries,
            touched,
          );
          if (overlaps) notifySyncedOverlaps(overlaps);
        }
        return !after.conflicts.length && workspaceDirty(after);
      },
      allowed,
      setPhase,
    );
    queue.current = q;
    resetLease();
    let disposed = false;
    queueMicrotask(() => {
      if (!disposed) setOnline(getPlatform().lifecycle.online());
    });
    const wake = () => {
      setOnline(getPlatform().lifecycle.online());
      q.watch(undefined, true);
    };
    const storageChanged = () => {
      resetLease();
      const c = readCredential(remoteKey(latest.current.state?.remote || null));
      credentialRef.current = c;
      setCredentialState(c);
      q.reset();
      q.watch(undefined, true);
    };
    const stopCredential = getPlatform().credentials.observe(storageChanged);
    const stopLifecycle = getPlatform().lifecycle.subscribe(wake, (error) =>
      setCredentialError(String(error)),
    );
    return () => {
      disposed = true;
      credentialController.current?.abort();
      stopCredential();
      q.dispose();
      queue.current = null;
      stopLifecycle();
    };
  }, [review]);
  useEffect(() => {
    if (demo) return;
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) return;
      const c =
        credentialRef.current.key === key
          ? credentialRef.current
          : readCredential(key);
      if (
        credentialRef.current.key !== c.key ||
        credentialRef.current.token !== c.token
      )
        resetLease();
      credentialRef.current = c;
      setCredentialState(c);
    });
    return () => {
      disposed = true;
    };
  }, [key, demo]);
  useEffect(() => {
    // A CLI URL or branch change can keep the same GitHub identity while
    // advancing its connection epoch. Revoke the old request lease and retry
    // with the current configuration even when the credential is unchanged.
    resetLease();
    queue.current?.reset();
    queue.current?.request(true);
  }, [key, credential.token, demo, state?.autoSync, state?.connectionRevision]);
  // A conflict changes which records may sync, never the credential lease.
  const conflictCount = state?.conflicts.length ?? 0;
  const priorConflicts = useRef(conflictCount);
  useEffect(() => {
    if (priorConflicts.current === conflictCount) return;
    priorConflicts.current = conflictCount;
    queue.current?.reset();
    queue.current?.request(true);
  }, [conflictCount]);
  const previousActivity = useRef<ReturnType<typeof syncActivity> | null>(null);
  useEffect(() => {
    const next =
      state?.remote && state.autoSync !== false && !demo
        ? syncActivity(state)
        : null;
    if (next && queue.current)
      queueEdits(queue.current, previousActivity.current, next);
    previousActivity.current = next;
    queue.current?.watch(next?.active ?? false);
  }, [state, demo, credential.token]);
  async function setCredential(token: string, remembered: boolean) {
    const s = await readRecordingView(true);
    const key = remoteKey(s.remote);
    if (!key) throw new Error(tr('请先保存仓库连接'));
    let value: Credential;
    if (isGitRemote(s.remote)) {
      value = gitOnlyCredential(key);
      setCredentialError('');
    } else {
      try {
        value = await saveConnectionCredential(
          key,
          token,
          remembered,
          credentialRef.current,
        );
        setCredentialError('');
      } catch (error) {
        setCredentialError(getCredentialError());
        throw error;
      }
    }
    resetLease();
    credentialRef.current = value;
    setCredentialState(value);
    if (
      s.autoBlocked ||
      s.autoBlockedError ||
      s.autoFailures ||
      s.nextAutoAttemptAt
    ) {
      await (getPlatform().workspace.syncStatus ?? transact)((current) => {
        if (
          remoteKey(current.remote) !== key ||
          current.connectionRevision !== s.connectionRevision
        )
          throw new SyncError('sync.connectionChanged', 'blocked');
        current.autoBlocked = null;
        current.autoBlockedError = null;
        current.autoFailures = 0;
        current.nextAutoAttemptAt = 0;
      });
    }
    queue.current?.reset();
    queue.current?.request();
  }
  async function saveConnection(
    remote: RemoteConfig,
    token: string,
    remembered: boolean,
    expected?: { workspaceId: string; connectionRevision: number },
  ) {
    if (latest.current.demo) throw new AppError('sync.demo');
    if (editingConnection.current) throw new AppError('sync.busy');
    editingConnection.current = true;
    queue.current?.pause();
    resetLease();
    try {
      const saved = await saveGithubConnection(
        remote,
        token,
        remembered,
        credentialRef.current,
        expected,
      );
      credentialRef.current = saved.credential;
      setCredentialState(saved.credential);
      setCredentialError('');
      latest.current = { ...latest.current, state: saved.state };
      return saved.state;
    } catch (error) {
      setCredentialError(getCredentialError());
      throw error;
    } finally {
      editingConnection.current = false;
      queue.current?.reset();
      queue.current?.request();
    }
  }
  async function syncNow(
    token: string,
    remembered: boolean,
    forceJoin = false,
  ) {
    await setCredential(token, remembered);
    await queue.current?.syncNow(forceJoin);
  }
  async function loadRemote(token: string, remembered: boolean) {
    if (latest.current.demo) throw new Error(tr('示例模式不连接仓库'));
    await setCredential(token, remembered);
    queue.current?.pause();
    const before = await readState(),
      c = credentialRef.current;
    try {
      const { adoptRemote } = await import('@/lib/github');
      await adoptRemote(
        c.token,
        (original) =>
          review(
            { kind: 'replace', target: original.remote!, original },
            credentialController.current?.signal,
          ),
        {
          expectedRemoteKey: c.key,
          expectedConnectionRevision: before.connectionRevision || 0,
          signal: credentialController.current?.signal,
          credentialValid: () =>
            credentialIsCurrent(c) &&
            credentialRef.current.generation === c.generation,
        },
      );
      return await readState();
    } finally {
      queue.current?.reset();
      queue.current?.request();
    }
  }
  async function clearCredential() {
    let cleared: Credential;
    try {
      cleared = await saveCredential({ key: '', token: '', remembered: false });
      setCredentialError('');
    } catch (error) {
      setCredentialError(getCredentialError());
      throw error;
    }
    resetLease();
    credentialRef.current = { ...cleared, key };
    setCredentialState(credentialRef.current);
    queue.current?.pause();
  }
  const status = demo
    ? tr('示例模式')
    : credentialError
      ? credentialError
      : state?.nativeRemoteUrl
        ? tr('已连接标准 Git 仓库，请通过 CLI 同步')
        : !state?.remote
          ? tr('尚未连接仓库')
          : state.autoSync === false
            ? tr('手动同步模式')
            : state.conflicts.length
              ? state.autoBlocked || !individualConflicts(state.conflicts)
                ? tr('有冲突，自动同步已暂停')
                : tr('冲突和关联记录待处理，其余记录可继续同步')
              : !hasSyncAuth(state.remote, credential) &&
                  !isGitRemote(state.remote)
                ? tr('等待令牌，填写后保存连接')
                : !online
                  ? tr('离线中，本机记录已保存，联网后自动同步')
                  : (state.autoBlocked
                      ? message(
                          storedError(
                            state.autoBlocked,
                            state.autoBlockedError,
                          ),
                        )
                      : '') ||
                    (phase.phase === 'blocked'
                      ? message(phase.error || phase.message)
                      : '') ||
                    (phase.phase === 'running'
                      ? tr('正在同步…')
                      : phase.phase === 'retry'
                        ? tr('稍后自动重试')
                        : phase.phase === 'scheduled'
                          ? tr('等待同步…')
                          : tr('自动同步已开启'));
  return {
    phase,
    review,
    pending,
    download:
      phase.phase === 'running' &&
      state?.historyProgress &&
      download?.key === key &&
      download.head === state.historyProgress.head
        ? download
        : state?.historyProgress,
    status,
    credential,
    credentialError,
    hasCredentialFor: (remote: RemoteConfig) =>
      !!availableCredential(remoteKey(remote), credentialRef.current).token,
    saveConnection,
    setCredential,
    clearCredential,
    syncNow,
    async fullCheck() {
      if (latest.current.demo) throw new SyncError('sync.demo', 'blocked');
      const { fullWorkspaceCheck } = await import('@/lib/github');
      return fullWorkspaceCheck(
        (key) => availableCredential(key, credentialRef.current).token,
      );
    },
    loadRemote,
  };
}
