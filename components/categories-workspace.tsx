'use client';
import { useMemo, useState } from 'react';
import { Archive, ArrowRight, Pencil, Plus, RotateCcw } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CategoryIcon } from '@/components/timeflow-controls';
import type { Category, Workspace } from '@/lib/core';
import { taxonomyCounts } from '@/lib/taxonomy';

export function CategoriesWorkspace({
  workspace,
  onEditCategory,
  onOpenRecords,
  onToggleArchive,
  onAddTag,
}: {
  workspace: Workspace;
  onEditCategory: (category?: Category) => void;
  onOpenRecords: (categoryId: string, tagId?: string) => void;
  onToggleArchive: (category: Category) => void;
  onAddTag: (name: string) => Promise<unknown>;
}) {
  const { tr, categoryPath } = useI18n();
  const [newTag, setNewTag] = useState('');
  const [adding, setAdding] = useState(false);
  const counts = useMemo(() => taxonomyCounts(workspace), [workspace]);
  const activeCategories = workspace.categories.filter(
    (c) => !c.archivedAt,
  ).length;
  return (
    <>
      <div className="taxonomy-guide">
        <p>
          <strong>{tr('分类')}</strong>
          {tr(
            '表示主要归属，例如工作、学习；一条记录选择一个分类，可设置颜色、图标和层级。',
          )}
        </p>
        <p>
          <strong>{tr('标签')}</strong>
          {tr(
            '表示多个维度，例如项目名、阅读、会议；一条记录可以有多个标签。记录时选择或填写，点击下方分类／标签可查看对应记录。',
          )}
        </p>
      </div>
      <div className="section-toolbar">
        <span className="muted">
          {activeCategories} {tr('个使用中的分类')}
        </span>
        <Button className="primary ml-auto" onClick={() => onEditCategory()}>
          <Plus size={16} />
          {tr('新建分类')}
        </Button>
      </div>
      <div className="category-grid">
        {workspace.categories.map((c) => (
          <article
            className={'category-card ' + (c.archivedAt ? 'archived' : '')}
            key={c.id}
          >
            <div className="flex justify-between">
              <CategoryIcon category={c} size={24} />
              <Button
                variant="ghost"
                size="icon"
                aria-label={tr('编辑分类 ') + c.name}
                onClick={() => onEditCategory(c)}
              >
                <Pencil size={16} />
              </Button>
            </div>
            <h2>
              <button
                className="category-title-link"
                onClick={() => onOpenRecords(c.id)}
              >
                {c.name}
              </button>
              {c.archivedAt && (
                <span className="subtle-count">{tr('已归档')}</span>
              )}
            </h2>
            <p className="muted">
              {counts.categories.get(c.id) || 0} {tr('条记录（含子分类）')}
              {c.parentId ? ' · ' + categoryPath(workspace, c.parentId) : ''}
            </p>
            <div className="category-card-footer">
              <Button variant="link" onClick={() => onOpenRecords(c.id)}>
                {tr('查看记录')}
                <ArrowRight size={14} />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                onClick={() => onToggleArchive(c)}
              >
                {c.archivedAt ? <RotateCcw size={14} /> : <Archive size={14} />}{' '}
                {c.archivedAt ? tr('恢复') : tr('归档')}
              </Button>
            </div>
          </article>
        ))}
      </div>
      <section className="panel tags-panel">
        <div className="panel-title">
          <h2>{tr('标签')}</h2>
          <span className="muted">{tr('一个记录可以有多个标签')}</span>
        </div>
        <div className="tag-cloud">
          {workspace.tags.map((t) => (
            <button
              className="large-tag"
              key={t.id}
              onClick={() => onOpenRecords('all', t.id)}
              aria-label={tr('查看标签') + t.name + tr('的记录')}
            >
              #{t.name}
              <small>{counts.tags.get(t.id) || 0}</small>
            </button>
          ))}
          {!workspace.tags.length && (
            <span className="muted">
              {tr('记录时添加标签，或在这里新建。')}
            </span>
          )}
        </div>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            const name = newTag.trim();
            if (!name || adding) return;
            setAdding(true);
            void onAddTag(name)
              .then(() => setNewTag(''))
              .catch(() => {})
              .finally(() => setAdding(false));
          }}
        >
          <Input
            aria-label={tr('新标签名称')}
            placeholder={tr('新标签名称')}
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
          />
          <Button type="submit" variant="outline" disabled={adding}>
            <Plus size={16} />
            {tr('添加标签')}
          </Button>
        </form>
      </section>
    </>
  );
}
