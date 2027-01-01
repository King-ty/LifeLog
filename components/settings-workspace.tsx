'use client';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  CircleCheck,
  Download,
  GitBranch,
  GitCompareArrows,
  Globe2,
  RefreshCw,
  Smartphone,
  Terminal,
  Upload,
} from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Field, Picker } from '@/components/timeflow-controls';
import { GitHubSetupGuide } from '@/components/github-setup-guide';
import { StorageUsage } from '@/components/storage-usage';
import { TemporaryTimer } from './temporary-timer';
import { RestoreDialog } from './restore-dialog';
import {
  previewRestore,
  applyRestore,
  type RestorePreview,
} from '@/lib/restore-workspace';
import AppearanceSettings from '@/components/appearance-settings';
import { getPlatform } from '@/lib/platform';
import {
  describeRemote,
  isGitRemote,
  isHostedRemote,
} from '@/lib/remote-target';
import {
  parseBackup,
  readState,
  transact,
  type LocalState,
} from '@/lib/browser-store';
import { csv, type Workspace } from '@/lib/core';
import { snapshotResult } from '@/lib/snapshot-result';
import { workspaceSize } from '@/lib/github-snapshot';
import { type ArchiveInput } from '@/lib/archive-backup';
import { previewArchive, exportWorkspace } from '@/lib/bulk-restore';
import { CliLinkSettings } from './cli-link-settings';
import { saveBackupArchive } from '@/lib/backup-import';
import { readDeviceName, saveDeviceName } from '@/lib/device-settings';
import type { useGithubSync } from '@/hooks/use-github-sync';
import type { SyncConnection } from '@/hooks/use-sync-connection';

const capacityOf = snapshotResult((workspace: Workspace) =>
  workspaceSize(workspace),
);

