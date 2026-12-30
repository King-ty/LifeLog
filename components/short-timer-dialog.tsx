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
import { entryDeviceName } from '@/lib/device-settings';
import type { ShortStopRequest } from '@/hooks/use-running-timer';

export function ShortTimerDialog({
  request,
  title,
  deviceId,
  zone,
  busy,
  onKeep,
  onDiscard,
  onSave,
}: {
  request: ShortStopRequest | null;
  title: string;
  deviceId: string;
  zone: string;
  busy: boolean;
  onKeep: () => void;
  onDiscard: (request: ShortStopRequest) => void;
  onSave: (request: ShortStopRequest) => void;
}) {
  const { tr, dateTime, duration } = useI18n();
  const entry = request?.entry;
  const elapsed = request
    ? request.atMs - Date.parse(request.entry.startedAt)
    : 0;
  return (
    <AlertDialog
      open={!!request}
      onOpenChange={(open) => {
        if (!open) onKeep();
      }}
    >
      <AlertDialogContent className="short-timer-dialog grid-cols-1">
        <AlertDialogTitle>{tr('记录时间太短')}</AlertDialogTitle>
        <AlertDialogDescription className="min-w-0 wrap-anywhere">
          {entry && (
            <span className="block mb-2">
              <strong className="block truncate text-foreground">
                {title}
              </strong>
              {entry.createdOnDeviceId === deviceId
                ? tr('本机')
                : entryDeviceName(entry) || tr('其他设备')}
              {' · '}
              {dateTime(entry.startedAt, zone, {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
              {request.canSave && (
                <span className="block tabular-nums text-foreground">
                  {tr('时长 {{duration}}', {
                    duration:
                      elapsed < 1000
                        ? tr('不足 1 秒')
                        : duration(elapsed, true),
                  })}
                </span>
              )}
            </span>
          )}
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
