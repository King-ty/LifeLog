'use client';
import { useLayoutEffect, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/timeflow-controls';
import { addQuickCategory } from '@/lib/taxonomy';
import { registerQuickCategory } from '@/lib/quick-category';
import type { Workspace } from '@/lib/core';
import type { LocalState } from '@/lib/local-state';

/** Hosts the name-only category dialog opened from any category picker. */
export function QuickCategoryHost({
  change,
}: {
  change: (
    fn: (workspace: Workspace, state: LocalState) => void,
    message?: string,
  ) => Promise<LocalState>;
}) {
  const { tr, message: localizeMessage } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [onCreated, setOnCreated] = useState<
    ((categoryId: string) => void) | null
  >(null);

  useLayoutEffect(
    () =>
      registerQuickCategory((callback, initialName = '') => {
        // Store as a function value so React does not invoke it as an updater.
        setOnCreated(() => callback);
        setName(initialName);
        setError('');
        setOpen(true);
      }),
    [],
  );

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      let id = '';
      await change((ws) => {
        id = addQuickCategory(ws, name).category.id;
      });
      setOpen(false);
      onCreated?.(id);
    } catch (e) {
      setError(localizeMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) setOpen(false);
      }}
    >
      <DialogContent closeLabel={tr('关闭')} className="editor-dialog">
        <DialogTitle>{tr('新建分类')}</DialogTitle>
        <DialogDescription>
          {tr('颜色会自动分配，之后可在「分类与标签」中调整图标与层级。')}
        </DialogDescription>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy} aria-busy={busy}>
            <Field label={tr('分类名称')}>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tr('例如：阅读、运动、通勤')}
                required
              />
            </Field>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                {tr('取消')}
              </Button>
              <Button type="submit">{tr('创建并选用')}</Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
