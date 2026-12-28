'use client';
import { useMemo, useState, type CSSProperties } from 'react';
import { Pin, PinOff, Plus, ChevronDown } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { CategoryIcon } from '@/components/timeflow-controls';
import { useDevicePreference } from '@/hooks/use-device-preference';
import { isList, toggleItem } from '@/lib/device-layout';
import { commonCategories } from '@/lib/common-categories';
import { requestQuickCategory } from '@/lib/quick-category';
import type { Workspace } from '@/lib/core';

export function CommonCategories({
  workspace: w,
  value,
  onChange,
  editor = false,
  now,
}: {
  workspace: Workspace;
  now?: number;
  value: string;
  onChange: (id: string) => void;
  editor?: boolean;
}) {
  const { tr, categoryPath } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [pins, setPins] = useDevicePreference<string[]>(
    'categoryPins.' + w.manifest.workspaceId,
    [],
    isList,
  );
  const [openedAt] = useState(Date.now);
  const at = now ?? openedAt;
  const sorted = useMemo(
    () => commonCategories(w.categories, w.entries, pins, at),
    [w, pins, at],
  );
  const selected = w.categories.find((c) => c.id === value);
  const shown = expanded ? sorted : sorted.slice(0, 6);
  return (
    <div className={'common-categories' + (editor ? ' editor-categories' : '')}>
      <div className="common-toolbar">
        {editor ? (
          <button
            type="button"
            aria-pressed={value === 'none'}
            onClick={() => onChange('none')}
          >
            {tr('未分类')}
          </button>
        ) : (
          <span>{tr('常用分类')}</span>
        )}
        {editor && (
          <button
            type="button"
            className="category-quick-create"
            onClick={() => requestQuickCategory(onChange)}
          >
            <Plus size={14} />
            {tr('新建')}
          </button>
        )}
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? tr('收起') : tr('全部分类')}
          <ChevronDown size={14} />
        </button>
      </div>
      <div className="category-quick-picks common-grid">
        {shown.map((c) => {
          const pinned = pins.includes(c.id),
            label = categoryPath(w, c.id);
          return (
            <div key={c.id} className="common-cell">
              <button
                type="button"
                aria-pressed={value === c.id}
                className={value === c.id ? 'selected' : ''}
                title={label}
                style={{ '--category-color': c.color } as CSSProperties}
                onClick={() => onChange(c.id)}
              >
                <CategoryIcon category={c} size={15} />
                <span>{label}</span>
                {pinned && !expanded && <Pin aria-hidden size={12} />}
              </button>
              {expanded && (
                <button
                  type="button"
                  className="pin-category"
                  aria-label={
                    pinned
                      ? tr('取消置顶{{title}}', { title: label })
                      : tr('置顶{{title}}', { title: label })
                  }
                  onClick={() => setPins(toggleItem(pins, c.id))}
                >
                  {pinned ? <PinOff size={16} /> : <Pin size={16} />}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {editor && selected && !shown.some((c) => c.id === value) && (
        <p className="microcopy">
          {tr('当前分类 {{name}}', { name: categoryPath(w, value) })}
        </p>
      )}
    </div>
  );
}
