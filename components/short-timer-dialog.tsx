'use client';
import { useI18n } from '@/components/i18n-provider';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { ShortStopRequest } from '@/hooks/use-running-timer';

export function ShortTimerDialog({
  request,
  busy,
  onKeep,
  onDiscard,
  onSave,
}: {
  request: ShortStopRequest | null;
  busy: boolean;
  onKeep: () => void;
  onDiscard: (request: ShortStopRequest) => void;
  onSave: (request: ShortStopRequest) => void;
}) {
  const { tr } = useI18n();
  return (
    <AlertDialog
      open={!!request}
      onOpenChange={(open) => {
        if (!open) onKeep();
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>{tr('记录时间太短')}</AlertDialogTitle>
        <AlertDialogDescription>
          {request?.canSave === false
            ? tr(
                '这段计时刚开始，还不足 1 分钟。你可以继续计时，或放弃这条记录。',
              )
            : tr('这段计时不足 1 分钟。请继续计时、保留实际时长或放弃记录。')}
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>
            {tr('继续计时')}
          </AlertDialogCancel>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => request && onDiscard(request)}
          >
            {tr('放弃记录')}
          </Button>
          {request?.canSave !== false && (
            <AlertDialogAction
              disabled={busy}
              onClick={() => request && onSave(request)}
            >
              {tr('保留实际时长')}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
