import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createI18n } from '../lib/i18n';
import { browserLanguage } from '../lib/i18n/locale';
import { getPlatform, type UpgradeReview } from '../lib/platform';
import { Button } from './ui/button';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogFooter,
} from './ui/alert-dialog';

function UpgradePrompt({
  review,
  finish,
  error,
}: {
  review: UpgradeReview | null;
  finish: () => void;
  error: unknown;
}) {
  const { tr, message } = createI18n(browserLanguage().locale);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [deferred, setDeferred] = useState(false);
  const [failure, setFailure] = useState(() => (error ? message(error) : ''));
  const apply = async () => {
    if (!review || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await review.apply();
      finish();
    } catch (reason) {
      setBusy(false);
      setFailure(message(reason));
    }
  };
  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogTitle>{tr('升级本机数据格式')}</AlertDialogTitle>
        <AlertDialogDescription>
          {failure
            ? tr('未能完成检查或转换。请重新检查本机数据。')
            : deferred
              ? tr('本机数据未更改。可以关闭应用，稍后再升级。')
              : tr(
                  '检测到旧版工作区。升级后，时间记录按天保存，旧版应用将无法直接打开。选择暂不升级会保留原样。',
                )}
        </AlertDialogDescription>
        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        ) : (
          review?.remote &&
          !deferred && (
            <p className="text-sm text-muted-foreground">
              {tr(
                '本次只转换本机数据，并暂停自动同步。远端仓库需另行确认转换。',
              )}
            </p>
          )
        )}
        <AlertDialogFooter>
          {failure || deferred ? (
            <Button onClick={() => window.location.reload()}>
              {tr('重新检查工作区')}
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setDeferred(true)}
              >
                {tr('暂不升级')}
              </Button>
              <Button disabled={busy} onClick={() => void apply()}>
                {busy ? tr('正在转换记录…') : tr('立即转换')}
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Run before the first regular workspace read or automatic sync. Deferring
// deliberately leaves the app unmounted until the user chooses to reopen it.
export async function checkStartupUpgrade() {
  const check = getPlatform().workspace.reviewUpgrade;
  if (!check) return;
  let review: UpgradeReview | null = null;
  let failure: unknown;
  try {
    review = await check();
    if (!review) return;
  } catch (reason) {
    failure = reason;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await new Promise<void>((resolve) => {
      root.render(
        <UpgradePrompt review={review} error={failure} finish={resolve} />,
      );
    });
  } finally {
    root.unmount();
    host.remove();
  }
}
