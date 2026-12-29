'use client';

import { useMemo, useState } from 'react';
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
  onApply,
  onRefresh,
}: {
  preview: RestorePreview;
  busy: boolean;
  zone: string;
  onClose: () => void;
  onApply: () => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const { tr, number, message } = useI18n();
  const [selected, setSelected] = useState<string>();
  const [filter, setFilter] = useState<RestoreKind>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const { changes, counts, original, parsed } = preview;
  const visible = useMemo(
    () => (filter ? changes.filter((c) => restoreKind(c) === filter) : changes),
    [filter, changes],
  );
  const item = selected && visible.find((c) => c.id === selected);
  const locked = busy || working;
  const labels = {
    added: tr('将新增'),
    changed: tr('将更改'),
    removed: tr('将移出当前工作区'),
  };
  const categories: RestoreKind[] = ['added', 'changed', 'removed'];
  async function run(refresh = false) {
    if (locked) return;
    setWorking(true);
    try {
      if (refresh) {
        await onRefresh();
        setSelected(undefined);
        setFilter(undefined);
        setError('');
      } else await onApply();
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
              '将恢复 {{count}} 条时间记录、{{notes}} 条随手记及其他数据。先保存当前工作区副本，恢复后保持离线。',
              {
                count: number(parsed.workspace.entries.length),
                notes: number(parsed.workspace.notes.length),
              },
            )}
          </AlertDialogDescription>
          {preview.otherWorkspace && (
            <p className="restore-warning">
              {tr('这份备份来自另一个工作区。')}
            </p>
          )}
        </header>
        <div className="restore-scroll" key={selected || filter || 'all'}>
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
                    disabled={!counts[kind]}
                    data-kind={kind}
                    aria-pressed={filter === kind}
                    onClick={() =>
                      setFilter(filter === kind ? undefined : kind)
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
                disabled={locked}
                onReview={setSelected}
                comparison={(c) => labels[restoreKind(c)]}
              />
            </>
          )}
        </div>
        <div>
          {error && (
            <p className="restore-warning" role="alert">
              {error}
            </p>
          )}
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
              <Button disabled={locked} onClick={() => setSelected(undefined)}>
                {tr('返回汇总')}
              </Button>
            ) : (
              <Button disabled={locked} onClick={() => void run()}>
                <FileCheck2 />
                {tr('备份并继续')}
              </Button>
            )}
          </AlertDialogFooter>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
