import { createInterface } from 'node:readline/promises';
import { resolve } from 'node:path';
import { AppError } from '../../../lib/errors.ts';
import { describeRemote, isGitRemote } from '../../../lib/remote-target.ts';
import { githubRemote } from '../../../lib/desktop-state.ts';
import {
  clearCredentialIfMatch,
  credentialKeyFor,
  remoteTokenStatus,
  saveSharedConnection,
  syncWithReview,
} from './sync-helpers.mjs';

const localBranch = (flags) => String(flags.branch || 'main');

/** Parse `remote set` arguments into the shared RemoteConfig union. */
export function parseRemoteTarget(arg, flags, isAbsolutePath) {
  if (/^https?:\/\/[^/]*@/.test(arg))
    throw new Error(
      '不要将令牌或密码放在仓库 URL 中，请使用 Git 凭证助手或 SSH',
    );
  const branch = localBranch(flags);
  if (flags.provider || flags.owner || flags.repo) {
    const provider = String(flags.provider || 'github');
    if (!['github', 'gitee'].includes(provider) || !flags.owner || !flags.repo)
      throw new AppError('sync.invalidConnection');
    return {
      provider,
      owner: String(flags.owner),
      repo: String(flags.repo),
      branch,
    };
  }
  const hosted =
    githubRemote({ url: arg, branch }) ||
    (/^[\w.-]+\/[\w.-]+$/.test(arg)
      ? githubRemote({
          url: `https://github.com/${arg}.git`,
          branch,
        })
      : null);
  if (hosted) return hosted;
  if (isAbsolutePath(arg)) return { kind: 'path', path: arg, branch };
  // Bare scp form (`user@host:path`) and ssh:// / https:// endpoints.
  if (
    /^[\w.-]+@[\w.-]+:.+$/.test(arg) ||
    /^ssh:\/\//i.test(arg) ||
    /^https:\/\//i.test(arg)
  )
    return { kind: 'url', url: arg, branch };
  throw new AppError('sync.invalidConnection');
}

export function createRemoteSyncCommands({
  session,
  dir,
  flags,
  locale,
  out,
  requireWorkspace,
  requireInit,
}) {
  return {
    async remote(sub, arg) {
      await requireInit();
      const isAbsolute = (p) =>
        p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('~');
      if (sub === 'set') {
        if (!arg) throw new Error('需要仓库、Git 地址或本机文件夹路径');
        const target = parseRemoteTarget(arg, flags, isAbsolute);
        const normalized =
          target.kind === 'path'
            ? {
                ...target,
                path: target.path.startsWith('~')
                  ? target.path.replace(/^~(?=\/|$)/, process.env.HOME || '')
                  : resolve(target.path),
              }
            : target;
        const token =
          typeof flags.token === 'string'
            ? flags.token
            : process.env.LIFELOG_SYNC_TOKEN ||
              process.env.TIMEFLOW_GITHUB_TOKEN ||
              '';
        const remember = flags.remember !== 'false' && flags.remember !== false;
        const state = await saveSharedConnection({
          session,
          remote: normalized,
          token,
          remember,
          rememberExplicit: flags.remember !== undefined,
          forgetToken: !!flags['forget-token'],
        });
        return {
          remote: describeRemote(state.remote),
          kind: state.remote?.kind ?? 'hosted',
          branch: state.remote?.branch,
          credentials: isGitRemote(state.remote)
            ? 'git-transport'
            : flags.remember !== undefined && !remember
              ? 'unremembered (per-run --token or LIFELOG_SYNC_TOKEN)'
              : remoteTokenStatus(state.remote),
        };
      }
      const view = await session.readView();
      if (sub === 'show' || sub === undefined) {
        return {
          remote: view.remote ? describeRemote(view.remote) : null,
          kind: view.remote?.kind ?? (view.remote ? 'hosted' : null),
          branch: view.remote?.branch ?? null,
          lastSyncedAt: view.lastSyncedAt ?? null,
          baselineHead: view.baselineHead ?? null,
          credentials: view.remote
            ? isGitRemote(view.remote)
              ? 'git-transport'
              : remoteTokenStatus(view.remote)
            : 'none',
          ...(view.remote && !isGitRemote(view.remote)
            ? { credentialKey: credentialKeyFor(view.remote) }
            : {}),
        };
      }
      if (sub === 'forget-token') {
        await clearCredentialIfMatch(view.remote);
        return { remote: describeRemote(view.remote), credentials: 'cleared' };
      }
      throw new Error('用法：remote set / show / forget-token');
    },
    async check() {
      await requireWorkspace(session);
      const { fullWorkspaceCheck } = await import('../../../lib/github.ts');
      const { readCredential } = await import('../../../lib/github-credential.ts');
      const { remoteKey } = await import('../../../lib/browser-store.ts');
      const selected = remoteKey((await session.readView()).remote);
      return fullWorkspaceCheck((key) => {
        if (key !== selected) throw new AppError('sync.connectionChanged');
        return (
          (typeof flags.token === 'string'
            ? flags.token
            : process.env.LIFELOG_SYNC_TOKEN) || readCredential(key).token
        );
      });
    },
    async sync() {
      await requireWorkspace(session);
      const yes = !!flags.yes;
      const interactive = !yes && process.stdin.isTTY && process.stderr.isTTY;
      const notes = [];
      const review = async (req) => {
        const summary = summarizeRequest(req, locale);
        notes.push(summary);
        if (
          req.kind === 'merge' &&
          req.differentWorkspace &&
          !flags['merge-workspace']
        )
          throw new AppError('cli.mergeWorkspaceRequired');
        if (yes) return;
        if (!interactive) throw new AppError('review.cancelled');
        const rl = createInterface({
          input: process.stdin,
          output: process.stderr,
        });
        try {
          const answer = await rl.question(
            (locale === 'en' ? 'Proceed? [y/N] ' : '确认继续？[y/N] ') +
              summary.replace(/\n/g, ' ') +
              ' ',
          );
          if (!/^y(es)?$/i.test(answer.trim()))
            throw new AppError('review.cancelled');
        } finally {
          rl.close();
        }
      };
      const token =
        typeof flags.token === 'string'
          ? flags.token
          : process.env.LIFELOG_SYNC_TOKEN || undefined;
      const after = await syncWithReview({
        session,
        review,
        forceJoin: !!flags['merge-workspace'],
        backupDest: flags.backup ? String(flags.backup) : undefined,
        oneOffToken: token,
        remember: flags.remember === 'true' || flags.remember === true,
      });
      return {
        syncedAt: after.lastSyncedAt ?? null,
        head: after.baselineHead ?? null,
        conflicts: after.conflicts?.length || 0,
        historyRemaining: after.historyRemaining ?? 0,
        remote: describeRemote(after.remote),
        ...(notes.length ? { reviewed: notes } : {}),
      };
    },
    out,
    dir,
  };
}

function summarizeRequest(req, locale) {
  const target = req.target ? describeRemote(req.target) : '';
  const en = locale === 'en';
  const kindText = {
    'init-local': en
      ? `Initialize sync repository at ${target} and write first commit`
      : `初始化同步仓库（${target}）并写入首批提交`,
    upload: en
      ? `Upload local records to ${target}`
      : `将本机记录上传至 ${target}`,
    merge: en
      ? `Merge local records with ${target}`
      : `将本机记录与 ${target} 合并`,
    upgrade: en
      ? `Convert repository layout at ${target}`
      : `转换远端仓库布局（${target}）`,
  }[req.kind];
  return kindText || req.kind;
}
