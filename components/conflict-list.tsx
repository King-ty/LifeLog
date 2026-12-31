'use client';
import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Folder,
  GitCompareArrows,
  NotebookPen,
  Settings2,
  Shapes,
  Tag,
  Target,
} from 'lucide-react';
import { useI18n } from './i18n-provider';
import { Button } from './ui/button';
import { ConflictName } from './conflict-name';
import { conflictListItems, conflictDifferences } from '@/lib/conflict-list';
import { conflictFieldLabels } from '@/lib/conflict-labels';
import type { Conflict } from '@/lib/core';

const icons = {
  entries: Clock3,
  notes: NotebookPen,
  categories: Shapes,
  tags: Tag,
  tasks: Check,
  plans: CalendarDays,
  planSeries: CalendarDays,
  projects: Folder,
  projectBudgets: Target,
  preferences: Settings2,
  habits: Target,
  habitLogs: Check,
  templates: Shapes,
};

export function ConflictList({
  conflicts,
  focusedEntity,
  disabled,
  onReview,
  comparison,
  total,
}: {
  total?: number;
  conflicts: Conflict[];
  comparison?: (item: Conflict) => string;
  focusedEntity?: string;
  disabled: boolean;
  onReview: (id: string) => void;
}) {
  const { tr } = useI18n();
  const [limit, setLimit] = useState(50);
  const preview = !!comparison;
  const items = useMemo(
    () =>
      conflictListItems(
        preview ? conflicts.slice(0, limit) : conflicts,
        focusedEntity,
      ),
    [conflicts, focusedEntity, preview, limit],
  );
  const count = preview ? conflicts.length : items.length;
  const labels = conflictFieldLabels(tr);
  return (
    <section
      className="panel conflict-list"
      aria-label={comparison ? tr('恢复差异') : tr('冲突列表')}
    >
      <div className="panel-title">
        <h2>{comparison ? tr('恢复差异') : tr('待处理')}</h2>
        <span className="conflict-count">{total ?? count}</span>
      </div>
      {items.length ? (
        <>
          {!comparison && (
            <p className="muted conflict-list-help">
              {tr(
                '双方内容已保存在本机，可以稍后处理。全部解决后才能继续同步。',
              )}
            </p>
          )}
          <ul className="conflict-list-items">
            {items.slice(0, limit).map(({ conflict, members }) => {
              const Icon = icons[conflict.collection] || AlertCircle;
              const fields = conflictDifferences(conflict);
              const focused = members.some((c) => c.entityId === focusedEntity);
              return (
                <li key={conflict.id}>
                  <button
                    className={
                      'conflict-list-row' + (focused ? ' is-highlighted' : '')
                    }
                    disabled={disabled}
                    onClick={() => onReview(conflict.id)}
                  >
                    <span className="conflict-list-icon">
                      <Icon size={21} />
                    </span>
                    <span className="conflict-list-copy">
                      <strong>
                        <ConflictName conflict={conflict} />
                      </strong>
                      <small>
                        {comparison
                          ? comparison(conflict)
                          : conflict.groupId
                            ? tr('关联的拆分或合并记录，需一起处理')
                            : !conflict.local || !conflict.remote
                              ? tr('一方已移除，另一方仍有内容')
                              : fields.length
                                ? tr('差异：{{fields}}', {
                                    fields:
                                      fields
                                        .slice(0, 4)
                                        .map((field) => labels[field] || field)
                                        .join(' · ') +
                                      (fields.length > 4 ? ' …' : ''),
                                  })
                                : tr('双方版本需要确认')}
                      </small>
                      {focused && (
                        <small className="conflict-list-origin">
                          {tr('从这条记录进入')}
                        </small>
                      )}
                    </span>
                    <span className="conflict-list-action">
                      <span>
                        {comparison ? tr('查看差异') : tr('比较并解决')}
                      </span>
                      <ChevronRight size={18} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {count > limit && (
            <Button
              variant="outline"
              className="conflict-list-more"
              onClick={() => setLimit((value) => value + 50)}
            >
              {tr('显示更多')}
            </Button>
          )}
        </>
      ) : comparison ? (
        <p className="muted">{tr('没有内容差异')}</p>
      ) : (
        <div className="empty-state">
          <GitCompareArrows size={32} />
          <strong>{tr('没有待处理的冲突')}</strong>
          <p>{tr('同步出现不同版本时，会保留在这里，供你随时比较和处理。')}</p>
        </div>
      )}
    </section>
  );
}
