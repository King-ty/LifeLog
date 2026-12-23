'use client';
import { Folder } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { EditorDialog, EditorCancel } from '@/components/editor-dialog';
import { ColorPicker } from '@/components/color-picker';
import { CategoryIcon, Field, Picker } from '@/components/timeflow-controls';
import { ICONS, type Category, type Workspace } from '@/lib/core';
import type { CategoryEditor } from '@/hooks/use-category-editor';

export function CategoryEditorDialog({
  workspace: w,
  busy,
  editor,
}: {
  workspace: Workspace;
  busy: boolean;
  editor: CategoryEditor;
}) {
  const { tr, message: localizeMessage } = useI18n();
  const iconNames: Record<string, string> = {
    code: tr('代码'),
    book: tr('书本'),
    heart: tr('生活'),
    coffee: tr('咖啡'),
    briefcase: tr('工作'),
    pencil: tr('写作'),
    dumbbell: tr('运动'),
    music: tr('音乐'),
    plane: tr('旅行'),
    sparkles: tr('灵感'),
    target: tr('目标'),
    folder: tr('文件夹'),
  };
  const {
    categoryForm,
    setCategoryForm,
    categoryOpen,
    closeCategory,
    formError,
    selectAfterSave,
    saveCategory,
  } = editor;
  const isNew =
    !!categoryForm && !w.categories.some((c) => c.id === categoryForm.id);
  return (
    <EditorDialog
      open={categoryOpen}
      value={JSON.stringify(categoryForm)}
      busy={busy}
      onClose={closeCategory}
    >
      <DialogContent closeLabel={tr('关闭')} className="editor-dialog">
        <DialogTitle>{isNew ? tr('新建分类') : tr('分类外观')}</DialogTitle>
        <DialogDescription>
          {tr('颜色、图标和样式会同步用于选择器、时间轴及分析。')}
        </DialogDescription>
        {categoryForm && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveCategory();
            }}
          >
            <fieldset disabled={busy} aria-busy={busy}>
              <div className="category-preview">
                <CategoryIcon category={categoryForm} size={26} />
                <strong>{categoryForm.name || tr('新分类')}</strong>
              </div>
              <Field label={tr('分类名称')}>
                <Input
                  value={categoryForm.name}
                  onChange={(e) =>
                    setCategoryForm({ ...categoryForm, name: e.target.value })
                  }
                  required
                />
              </Field>
              <div className="form-grid">
                <ColorPicker
                  value={categoryForm.color}
                  onChange={(color) =>
                    setCategoryForm({ ...categoryForm, color })
                  }
                />
                <Field label={tr('图标')}>
                  <Picker
                    value={categoryForm.icon}
                    onChange={(v) =>
                      setCategoryForm({ ...categoryForm, icon: v })
                    }
                    options={ICONS.map((icon) => ({
                      value: icon,
                      label: iconNames[icon],
                      icon: (
                        <CategoryIcon
                          category={{ ...categoryForm, icon }}
                          size={17}
                        />
                      ),
                    }))}
                    label={tr('分类图标')}
                  />
                </Field>
              </div>
              <div className="form-grid">
                <Field label={tr('样式')}>
                  <Picker
                    value={categoryForm.style}
                    onChange={(v) =>
                      setCategoryForm({
                        ...categoryForm,
                        style: v as Category['style'],
                      })
                    }
                    options={[
                      {
                        value: 'soft',
                        label: tr('柔和背景'),
                        icon: (
                          <CategoryIcon
                            category={{ ...categoryForm, style: 'soft' }}
                            size={17}
                          />
                        ),
                      },
                      {
                        value: 'outline',
                        label: tr('描边'),
                        icon: (
                          <CategoryIcon
                            category={{ ...categoryForm, style: 'outline' }}
                            size={17}
                          />
                        ),
                      },
                      {
                        value: 'solid',
                        label: tr('实心'),
                        icon: (
                          <CategoryIcon
                            category={{ ...categoryForm, style: 'solid' }}
                            size={17}
                          />
                        ),
                      },
                    ]}
                    label={tr('分类样式')}
                  />
                </Field>
                <Field label={tr('上级分类')}>
                  <Picker
                    value={categoryForm.parentId || 'none'}
                    onChange={(v) =>
                      setCategoryForm({
                        ...categoryForm,
                        parentId: v === 'none' ? null : v,
                      })
                    }
                    options={[
                      {
                        value: 'none',
                        label: tr('无上级分类'),
                        icon: <Folder size={16} />,
                      },
                      ...w.categories
                        .filter((c) => c.id !== categoryForm.id)
                        .map((c) => ({
                          value: c.id,
                          label: c.name,
                          icon: <CategoryIcon category={c} size={16} />,
                        })),
                    ]}
                    label={tr('上级分类')}
                  />
                </Field>
              </div>
              {formError && (
                <p role="alert" className="form-error">
                  {localizeMessage(formError)}
                </p>
              )}
              <div className="form-footer">
                <EditorCancel disabled={busy} />
                <Button type="submit" className="primary">
                  {busy
                    ? tr('正在保存…')
                    : selectAfterSave
                      ? tr('创建并选用')
                      : tr('保存分类')}
                </Button>
              </div>
            </fieldset>
          </form>
        )}
      </DialogContent>
    </EditorDialog>
  );
}
