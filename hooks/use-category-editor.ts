'use client';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import {
  clone,
  COLORS,
  ICONS,
  uid,
  type Category,
  type Workspace,
} from '@/lib/core';
import type { LocalState } from '@/lib/local-state';

export function useCategoryEditor({
  busy,
  setBusy,
  change,
}: {
  busy: boolean;
  setBusy: (value: boolean) => void;
  change: (
    fn: (workspace: Workspace, state: LocalState) => void,
    message?: string,
  ) => Promise<LocalState>;
}) {
  const { tr, message: localizeMessage } = useI18n();
  const [categoryForm, setCategoryForm] = useState<Category | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [formError, setFormError] = useState('');

  function openCategory(category?: Category) {
    setFormError('');
    const at = new Date().toISOString();
    setCategoryForm(
      category
        ? clone(category)
        : {
            id: uid(),
            name: '',
            color: COLORS[0],
            icon: ICONS[0],
            style: 'soft',
            parentId: null,
            createdAt: at,
            updatedAt: at,
            archivedAt: null,
          },
    );
    setCategoryOpen(true);
  }

  async function saveCategory() {
    if (busy) return;
    setBusy(true);
    try {
      if (!categoryForm?.name.trim()) throw new Error(tr('请填写分类名称'));
      const c = {
        ...categoryForm,
        name: categoryForm.name.trim(),
        updatedAt: new Date().toISOString(),
      };
      await change((ws) => {
        if (
          ws.categories.some(
            (x) =>
              x.id !== c.id && x.name === c.name && x.parentId === c.parentId,
          )
        )
          throw new Error(tr('该层级已经有同名分类'));
        const i = ws.categories.findIndex((x) => x.id === c.id);
        if (i < 0) ws.categories.push(c);
        else ws.categories[i] = c;
      }, tr('分类已保存'));
      setCategoryOpen(false);
    } catch (e) {
      setFormError(localizeMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return {
    categoryForm,
    setCategoryForm,
    categoryOpen,
    closeCategory: () => setCategoryOpen(false),
    formError,
    openCategory,
    saveCategory,
  };
}
export type CategoryEditor = ReturnType<typeof useCategoryEditor>;
