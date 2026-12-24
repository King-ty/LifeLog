'use client';
import { useI18n } from '@/components/i18n-provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, History, RotateCcw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { getPlatform } from '@/lib/platform';
import {
  listLocalBackups,
  readLocalBackup,
  createLocalBackup,
} from '@/lib/browser-store';

type BackupInfo = {
  id: string;
  createdAt: string;
  entries: number;
  bytes: number;
};

export function LocalBackups({
  disabled,
  demo,
  onRestore,
  onExport,
  onError,
}: {
  disabled: boolean;
  demo: boolean;
  onExport: (name: string, raw: string) => Promise<unknown>;
  onRestore: (raw: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const { tr, locale, message: localizeMessage } = useI18n();

  const isMobile = useIsMobile();
  const [items, setItems] = useState<BackupInfo[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const cancelRefresh = useCallback(() => {
    generation.current++;
  }, []);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    if (demo) {
      setItems([]);
      return;
    }
    try {
      const next = await listLocalBackups();
      if (request === generation.current) {
        setItems(next);
        setError('');
      }
    } catch (e) {
      if (request === generation.current) setError(String(e));
    }
  }, [demo]);
  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (alive) void refresh();
    });
    const changed = () => {
      void refresh();
    };
    window.addEventListener('timeflow-changed', changed);
    return () => {
      alive = false;
      cancelRefresh();
      window.removeEventListener('timeflow-changed', changed);
    };
  }, [refresh, cancelRefresh]);
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
      await refresh();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel" aria-label={tr('本机历史备份')}>
      <div className="panel-title">
        <h2>{tr('本机历史备份')}</h2>
        <History size={19} />
      </div>
      <p className="muted leading-7">
        {tr(
          '数据发生修改时，在写入前每 15 分钟最多自动保留一份快照：保留最近 30 份，并额外保留近 14 天每天最后 1 份、近 8 周每周最后 1 份。恢复前会再保存当前版本。备份不包含令牌，也不会同步进数据仓库。',
        )}
      </p>
      {demo ? (
        <p className="microcopy">
          {tr('示例模式不读取或修改你的备份。返回我的数据后可使用。')}
        </p>
      ) : (
        getPlatform().kind !== 'desktop' && (
          <p className="microcopy">
            {getPlatform().navigation
              ? tr(
                  '记录保存在此 App 的沙盒文件中。卸载应用会移除本机数据，请定期同步或导出完整备份。',
                )
              : tr(
                  '浏览器备份保存在当前网站的本地存储；清除网站数据会一起删除。重要版本请导出到文件。',
                )}
          </p>
        )
      )}
      <div className="button-row">
        <Button
          variant="outline"
          disabled={disabled || busy}
          onClick={() =>
            void action(async () => {
              await createLocalBackup();
            })
          }
        >
          <Save size={16} />
          {tr('立即创建备份')}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void refresh()}>
          {tr('刷新')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {localizeMessage(error)}
        </p>
      )}
      {!demo && !error && !items.length && (
        <p className="microcopy">
          {tr('还没有历史快照。继续记录时会自动创建，也可以立即备份。')}
        </p>
      )}
      <div className="mt-3 divide-y md:max-h-80 md:overflow-y-auto">
        {(isMobile && !expanded ? items.slice(0, 5) : items).map((item) => (
          <div key={item.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-40 flex-1">
              <div className="text-sm">
                {new Date(item.createdAt).toLocaleString(locale, {
                  hour12: false,
                })}
              </div>
              <div className="microcopy">
                {tr('记录数量', { count: item.entries })} ·{' '}
                {Math.max(1, Math.ceil(item.bytes / 1024))} KB
              </div>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={tr('导出 {{value0}} 的备份', {
                value0: item.createdAt,
              })}
              onClick={() =>
                void action(async () => {
                  const raw = await readLocalBackup(item.id);
                  await onExport('lifelog-' + item.id, raw);
                })
              }
            >
              <Download size={15} />
              {tr('导出')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || busy}
              aria-label={tr('恢复 {{value0}} 的备份', {
                value0: item.createdAt,
              })}
              onClick={() =>
                void action(async () => {
                  const raw = await readLocalBackup(item.id);
                  await onRestore(raw);
                })
              }
            >
              <RotateCcw size={15} />
              {tr('恢复')}
            </Button>
          </div>
        ))}
      </div>
      {isMobile && items.length > 5 && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-2"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? tr('收起')
            : tr('查看全部 {{count}} 份备份', { count: items.length })}
        </Button>
      )}
    </section>
  );
}
