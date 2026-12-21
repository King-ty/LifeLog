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
import type { Entry } from '@/lib/core';
import type { ShortStopRequest } from '@/hooks/use-running-timer';

export function ShortTimerDialog({
  request,
  busy,
  onKeep,
  onDiscard,
  onRoundUp,
}: {
  request: ShortStopRequest | null;
  busy: boolean;
  onKeep: () => void;
  onDiscard: (entry: Entry) => void;
  onRoundUp: (entry: Entry) => void;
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
          {request?.canRoundUp === false
            ? tr(
                '这段计时刚开始，还不足 1 分钟。你可以继续计时，或放弃这条记录。',
              )
            : tr(
                '这段计时不足 1 分钟。LifeLog 按分钟记录时间，可以减少多设备时间差带来的重叠。你可以继续计时、补足到 1 分钟，或放弃这条记录。',
              )}
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>
            {tr('继续计时')}
          </AlertDialogCancel>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => request && onDiscard(request.entry)}
          >
            {tr('放弃记录')}
          </Button>
          {request?.canRoundUp !== false && (
            <AlertDialogAction
              disabled={busy}
              onClick={() => request && onRoundUp(request.entry)}
            >
              {tr('补足到 1 分钟')}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
