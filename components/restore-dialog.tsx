'use client';

import { useMemo, useState, useEffect, useRef } from 'react';
import { ArrowLeft, FileCheck2, RefreshCw } from 'lucide-react';
import { useI18n } from './i18n-provider';
import { Button } from './ui/button';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from './ui/alert-dialog';
import { TemporaryTimer } from './temporary-timer';
import { ConflictList } from './conflict-list';
import { ConflictCandidate } from './conflict-review';
import { ConflictName } from './conflict-name';
import { restoreKind, type RestoreKind } from '@/lib/restore-review';
import type { RestorePreview } from '@/lib/restore-workspace';

export function RestoreDialog({
  preview,
  busy,
  zone,
  onClose,
  web,
  onApply,
  onRefresh,
}: {
  preview: RestorePreview;
  busy: boolean;
  zone: string;
  onClose: () => void;
  web: boolean;
  onApply: (protect: boolean, confirm: () => Promise<void>) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const { tr, number, message } = useI18n();
  const [selected, setSelected] = useState<string>();
  const [filter, setFilter] = useState<RestoreKind>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const { changes, counts, original, parsed } = preview;
  const [offset, setOffset] = useState(0);
  const [loaded, setLoaded] = useState<typeof changes>();
  const total = filter
    ? counts[filter]
    : counts.added + counts.changed + counts.removed;
  async function show(start: number, kind?: RestoreKind) {
    if (working || busy) return;
    setWorking(true);
    try {
      const page = await preview.paged?.page(start, kind);
      setOffset(start);
      setFilter(kind);
      setLoaded(page);
      setError('');
    } catch (reason) {
      setError(message(reason));
    } finally {
      setWorking(false);
    }
  }
  const visible = useMemo(
    () =>
      loaded ??
      (filter ? changes.filter((c) => restoreKind(c) === filter) : changes),
    [filter, changes, loaded],
  );
  const item = selected && visible.find((c) => c.id === selected);
  const [awaitingFile, setAwaitingFile] = useState(false);
  const pending = useRef<((ok: boolean) => void) | null>(null);
  useEffect(() => () => pending.current?.(false), []);
  function confirmSave() {
    if (!web) return Promise.resolve();
    setAwaitingFile(true);
    return new Promise<void>((resolve, reject) => {
      pending.current = (ok) => {
        pending.current = null;
        setAwaitingFile(false);
        if (ok) resolve();
        else reject(new Error(tr('已取消文件操作，本机记录没有变化')));
      };
    });
  }
  const locked = busy || working;
  const labels = {
    added: tr('将新增'),
    changed: tr('将更改'),
    removed: tr('将移出当前工作区'),
  };
  const categories: RestoreKind[] = ['added', 'changed', 'removed'];
  async function run(refresh = false, protect = false) {
    if (locked) return;
    setWorking(true);
    try {
      if (refresh) {
        await onRefresh();
        setSelected(undefined);
        setFilter(undefined);
        setOffset(0);
        setLoaded(undefined);
        setError('');
      } else await onApply(protect, confirmSave);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setWorking(false);
    }
  }
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
    >
      <AlertDialogContent className="restore-dialog conflict-review-dialog">
        <header>
          <AlertDialogTitle>
            {preview.fromFile ? tr('恢复这份备份？') : tr('恢复这个历史版本？')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {tr(
              '将恢复 {{count}} 条时间记录、{{notes}} 条随手记及其他数据。恢复会替换本机工作区，完成后保持离线。',
              {
                count: number(
                  preview.paged?.count ?? parsed.workspace.entries.length,
                ),
                notes: number(parsed.workspace.notes.length),
              },
            )}
          </AlertDialogDescription>
          {preview.otherWorkspace && (
            <p className="restore-warning">
              {tr('这份备份来自另一个工作区。')}
            </p>
          )}
          <TemporaryTimer />
        </header>
        <div
          className="restore-scroll"
          key={(selected || filter || 'all') + offset}
        >
          {item ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSelected(undefined)}
              >
                <ArrowLeft />
                {tr('返回差异列表')}
              </Button>
              <h3>
                <ConflictName conflict={item} />
              </h3>
              <div className="conflict-options">
                <div>
                  <h3>{tr('当前工作区')}</h3>
                  <ConflictCandidate
                    conflict={item}
                    value={item.local}
                    workspace={original.workspace}
                    zone={zone}
                  />
                </div>
                <div>
                  <h3>{tr('备份中的版本')}</h3>
                  <ConflictCandidate
                    conflict={item}
                    value={item.remote}
                    workspace={parsed.workspace}
                    zone={zone}
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="restore-counts">
                {categories.map((kind) => (
                  <button
                    type="button"
                    key={kind}
                    disabled={locked || !counts[kind]}
                    data-kind={kind}
                    aria-pressed={filter === kind}
                    onClick={() =>
                      void show(0, filter === kind ? undefined : kind)
                    }
                  >
                    <strong>{number(counts[kind])}</strong>
                    <span>
                      {kind === 'removed' ? tr('将移出') : labels[kind]}
                    </span>
                  </button>
                ))}
              </div>
              <ConflictList
                conflicts={visible}
                total={total}
                disabled={locked}
                onReview={setSelected}
                comparison={(c) => labels[restoreKind(c)]}
              />
              {preview.paged && total > 50 && (
                <div className="button-row">
                  <Button
                    variant="outline"
                    disabled={locked || offset === 0}
                    onClick={() => void show(offset - 50, filter)}
                  >
                    {tr('上一页')}
                  </Button>
                  <span>
                    {number(offset + 1)}–{number(offset + visible.length)} /{' '}
                    {number(total)}
                  </span>
                  <Button
                    variant="outline"
                    disabled={locked || offset + 50 >= total}
                    onClick={() => void show(offset + 50, filter)}
                  >
                    {tr('下一页')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
        <div>
          {error && (
            <p className="restore-warning" role="alert">
              {error}
            </p>
          )}
          {awaitingFile ? (
            <>
              <p>
                {tr('浏览器无法确认下载是否完成。请检查备份已保存，再继续。')}
              </p>
              <AlertDialogFooter>
                <Button
                  variant="outline"
                  onClick={() => pending.current?.(false)}
                >
                  {tr('取消')}
                </Button>
                <Button onClick={() => pending.current?.(true)}>
                  {tr('已保存，继续')}
                </Button>
              </AlertDialogFooter>
            </>
          ) : (
            <AlertDialogFooter>
              <Button variant="outline" disabled={locked} onClick={onClose}>
                {tr('取消')}
              </Button>
              {error ? (
                <Button disabled={locked} onClick={() => void run(true)}>
                  <RefreshCw />
                  {tr('重新比较')}
                </Button>
              ) : item ? (
                <Button
                  disabled={locked}
                  onClick={() => setSelected(undefined)}
                >
                  {tr('返回汇总')}
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline"
                    disabled={locked}
                    onClick={() => void run()}
                  >
                    {tr('直接恢复')}
                  </Button>
                  <Button
                    disabled={locked}
                    onClick={() => void run(false, true)}
                  >
                    <FileCheck2 />
                    {tr('导出备份并恢复')}
                  </Button>
                </>
              )}
            </AlertDialogFooter>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
