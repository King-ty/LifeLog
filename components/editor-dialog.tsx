'use client';

import { useState, type ReactNode } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Dialog, DialogClose } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useUnsavedWarning } from '@/hooks/use-unsaved-warning';

/** Compare against the values shown on open, not against incoming sync updates. */
export function EditorDialog({
  open,
  value,
  busy = false,
  onClose,
  children,
}: {
  open: boolean;
  value: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { tr } = useI18n();
  const [session, setSession] = useState({ open, initial: value });
  const [confirm, setConfirm] = useState(false);
  if (session.open !== open) {
    setSession({ open, initial: value });
    setConfirm(false);
  }
  const dirty = open && session.open && session.initial !== value;
  useUnsavedWarning(dirty || (open && busy));
  return (
    <Dialog
      open={open}
      onOpenChange={(next, event) => {
        if (next) return;
        if (busy || dirty) {
          event.cancel();
          if (!busy) setConfirm(true);
        } else onClose();
      }}
    >
      {children}
      <AlertDialog open={open && confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogTitle>{tr('放弃未保存的修改？')}</AlertDialogTitle>
          <AlertDialogDescription>
            {tr('你填写的内容还没有保存。继续编辑可保留当前输入。')}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>
              {tr('继续编辑')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setConfirm(false);
                onClose();
              }}
            >
              {tr('放弃修改')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

/** All cancel paths use the same close guard, including the explicit button. */
export function EditorCancel({ disabled }: { disabled?: boolean }) {
  const { tr } = useI18n();
  return (
    <DialogClose
      render={<Button type="button" variant="outline" disabled={disabled} />}
    >
      {tr('取消')}
    </DialogClose>
  );
}