export function SettingsWorkspace({
  state,
  demo,
  busy,
  zone,
  today,
  conflictCount,
  desktopPath,
  githubSync,
  sync,
  change,
  action,
  notify,
  exportFile,
  openConflicts,
  beforeReplace,
  onRestoring,
  onReplaced,
}: {
  state: LocalState;
  demo: boolean;
  busy: boolean;
  zone: string;
  today: string;
  conflictCount: number;
  desktopPath: string;
  githubSync: ReturnType<typeof useGithubSync>;
  sync: SyncConnection;
  change: (
    fn: (workspace: Workspace, state: LocalState) => void,
    message?: string,
  ) => Promise<LocalState>;
  action: (fn: () => Promise<unknown>) => Promise<void>;
  notify: (text: string, error?: boolean) => void;
  exportFile: (
    name: string,
    contents: string,
    type?: string,
  ) => Promise<unknown>;
  openConflicts: () => void;
  beforeReplace: () => Promise<void>;
  onRestoring: (active: boolean) => void;
  onReplaced: (next: LocalState, options?: { exitDemo?: boolean }) => void;
}) {
  const { tr, number, message: localizeMessage } = useI18n();
  const w = state.workspace;
  const [checked, setChecked] =
    useState<Awaited<ReturnType<typeof githubSync.fullCheck>>>();
  const capacity = !w.entryWindow
    ? capacityOf(w)
    : checked?.revision === state.revision &&
        checked.workspaceId === w.manifest.workspaceId
      ? checked
      : undefined;
  const {
    token,
    setToken,
    rememberToken,
    setRememberToken,
    remoteForm,
    setRemoteForm,
    mode,
    setMode,
    gitForm,
    setGitForm,
    gitTargets,
    pickGitFolder,
    suggestedRemote,
    reconnecting,
    savedFormCredential,
    syncing,
    doSync,
    saveConnectionForm,
  } = sync;
  const hostedMode = mode === 'hosted';
  const supportsGitMode = !!(
    (mode === 'path' && gitTargets?.pickFolder) ||
    (mode === 'url' && gitTargets?.customUrl)
  );
  const workspaceZone = w.preferences.fixedTimeZone;
  const [fixedZone, setFixedZone] = useState(workspaceZone);
  const [previousWorkspaceZone, setPreviousWorkspaceZone] =
    useState(workspaceZone);
  if (workspaceZone !== previousWorkspaceZone) {
    setPreviousWorkspaceZone(workspaceZone);
    setFixedZone(workspaceZone);
  }
  const [deviceName, setDeviceName] = useState('');
  useEffect(() => {
    let disposed = false;
    queueMicrotask(() => {
      if (!disposed) setDeviceName(readDeviceName());
    });
    return () => {
      disposed = true;
    };
  }, []);
  const importInput = useRef<HTMLInputElement>(null);

  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<RestorePreview>();
  const activeImport = useRef<AbortController | null>(null);
  const openPreview = useRef<RestorePreview | undefined>(undefined);
  useEffect(() => {
    openPreview.current = preview;
  }, [preview]);
  useEffect(
    () => () => {
      activeImport.current?.abort();
      void openPreview.current?.paged?.dispose().catch(() => {});
    },
    [],
  );
  const restoring = reading || !!preview;
  useEffect(() => {
    if (!restoring) return;
    onRestoring(true);
    return () => onRestoring(false);
  }, [restoring, onRestoring]);
  async function compare(
    parsed: ReturnType<typeof parseBackup>,
    fromFile: boolean,
  ) {
    if (demo)
      throw new Error(tr('示例模式不能替换真实工作区，请先返回我的数据'));
    await beforeReplace();
    setPreview(await previewRestore(parsed, fromFile));
  }
  async function importFile(file: ArchiveInput) {
    setReading(true);
    const controller = new AbortController();
    activeImport.current?.abort();
    activeImport.current = controller;
    try {
      if (demo)
        throw new Error(tr('示例模式不能替换真实工作区，请先返回我的数据'));
      await beforeReplace();
      const comparison = await previewArchive(file, controller.signal);
      if (controller.signal.aborted) await comparison.paged?.dispose();
      else {
        openPreview.current = comparison;
        setPreview(comparison);
      }
    } catch (e) {
      if (!controller.signal.aborted) notify(localizeMessage(e), true);
    } finally {
      if (activeImport.current === controller) {
        activeImport.current = null;
        setReading(false);
      }
    }
  }
  return (
    <div className="settings-grid">
      {preview && (
        <RestoreDialog
          preview={preview}
          zone={zone}
          busy={busy}
          onClose={() => {
            void preview.paged?.dispose().catch(() => {});
            setPreview(undefined);
          }}
          onRefresh={async () => {
            if (!preview.paged)
              return compare(preview.parsed, preview.fromFile);
            await beforeReplace();
            setPreview(await preview.paged.refresh());
          }}
          web={getPlatform().kind === 'web'}
          onApply={async (protect, confirm) => {
            if (demo) throw new Error(tr('请先返回我的数据'));
            await beforeReplace();
            const next = await applyRestore(
              preview,
              protect
                ? async (original, streams) => {
                    await saveBackupArchive(
                      'lifelog-before-import.zip',
                      original,
                      streams,
                    );
                    await confirm();
                  }
                : undefined,
            );
            setPreview(undefined);
            onReplaced(next, { exitDemo: true });
            notify(tr('已恢复备份，当前处于离线状态。'));
          }}
        />
      )}
      <div className="analysis-stack">
        <section className="panel">
          <div className="panel-title">
            <h2 className="flex gap-2 items-center">
              <GitBranch size={19} />
              {tr('Git 仓库同步')}
            </h2>
            <span className="pill">
              {state.nativeRemoteUrl
                ? tr('标准 Git 已配置')
                : state.remote
                  ? tr('已配置')
                  : tr('未连接')}
            </span>
          </div>
          <p className="muted leading-7">
            {tr(
              '连接已有分支的仓库，记录以独立 JSON 文件保存。首次上传前会核对目标。建议使用私有仓库。',
            )}
          </p>
          {state.nativeRemoteUrl && (
            <output className="microcopy">
              {tr(
                '此工作区使用 CLI 配置的 Git 仓库。可运行 lifelog sync；在这里保存连接会更换同步仓库。',
              )}
            </output>
          )}
          {isHostedRemote(suggestedRemote) && (
            <div
              className="microcopy mt-4"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- This status contains block paragraphs; output only permits phrasing content.
              role="status"
            >
              <strong>{tr('可重新连接之前的仓库')}</strong>
              <p>
                {tr(
                  '已填入 {{repository}}（{{branch}}）。确认连接前只保存到本机，不会自动同步。',
                  {
                    repository: `${suggestedRemote.owner}/${suggestedRemote.repo}`,
                    branch: suggestedRemote.branch,
                  },
                )}
              </p>
            </div>
          )}
          {gitTargets && (
            <Field label={tr('连接方式')}>
              <select
                value={mode}
                disabled={demo || syncing}
                onChange={(e) => {
                  setMode(e.target.value as typeof mode);
                  setToken('');
                }}
              >
                <option value="hosted">
                  {tr('托管仓库（GitHub / Gitee）')}
                </option>
                {gitTargets.pickFolder && (
                  <option value="path">{tr('本机 Git 仓库文件夹')}</option>
                )}
                {gitTargets.customUrl && (
                  <option value="url">
                    {tr('直连 Git 地址（SSH / HTTPS）')}
                  </option>
                )}
              </select>
            </Field>
          )}
          {!gitTargets &&
            (getPlatform().navigation || getPlatform().kind === 'web') && (
              <p className="microcopy mt-2">
                {getPlatform().kind === 'web'
                  ? tr(
                      '网页版仅支持 GitHub / Gitee 托管仓库；本机文件夹与直连 Git 请使用桌面端或 CLI。',
                    )
                  : tr(
                      '移动端与鸿蒙暂不支持本机文件夹或 SSH 直连仓库，请使用 GitHub / Gitee 托管仓库。',
                    )}
              </p>
            )}
          {isGitRemote(state.remote) && (
            <p className="microcopy mt-2" data-testid="active-git-target">
              {tr('当前同步目标')}:{' '}
              <strong>{describeRemote(state.remote)}</strong> ·{' '}
              {tr('本机/直连仓库')}
            </p>
          )}
          {!hostedMode && !supportsGitMode && (
            <p role="alert" className="microcopy mt-2 text-destructive">
              {tr('当前设备不支持此连接方式。')}
            </p>
          )}
          {!hostedMode && supportsGitMode && (
            <div className="form-grid mt-4">
              {mode === 'path' ? (
                <Field label={tr('仓库文件夹')}>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      placeholder={tr('点击选择或输入本机仓库文件夹路径')}
                      value={gitForm.path}
                      onChange={(e) =>
                        setGitForm({ ...gitForm, path: e.target.value })
                      }
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={demo || syncing}
                      onClick={() => void action(pickGitFolder)}
                    >
                      {tr('选择文件夹…')}
                    </Button>
                  </div>
                </Field>
              ) : (
                <Field label={tr('Git 地址')}>
                  <Input
                    placeholder="ssh://git@example.com/team/lifelog-data.git"
                    autoComplete="off"
                    value={gitForm.url}
                    onChange={(e) =>
                      setGitForm({ ...gitForm, url: e.target.value.trim() })
                    }
                  />
                </Field>
              )}
              <Field label={tr('分支')}>
                <Input
                  value={gitForm.branch}
                  onChange={(e) =>
                    setGitForm({ ...gitForm, branch: e.target.value.trim() })
                  }
                />
              </Field>
            </div>
          )}
          {!hostedMode && supportsGitMode && (
            <p className="microcopy mt-2">
              {mode === 'path'
                ? tr(
                    '仅读写 LifeLog 数据文件，不会改动仓库里的其他文件，也不会执行仓库钩子。空文件夹需确认后才会初始化；非空且非 LifeLog 仓库的文件夹会被拒绝。',
                  )
                : tr(
                    '使用本机 SSH 代理或 Git 凭据助手鉴权，无需令牌。公开托管域名请改用托管仓库方式。',
                  )}
            </p>
          )}
          {hostedMode && (
            <>
              <Field label={tr('仓库服务')}>
                <select
                  value={remoteForm.provider}
                  onChange={(e) => {
                    setRemoteForm({
                      ...remoteForm,
                      provider: e.target.value as 'github' | 'gitee',
                    });
                    setToken('');
                  }}
                >
                  <option value="github">GitHub</option>
                  <option value="gitee">Gitee</option>
                </select>
              </Field>
              <GitHubSetupGuide
                key={remoteForm.provider}
                provider={remoteForm.provider}
              />
              <div className="form-grid mt-5">
                <Field label={tr('仓库所有者')}>
                  <Input
                    placeholder={tr('仓库所有者或组织地址')}
                    value={remoteForm.owner}
                    onChange={(e) =>
                      setRemoteForm({
                        ...remoteForm,
                        owner: e.target.value.trim(),
                      })
                    }
                  />
                </Field>
                <Field label={tr('仓库名称')}>
                  <Input
                    placeholder="my-time-data"
                    value={remoteForm.repo}
                    onChange={(e) =>
                      setRemoteForm({
                        ...remoteForm,
                        repo: e.target.value.trim(),
                      })
                    }
                  />
                </Field>
                <Field label={tr('分支')}>
                  <Input
                    value={remoteForm.branch}
                    onChange={(e) =>
                      setRemoteForm({
                        ...remoteForm,
                        branch: e.target.value.trim(),
                      })
                    }
                  />
                </Field>
                <Field
                  label={
                    remoteForm.provider === 'gitee'
                      ? tr('访问令牌（projects 权限）')
                      : tr('访问令牌（Contents 读写权限）')
                  }
                >
                  <Input
                    type="password"
                    autoComplete="off"
                    placeholder={
                      savedFormCredential
                        ? tr('已保存令牌，留空即可复用')
                        : tr('粘贴令牌后保存连接')
                    }
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                </Field>
              </div>
              <output className="microcopy mt-3">
                {savedFormCredential
                  ? tr(
                      '此仓库已有可用的本机令牌。留空会复用，填写新令牌会替换；清除请使用下方按钮。',
                    )
                  : tr(
                      '未找到此仓库的本机令牌，请填写后保存连接。其他仓库的令牌不会自动套用。',
                    )}
              </output>
            </>
          )}
          <div className="auto-sync-settings">
            <div className="auto-sync-switch-row">
              <div>
                <strong id="auto-sync-label">{tr('自动同步')}</strong>
                <p className="microcopy">
                  {tr(
                    '打开应用、回到前台、开始或结束计时及保存修改后自动同步。离线先存本机，恢复联网后重试。',
                  )}
                </p>
              </div>
              <Switch
                aria-labelledby="auto-sync-label"
                checked={state.autoSync !== false}
                disabled={demo}
                onCheckedChange={(enabled) =>
                  void action(async () => {
                    onReplaced(
                      await transact((s) => {
                        s.autoSync = enabled;
                      }),
                    );
                  })
                }
              />
            </div>
            {hostedMode && (
              <>
                <label className="remember-token-label">
                  <input
                    type="checkbox"
                    checked={rememberToken}
                    disabled={demo}
                    onChange={(e) => setRememberToken(e.target.checked)}
                  />
                  <span>{tr('记住此设备的令牌，重新打开后也能自动同步')}</span>
                </label>
                <p className="microcopy">
                  {getPlatform().navigation
                    ? tr(
                        '令牌保存在设备安全存储中；取消勾选后仅本次运行有效。令牌不会进入记录、数据仓库或备份。',
                      )
                    : getPlatform().kind === 'desktop'
                      ? tr(
                          '点击“保存连接”应用此选项。勾选后令牌保存在系统钥匙串；不勾选仅在本次运行中使用。可随时清除，不会进入记录文件、数据仓库或备份。',
                        )
                      : tr(
                          '点击“保存连接”应用此选项。令牌保存在当前浏览器，可随时清除；不会进入数据仓库或备份。共享设备建议不勾选。',
                        )}
                </p>
                {getPlatform().kind === 'web' &&
                  location.hostname.endsWith('.github.io') && (
                    <p className="microcopy text-amber-700">
                      {tr(
                        '当前网页位于共享的 github.io 域名下，同域名下其他页面也能读取浏览器存储，建议不要勾选记住令牌，或为网页绑定独立域名。',
                      )}
                    </p>
                  )}
              </>
            )}
            {getPlatform().kind === 'desktop' && (
              <p className="microcopy">
                {tr(
                  '关闭窗口后应用留在菜单栏或系统托盘，计时和自动同步继续；选择“退出 LifeLog”可完全退出。',
                )}
              </p>
            )}
            {hostedMode &&
              (githubSync.credential.token || savedFormCredential) && (
                <Button
                  variant="link"
                  onClick={() =>
                    void action(async () => {
                      await githubSync.clearCredential();
                      setToken('');
                      setRememberToken(false);
                      notify(tr('已清除本机令牌，记录仍保留'));
                    })
                  }
                >
                  {tr('清除已保存的令牌')}
                </Button>
              )}
            <output className="auto-sync-status">
              {localizeMessage(githubSync.status)}
            </output>
          </div>
          <div className="button-row">
            <Button
              variant="outline"
              disabled={demo || syncing || (!hostedMode && !supportsGitMode)}
              onClick={() => void action(saveConnectionForm)}
            >
              {hostedMode && reconnecting
                ? tr('重新连接并同步')
                : tr('保存连接')}
            </Button>
            <Button
              className="primary"
              disabled={demo || syncing || !state.remote}
              onClick={() => void doSync()}
            >
              <RefreshCw size={16} className={syncing ? 'spin' : ''} />
              {syncing ? tr('同步中…') : tr('立即同步')}
            </Button>
          </div>
          <div className="sync-details">
            <span className="status-dot" />
            {tr('本机已保存 ·')}{' '}
            {state.lastSyncedAt
              ? tr('上次同步 ') + new Date(state.lastSyncedAt).toLocaleString()
              : tr('尚未备份到远端')}
            {state.flight && (
              <p className="text-amber-700">
                {state.flight.upload && !state.flight.upload.commit
                  ? tr(
                      '已准备 {{done}} / {{total}} 项修改，中断后可继续；完成后统一发布。',
                      {
                        done: state.flight.upload.next,
                        total: state.flight.upload.total,
                      },
                    )
                  : tr('上次提交结果待确认，下次同步会先核查。')}
              </p>
            )}
          </div>
          {capacity && (
            <p className="microcopy">
              {tr('同步数据约 {{files}} 个文件、{{size}} MiB，按批处理。', {
                files: number(capacity.files),
                size: number(capacity.bytes / 1048576, {
                  maximumFractionDigits: 1,
                }),
              })}
            </p>
          )}
          {state.autoBlocked &&
            /工作区|更换数据仓库/.test(state.autoBlocked) && (
              <Button
                variant="outline"
                disabled={demo || syncing}
                onClick={() =>
                  void action(async () => {
                    await beforeReplace();
                    await githubSync.syncNow(token, rememberToken, true);
                    onReplaced(await readState());
                    notify(tr('已合并并同步到仓库'));
                  })
                }
              >
                {tr('合并本机与仓库')}
              </Button>
            )}
          <Button
            variant="link"
            className="h-auto min-h-8 max-w-full whitespace-normal"
            disabled={demo || !state.remote || syncing}
            onClick={() =>
              void action(async () => {
                await beforeReplace();
                onReplaced(await githubSync.loadRemote(token, rememberToken));
                notify(tr('已载入远端工作区'));
              })
            }
          >
            {tr('从仓库载入已有工作区 ')}
            <ArrowRight size={14} />
          </Button>
        </section>
        <section className="panel">
          <button className="more-row" onClick={() => openConflicts()}>
            <GitCompareArrows size={21} />
            <span>
              <strong>{tr('冲突列表')}</strong>
              <small>
                {tr('待处理 {{count}} 项', { count: conflictCount })}
              </small>
            </span>
            <ChevronRight size={18} />
          </button>
        </section>
        <section className="panel">
          <div className="panel-title">
            <h2>{tr('数据出口')}</h2>
            <Download size={19} />
          </div>
          <p className="muted">
            {tr(
              '完整备份包含活动模板、日程、随手记、任务、记录、长期任务、习惯与打卡、分类外观、标签、删除标记与冲突信息。CSV 用于表格分析。',
            )}
          </p>
          <div className="button-row">
            <Button
              variant="outline"
              disabled={busy || !!state.historyRemaining}
              onClick={() =>
                void action(async () => {
                  if (!demo) await beforeReplace();
                  const name = 'lifelog-backup-' + today + '.zip';
                  if (demo) await saveBackupArchive(name, state);
                  else await exportWorkspace(name);
                  notify(tr('备份已导出，可在本机离线恢复。'));
                })
              }
            >
              <Download size={16} />
              {tr('导出备份')}
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!state.historyRemaining}
              onClick={() =>
                void action(async () => {
                  const all = w.entryWindow ? (await readState()).workspace : w;
                  await exportFile(
                    'lifelog-records.csv',
                    csv(all, undefined, zone),
                    'text/csv;charset=utf-8',
                  );
                })
              }
            >
              <Download size={16} />
              {tr('导出 CSV')}
            </Button>
            <Button
              variant="outline"
              disabled={demo}
              onClick={() => {
                const pick = getPlatform().archives.choose;
                if (!pick) {
                  importInput.current?.click();
                  return;
                }
                void action(async () => {
                  const selected = await pick();
                  if (!selected) return;
                  try {
                    await importFile(selected.input);
                  } finally {
                    await selected.dispose();
                  }
                });
              }}
            >
              <Upload size={16} />
              {tr('恢复备份')}
            </Button>
            <input
              ref={importInput}
              className="hidden"
              type="file"
              accept=".zip,application/zip"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void action(() => importFile(file));
                e.target.value = '';
              }}
            />
          </div>
          {reading && !preview && <TemporaryTimer />}
        </section>
      </div>
      <aside className="analysis-stack">
        <AppearanceSettings />
        <CliLinkSettings />
        <section className="panel">
          <div className="panel-title">
            <h2>{tr('时区与旅行')}</h2>
            <Globe2 size={19} />
          </div>
          <Field label={tr('显示和报表时区')}>
            <Picker
              label={tr('时区模式')}
              icon={<Globe2 size={16} />}
              value={w.preferences.timezoneMode}
              onChange={(v) =>
                void action(() =>
                  change((ws) => {
                    ws.preferences.timezoneMode = v as 'auto' | 'fixed';
                  }),
                )
              }
              options={[
                { value: 'auto', label: tr('自动跟随当前设备') },
                { value: 'fixed', label: tr('固定时区') },
              ]}
            />
          </Field>
          {w.preferences.timezoneMode === 'fixed' && (
            <form
              className="mt-4"
              onSubmit={(e) => {
                e.preventDefault();
                void action(() =>
                  change((ws) => {
                    ws.preferences.fixedTimeZone = fixedZone;
                  }, tr('固定时区已更新')),
                );
              }}
            >
              <Field label={tr('IANA 时区名称')}>
                <Input
                  value={fixedZone}
                  onChange={(e) => setFixedZone(e.target.value)}
                  placeholder="Asia/Shanghai"
                />
              </Field>
              <Button type="submit" variant="outline" className="mt-3">
                {tr('保存时区')}
              </Button>
            </form>
          )}
          <div className="timezone-value">{zone}</div>
          <p className="microcopy">
            {tr(
              '返回应用时重新检测系统时区。显示时间自动换算，原始时间点和实际时长不变。',
            )}
          </p>
        </section>
        <section className="panel">
          <div className="panel-title">
            <h2>{tr('本机设备')}</h2>
            <Smartphone size={19} />
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                setDeviceName(saveDeviceName(deviceName));
                notify(tr('设备名称已保存'));
              } catch (error) {
                notify(localizeMessage(error), true);
              }
            }}
          >
            <Field label={tr('设备名称（可选）')}>
              <Input
                value={deviceName}
                maxLength={40}
                placeholder={tr('例如：iPhone、公司电脑')}
                onChange={(e) => setDeviceName(e.target.value)}
              />
            </Field>
            <Button type="submit" variant="outline" className="mt-3">
              {tr('保存设备名称')}
            </Button>
          </form>
          <p className="microcopy">
            {tr(
              '名称只保存在这台设备上；开始计时时会写入该条记录，方便其他设备认出是哪台设备在计时。留空则显示“另一台设备”。',
            )}
          </p>
        </section>
        <section className="panel">
          <div className="panel-title">
            <h2>{tr('本地存储')}</h2>
            <CircleCheck size={19} />
          </div>
          {!demo && (
            <>
              <div className="button-row">
                <Button
                  variant="outline"
                  disabled={busy || syncing || !!state.historyRemaining}
                  onClick={() =>
                    void action(async () => {
                      const result = await githubSync.fullCheck();
                      setChecked(result);
                      notify(
                        tr('已检查 {{count}} 条记录。', {
                          count: result.entries,
                        }),
                      );
                    })
                  }
                >
                  {tr('完整检查')}
                </Button>
              </div>
              <p className="microcopy">
                {getPlatform().workspace.checkFiles
                  ? tr(
                      '检查全部记录并重建索引。若文件在应用外被修改，可能需要读取仓库中的共同版本。检查本身不会上传。',
                    )
                  : tr('检查全部本机记录并计算数据大小。检查本身不会上传。')}
              </p>
            </>
          )}
          {!demo && (
            <StorageUsage
              workspaceBytes={capacity?.bytes}
              revision={state.revision}
              disabled={syncing || busy}
            />
          )}
          <p className="muted leading-7">
            {getPlatform().navigation
              ? tr(
                  '记录保存在此 App 的沙盒文件中。卸载应用会移除本机数据，请定期同步或导出完整备份。',
                )
              : getPlatform().kind === 'desktop'
                ? tr(
                    '记录保存在本机 JSON 文件中，桌面 App 与 CLI 共用同一份记录。CLI 的修改会自动出现在应用中，请定期同步或导出备份。',
                  )
                : tr(
                    '记录先保存在当前浏览器。清除站点数据会移除尚未备份的内容，请定期同步或导出。',
                  )}
          </p>
          {getPlatform().kind === 'desktop' && (
            <p className="microcopy">
              {tr(
                '从 Web 迁移：先在原页面同步，再连接同一个数据仓库；也可导入完整 ZIP 备份。',
              )}
            </p>
          )}
          {getPlatform().navigation ? null : getPlatform().kind ===
            'desktop' ? (
            <p className="microcopy break-all" data-desktop-path>
              {tr('数据目录：')}
              {desktopPath || tr('正在读取…')}
            </p>
          ) : (
            <Button
              variant="outline"
              className="mt-4"
              onClick={() =>
                void action(async () => {
                  const ok = await navigator.storage?.persist?.();
                  notify(
                    ok
                      ? tr('已获得浏览器持久化存储许可')
                      : tr('浏览器未授予持久化许可，数据仍可使用，请保持备份'),
                  );
                })
              }
            >
              {tr('申请持久化存储')}
            </Button>
          )}
        </section>
        <section className="panel">
          <div className="panel-title">
            <h2>{tr('命令行也能分析')}</h2>
            <Terminal size={19} />
          </div>
          <pre className="cli-preview">
            {tr('lifelog start --text "阅读"')}
            <br />
            lifelog stop --keep
            <br />
            lifelog report --week
            <br />
            lifelog sync
          </pre>
          <p className="microcopy">
            {getPlatform().navigation
              ? tr(
                  '手机与电脑 CLI 通过同一数据仓库同步，支持查询、导出和分析。',
                )
              : getPlatform().kind === 'desktop'
                ? tr(
                    '桌面 App 与 CLI 默认共用本机工作区，既能在窗口中操作，也能在终端中记录、查询、导出、分析和同步。',
                  )
                : tr(
                    'Web 与 CLI 共享数据和统计核心，通过数据仓库同步记录。桌面 App 还可以与 CLI 共用本机文件。',
                  )}
          </p>
        </section>
      </aside>
    </div>
  );
}
