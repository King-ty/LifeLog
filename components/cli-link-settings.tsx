'use client';
import { useEffect, useState } from 'react';
import { TerminalSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getPlatform } from '@/lib/platform';
import type { CliLinkReport } from '@/lib/platform/cli-link';
import { useI18n } from './i18n-provider';

import type { CliLinkState } from '@/lib/platform/cli-link';

function stateLabel(
  tr: (key: Parameters<ReturnType<typeof useI18n>['tr']>[0]) => string,
  state: CliLinkState,
) {
  switch (state) {
    case 'linked':
      return tr('已在终端就绪（lifelog 命令可直接使用）');
    case 'blocked':
      return tr('终端入口未启用：~/.local/bin/lifelog 已被其他程序占用');
    case 'unlinked':
      return tr('终端入口尚未建立');
    case 'transient':
      return tr('请先把应用拖入“应用程序”文件夹并重新打开，再建立终端入口');
    case 'unavailable':
      return tr('当前安装包未附带命令行工具');
    case 'unsupported':
      return tr('当前设备由系统安装器管理或不支持此功能');
  }
}

export function CliLinkSettings() {
  const port = getPlatform().cliLink;
  const { tr } = useI18n();
  const [report, setReport] = useState<CliLinkReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!port) return;
    let alive = true;
    port
      .status()
      .then((r) => {
        if (alive) setReport(r);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [port]);
  if (!port || (!report && !failed)) return null;
  if (report && report.managedBy === 'none') return null;
  const run = async (action: 'ensure' | 'remove') => {
    setBusy(true);
    setFailed(false);
    try {
      setReport(await port[action]());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel" data-cli-link-settings>
      <div className="panel-title">
        <h2>{tr('终端命令行（CLI）')}</h2>
        <TerminalSquare size={19} />
      </div>
      {report?.managedBy === 'installer' ? (
        <p className="microcopy">
          {tr(
            'Windows 安装器会自带 lifelog 命令并加入当前用户的 PATH（新开的终端窗口生效），卸载应用时自动移除。',
          )}
        </p>
      ) : (
        <>
          <p className="microcopy">
            {tr(
              '应用已自带 lifelog 命令，默认与本应用共用工作区和系统钥匙串。打开应用后会在 ~/.local/bin 建立受管链接（不覆盖其他程序），并按需在 zsh 配置中追加受管 PATH 块。',
            )}
          </p>
          {report && (
            <p className="microcopy">{stateLabel(tr, report.state)}</p>
          )}
          {report && report.managedProfiles.length > 0 && (
            <p className="microcopy">
              {tr('已写入受管 PATH 块：')} {report.managedProfiles.join('、')}
            </p>
          )}
          <div className="button-row">
            <Button
              variant="outline"
              disabled={busy || !report || !report.bundleAvailable}
              onClick={() => void run('ensure')}
            >
              {tr('建立/修复终端入口')}
            </Button>
            <Button
              variant="outline"
              disabled={busy || !report}
              onClick={() => void run('remove')}
            >
              {tr('移除终端入口（卸载应用前可点此清理）')}
            </Button>
          </div>
          <p className="microcopy">
            {tr('移除只会清理我们建立的链接与标记配置块，不会删除工作区数据。')}
          </p>
        </>
      )}
      {failed && (
        <output className="microcopy block">{tr('命令行入口操作失败')}</output>
      )}
    </section>
  );
}
