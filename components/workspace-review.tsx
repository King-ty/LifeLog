'use client';
import { useCallback, useEffect, useState, useRef } from 'react';
import type { ReviewRequest, WorkspaceReview } from '@/lib/workspace-review';
import { saveBackupArchive } from '@/lib/backup-import';
import { getPlatform } from '@/lib/platform';
import { AppError } from '@/lib/errors';
import { describeRemote, isHostedRemote } from '@/lib/remote-target';
import { useI18n } from './i18n-provider';
import { Button } from './ui/button';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from './ui/alert-dialog';

type Pending = { request: ReviewRequest; finish: (ok: boolean) => void };
export function useWorkspaceReview() {
  const [pending, setPending] = useState<Pending>();
  const active = useRef<Pending | undefined>(undefined);
  useEffect(() => () => active.current?.finish(false), []);
  const review = useCallback<WorkspaceReview>(
    (request, signal) =>
      new Promise<void>((resolve, reject) => {
        if (active.current || signal?.aborted) {
          reject(new AppError('sync.busy'));
          return;
        }
        const release = new AbortController();
        function finish(ok: boolean) {
          if (release.signal.aborted) return;
          release.abort();
          active.current = undefined;
          setPending(undefined);
          if (ok) resolve();
          else reject(new AppError('review.cancelled'));
        }
        active.current = { request, finish };
        setPending(active.current);
        signal?.addEventListener('abort', () => finish(false), {
          once: true,
          signal: release.signal,
        });
      }),
    [],
  );
  return { pending, review };
}

export function WorkspaceReviewDialog({ request: r, finish }: Pending) {
  const { tr, message } = useI18n();
  const [phase, setPhase] = useState<'ready' | 'saving' | 'confirm'>('ready');
  const [error, setError] = useState('');
  const target = 'target' in r ? r.target : undefined;
  const visibility = 'visibility' in r ? r.visibility : undefined;
  const title =
    r.kind === 'upgrade'
      ? tr('转换远端仓库？')
      : r.kind === 'merge'
        ? tr('合并本机与这个仓库？')
        : r.kind === 'upload'
          ? tr('确认上传目标？')
          : r.kind === 'replace'
            ? tr('从仓库载入数据？')
            : r.kind === 'init-local'
              ? tr('初始化这个同步仓库？')
              : tr('批量修改记录？');
  const text =
    r.kind === 'upgrade'
      ? tr(
          '将仓库中的 {{count}} 条记录按 UTC 开始日整理为 {{days}} 个文件，提交一次并保留历史。旧版应用将无法继续同步。上传本机修改前会另行确认。',
          { count: r.count, days: r.days },
        )
      : r.kind === 'merge'
        ? tr(
            '将合并两边已有的数据，并使用这个仓库继续同步。冲突时保留两个版本供你选择。',
          )
        : r.kind === 'upload'
          ? tr('确认后将把本机记录上传到以下分支。')
          : r.kind === 'replace'
            ? tr('将用仓库内容替换本机数据。尚未上传的修改和冲突将被移除。')
            : r.kind === 'init-local'
              ? tr(
                  '该文件夹或分支尚无 LifeLog 数据。确认后会在这里建立同步仓库并写入首批提交（本机已有记录会一并写入）。',
                )
              : r.kind === 'organize'
                ? tr('将同时修改 {{count}} 条记录，建议先导出备份。', {
                    count: r.count,
                  })
                : '';
  async function protect() {
    if (!('original' in r)) return;
    setPhase('saving');
    setError('');
    try {
      if (r.original.workspace.entryWindow) {
        const { exportWorkspace } = await import('@/lib/bulk-restore');
        await exportWorkspace('lifelog-before-change.zip');
      } else await saveBackupArchive('lifelog-before-change.zip', r.original);
      if (getPlatform().kind === 'web') setPhase('confirm');
      else finish(true);
    } catch (e) {
      setError(message(e));
      setPhase('ready');
    }
  }
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && phase !== 'saving') finish(false);
      }}
    >
      <AlertDialogContent
        className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto [overflow-wrap:anywhere]"
        data-testid="workspace-review"
      >
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{text}</AlertDialogDescription>
        {target && (
          <p className="text-sm font-medium">
            {isHostedRemote(target)
              ? `${target.provider === 'github' ? 'GitHub' : 'Gitee'} · ${target.owner}/${target.repo} · ${target.branch}`
              : describeRemote(target)}
            {visibility && (
              <span>
                {' '}
                ·{' '}
                {visibility === 'local'
                  ? tr('本机/直连仓库')
                  : visibility === 'public'
                    ? tr('公开')
                    : visibility === 'private'
                      ? tr('私有')
                      : tr('可见性未确认')}
              </span>
            )}
          </p>
        )}
        {visibility === 'public' && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {tr('任何人都能读取上传到此公开仓库的记录和随记。')}
          </p>
        )}
        {visibility === 'unknown' && (
          <p className="text-sm">
            {tr('无法核实仓库是否公开，请检查仓库权限后再决定是否上传。')}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {phase === 'confirm' && (
          <p className="text-sm">
            {tr('浏览器无法确认下载是否完成。请检查备份已保存，再继续。')}
          </p>
        )}
        <AlertDialogFooter className="flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={phase === 'saving'}
            onClick={() => finish(false)}
          >
            {tr('取消')}
          </Button>
          {phase === 'confirm' ? (
            <Button onClick={() => finish(true)}>{tr('已保存，继续')}</Button>
          ) : r.kind === 'upgrade' ? (
            <Button onClick={() => finish(true)}>{tr('确认转换仓库')}</Button>
          ) : r.kind === 'init-local' ? (
            <Button onClick={() => finish(true)}>{tr('确认初始化')}</Button>
          ) : r.kind === 'upload' ? (
            <Button onClick={() => finish(true)}>{tr('确认上传')}</Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={phase === 'saving'}
                onClick={() => finish(true)}
              >
                {tr('直接继续')}
              </Button>
              <Button
                disabled={phase === 'saving' || !!r.original.historyRemaining}
                onClick={() => void protect()}
              >
                {phase === 'saving' ? tr('正在导出…') : tr('导出备份并继续')}
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
