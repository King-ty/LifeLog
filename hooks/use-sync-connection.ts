'use client';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import type { ConfirmRequest } from '@/components/confirm-request';
import { readState, remoteKey, type LocalState } from '@/lib/browser-store';
import { reconnectRemote } from '@/lib/github-connection';
import { isHostedRemote } from '@/lib/remote-target';
import type { useGithubSync } from '@/hooks/use-github-sync';

export type RemoteForm = {
  provider: 'github' | 'gitee';
  owner: string;
  repo: string;
  branch: string;
};

const emptyRemote = (): RemoteForm => ({
  provider: 'github',
  owner: '',
  repo: '',
  branch: 'main',
});

export function useSyncConnection({
  state,
  setState,
  demo,
  githubSync,
  notify,
  setConfirm,
}: {
  state: LocalState | null;
  setState: (next: LocalState) => void;
  demo: boolean;
  githubSync: ReturnType<typeof useGithubSync>;
  notify: (text: string, error?: boolean) => void;
  setConfirm: (request: ConfirmRequest | null) => void;
}) {
  const { tr, message: localizeMessage } = useI18n();
  const [token, setToken] = useState('');
  const [rememberToken, setRememberToken] = useState(true);
  const [remoteForm, setRemoteForm] = useState<RemoteForm>(emptyRemote);
  const credentialKey = JSON.stringify([
    githubSync.credential.key,
    githubSync.credential.remembered,
  ]);
  const [previousCredentialKey, setPreviousCredentialKey] =
    useState(credentialKey);
  if (previousCredentialKey !== credentialKey) {
    setPreviousCredentialKey(credentialKey);
    setRememberToken(githubSync.credential.remembered);
  }
  const connectionKey = JSON.stringify([
    remoteKey(state?.remote || null),
    state?.linkedRemoteKey,
  ]);
  const [previousConnectionKey, setPreviousConnectionKey] = useState('');
  if (connectionKey !== previousConnectionKey) {
    setPreviousConnectionKey(connectionKey);
    const saved = state?.remote;
    const suggested = reconnectRemote(state);
    setRemoteForm(
      (isHostedRemote(saved) ? saved : null) ||
        (isHostedRemote(suggested) ? suggested : null) ||
        emptyRemote(),
    );
    setToken('');
  }
  const suggestedRemote = reconnectRemote(state);
  const reconnecting =
    !!suggestedRemote && remoteKey(remoteForm) === remoteKey(suggestedRemote);
  const savedFormCredential = githubSync.hasCredentialFor(remoteForm);
  const syncing = githubSync.phase.phase === 'running' || !!state?.syncOwner;

  async function doSync() {
    if (demo) {
      notify(tr('示例模式不连接仓库，请先返回自己的工作区'), true);
      return;
    }
    try {
      await githubSync.syncNow(token, rememberToken);
      const saved = await readState();
      setState(saved);
      notify(
        saved.conflicts.length
          ? tr('其余记录已同步，冲突和关联记录仍待处理')
          : tr('已确认同步到仓库'),
      );
    } catch (e) {
      setState(await readState());
      notify(localizeMessage(e), true);
    }
  }

  async function saveRemoteForm() {
    if (!state) return;
    if (!remoteForm.owner || !remoteForm.repo || !remoteForm.branch)
      throw new Error(tr('请完整填写连接配置'));
    const remote = { ...remoteForm };
    const expected = {
      workspaceId: state.workspace.manifest.workspaceId,
      connectionRevision: state.connectionRevision || 0,
    };
    const run = async () => {
      if (reconnecting) setConfirm(null);
      setState(
        await githubSync.saveConnection(remote, token, rememberToken, expected),
      );
      setToken('');
      if (reconnecting) {
        try {
          await githubSync.syncNow('', rememberToken);
          notify(tr('已重新连接并同步；原自动同步设置保持不变'));
        } finally {
          setState(await readState());
        }
      } else {
        notify(tr('连接已保存；开启自动同步且令牌可用时将自动连接'));
      }
    };
    if (reconnecting) {
      setConfirm({
        title: tr('重新连接这个仓库？'),
        actionLabel: tr('连接并同步'),
        text: tr(
          '将连接 {{repository}}（{{branch}}），合并本机恢复的数据与仓库现有记录。同一条记录不同的修改会保留双方版本供选择，不会直接用备份覆盖仓库。',
          {
            repository: `${remote.owner}/${remote.repo}`,
            branch: remote.branch,
          },
        ),
        run,
      });
    } else await run();
  }

  return {
    token,
    setToken,
    rememberToken,
    setRememberToken,
    remoteForm,
    setRemoteForm,
    suggestedRemote,
    reconnecting,
    savedFormCredential,
    syncing,
    doSync,
    saveRemoteForm,
  };
}
export type SyncConnection = ReturnType<typeof useSyncConnection>;
