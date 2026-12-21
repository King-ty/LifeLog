'use client';
import { Component, useState, type ReactNode } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { backup, readState } from '@/lib/browser-store';
import { getPlatform } from '@/lib/platform';

function CrashFallback({ error }: { error: unknown }) {
  const { tr, message } = useI18n();
  const [status, setStatus] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const [exporting, setExporting] = useState(false);
  async function exportBackup() {
    setExporting(true);
    setStatus(null);
    try {
      const state = await readState();
      const day = new Date().toISOString().slice(0, 10);
      await getPlatform().exportFile(
        `lifelog-emergency-backup-${day}.json`,
        JSON.stringify(backup(state), null, 2),
        'application/json',
      );
      setStatus({ text: tr('已导出本机完整备份') });
    } catch (e) {
      setStatus({ text: message(e), error: true });
    } finally {
      setExporting(false);
    }
  }
  const detail =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : error
          ? JSON.stringify(error)
          : '';
  return (
    <main className="loading-workspace" role="alert">
      <h1>LifeLog</h1>
      <section className="panel" style={{ maxWidth: 480 }}>
        <h2>{tr('界面出现异常')}</h2>
        <p className="muted leading-7">
          {tr(
            '本机记录仍保存在此设备上，没有丢失。你可以重新加载应用，或先导出一份完整 JSON 备份。',
          )}
        </p>
        <div className="button-row">
          <Button className="primary" onClick={() => location.reload()}>
            {tr('重新加载')}
          </Button>
          <Button
            variant="outline"
            disabled={exporting}
            onClick={() => void exportBackup()}
          >
            {exporting ? tr('正在导出…') : tr('导出完整 JSON 备份')}
          </Button>
        </div>
        {status && (
          <p className={status.error ? 'form-error' : 'microcopy'}>
            {status.text}
          </p>
        )}
        {detail && (
          <details className="microcopy mt-3">
            <summary>{tr('错误详情')}</summary>
            <p className="break-all">{detail}</p>
          </details>
        )}
      </section>
    </main>
  );
}

/** Last-resort boundary around the whole app so a render crash never blocks
 * reloading or exporting the local backup. */
export class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: unknown; failed: boolean }
> {
  state = { error: null as unknown, failed: false };
  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error('LifeLog render error', error);
  }
  render() {
    return this.state.failed ? (
      <CrashFallback error={this.state.error} />
    ) : (
      this.props.children
    );
  }
}
