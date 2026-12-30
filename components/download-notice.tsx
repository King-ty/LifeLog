import type { DownloadProgress } from '@/lib/local-state';
import { useI18n } from '@/components/i18n-provider';

export function PendingMonths({ progress }: { progress: DownloadProgress }) {
  const { tr } = useI18n();
  const { oldest, newest } = progress;
  if (!oldest) return null;
  return !newest || oldest === newest
    ? tr('尚待下载的记录月份：{{month}}。', { month: oldest })
    : tr('尚待下载的记录月份：{{from}} 至 {{to}}。', {
        from: oldest,
        to: newest,
      });
}
export function DownloadNotice({
  progress,
  running,
  ready,
}: {
  progress: DownloadProgress;
  running: boolean;
  ready: boolean;
}) {
  const { tr } = useI18n();
  const { total, downloaded } = progress;
  return (
    <section className="download-notice" aria-live="polite">
      <div>
        <strong>
          {running ? tr('正在下载历史数据') : tr('历史数据尚未下载完')}
        </strong>
        <span>
          {tr('已校验 {{count}} / {{total}} 个文件', {
            count: downloaded,
            total,
          })}
        </span>
      </div>
      <progress
        value={downloaded}
        max={total}
        aria-label={tr('历史数据下载进度')}
      />
      <p>
        {ready
          ? tr('近期数据已就绪，可以继续记录。')
          : tr('本机新增记录会保留，下载完成后再合并。')}
        <PendingMonths progress={progress} />
        {tr('统计和搜索仅含本机数据，补齐后可导出完整备份。')}
      </p>
    </section>
  );
}
