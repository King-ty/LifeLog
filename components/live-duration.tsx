'use client';
import { useI18n } from '@/components/i18n-provider';
import { useEffect, useState } from 'react';
import { getPlatform } from '@/lib/platform';
// Tick only the small leaf. Recompute from wall time after background suspension.
// A frozen clock holds at the moment Stop was pressed while a dialog is open.
function useClock(frozenAt?: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (frozenAt != null) return;
    const refresh = () => setNow(Date.now());
    refresh();
    const tick = setInterval(() => {
      // Native WebViews can report hidden while their floating window is on
      // screen. Use the host lifecycle, as the app's wake handler does.
      if (getPlatform().lifecycle.active()) refresh();
    }, 1000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(tick);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [frozenAt]);
  return frozenAt ?? now;
}
export function LiveClock({
  start,
  frozenAt,
}: {
  start: string;
  frozenAt?: number | null;
}) {
  const now = useClock(frozenAt);
  const elapsed = Math.max(0, now - Date.parse(start));
  return (
    <>
      {[
        Math.floor(elapsed / 3600000),
        Math.floor(elapsed / 60000) % 60,
        Math.floor(elapsed / 1000) % 60,
      ]
        .map((n) => String(n).padStart(2, '0'))
        .join(':')}
    </>
  );
}
export function LiveDuration({
  starts,
  seconds = false,
  frozenAt,
}: {
  starts: string[];
  seconds?: boolean;
  frozenAt?: number | null;
}) {
  const { duration } = useI18n();
  const now = useClock(frozenAt);
  return (
    <>
      {duration(
        starts.reduce((sum, at) => sum + Math.max(0, now - Date.parse(at)), 0),
        seconds,
      )}
    </>
  );
}
