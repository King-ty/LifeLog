import { useEffect, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { listLocalBackups } from '@/lib/browser-store';
import { CACHE_BYTES, releaseSnapshotBodies } from '@/lib/github-snapshot';
import { getPlatform } from '@/lib/platform';

export function StorageUsage({
  workspaceBytes,
  revision,
  disabled,
}: {
  workspaceBytes: number;
  revision: number;
  disabled: boolean;
}) {
  const { tr, number } = useI18n();
  const [usage, setUsage] = useState<{
    cache: number | null;
    backups: number | null;
  }>();
  const [message, setMessage] = useState('');
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () =>
      void Promise.all([
        getPlatform().syncCache.bodyBytes(),
        listLocalBackups()
          .then((rows) => rows.reduce((sum, b) => sum + b.bytes, 0))
          .catch(() => null),
      ]).then(([cache, backups]) => {
        if (active) setUsage({ cache, backups });
      });
    refresh();
    const off = getPlatform().observeWorkspace(refresh);
    return () => {
      active = false;
      off();
    };
  }, [revision, clearing]);
  function format(bytes?: number | null) {
    if (bytes === undefined) return '…';
    if (bytes === null) return tr('暂时无法读取');
    const power = bytes >= 1048576 ? 2 : bytes >= 1024 ? 1 : 0;
    return (
      number(bytes / 1024 ** power, { maximumFractionDigits: 1 }) +
      ' ' +
      ['B', 'KiB', 'MiB'][power]
    );
  }
  async function clear() {
    if (clearing || disabled) return;
    setClearing(true);
    try {
      const before = await getPlatform().syncCache.bodyBytes();
      await releaseSnapshotBodies();
      const after = await getPlatform().syncCache.bodyBytes();
      if (after !== 0 || before === null)
        setMessage(tr('缓存暂时无法清理，请稍后重试。'));
      else
        setMessage(
          before
            ? tr('已清理 {{size}}，离线记录和备份均已保留。', {
                size: format(before),
              })
            : tr('可清缓存为空。'),
        );
    } catch {
      setMessage(tr('缓存暂时无法清理，请稍后重试。'));
    } finally {
      setClearing(false);
    }
  }
  const rows = [
    { label: tr('业务数据'), bytes: workspaceBytes },
    { label: tr('可清缓存'), bytes: usage?.cache },
    { label: tr('本机备份'), bytes: usage?.backups },
  ];
  return (
    <section aria-label={tr('存储空间用量')} className="storage-usage">
      <dl>
        {rows.map((row) => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd>{format(row.bytes)}</dd>
          </div>
        ))}
      </dl>
      <p className="microcopy">
        {tr(
          '按文件内容估算。同步缓存上限为 {{size}}，清理会保留历年记录、待同步修改、合并依据和下载进度。',
          { size: format(CACHE_BYTES) },
        )}
      </p>
      {getPlatform().kind === 'desktop' && (
        <p className="microcopy">
          {tr(
            '命令行的 Git 缓存单独管理，可运行 timeflow cache status 查看或 timeflow cache clear 清理。',
          )}
        </p>
      )}
      <Button
        variant="outline"
        disabled={disabled || clearing || !usage || usage.cache === null}
        onClick={() => void clear()}
      >
        {clearing ? tr('正在清理…') : tr('清理缓存')}
      </Button>
      <output aria-live="polite">{message}</output>
    </section>
  );
}
