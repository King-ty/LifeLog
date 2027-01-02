'use client';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { getPlatform } from '@/lib/platform';
import type { LocalState } from '@/lib/local-state';
import {
  createWidgetInbox,
  type WidgetHandler,
} from '@/lib/platform/quick-entry';

export function useNativeQuickEntry(
  state: LocalState | null,
  demo: boolean,
  zone: string,
  now: number,
  handle: WidgetHandler,
  onError: (error: unknown) => void,
  busy = false,
  reviewing = false,
) {
  const { tr, duration, dateTime } = useI18n();
  const port = getPlatform().quickEntry;
  const [inbox] = useState(createWidgetInbox);
  const ready = !!state && !demo && !busy;
  const accepting = ready && !reviewing;
  const handleCurrent = useEffectEvent(handle);
  const receive = useEffectEvent(async (resume = false) => {
    if (!port || !accepting) return;
    try {
      await inbox(port, handleCurrent, resume);
    } catch (error) {
      onError(error);
    }
  });
  useEffect(() => {
    if (!accepting || !port) return;
    // Each subscription wakes once, including a cold launch or the close of
    // a confirmation / time correction. Repeated native wakes cannot skip it.
    let first = true;
    return port.onOpen(() => {
      void receive(first);
      first = false;
    });
  }, [accepting, port]);
  const lastPublished = useRef('');
  const publicationError = useRef(false);
  const reportError = useEffectEvent(() => {
    if (!publicationError.current)
      onError(new Error(tr('桌面卡片暂未刷新，记录已保存在 App 中')));
    publicationError.current = true;
  });
  const minute = Math.floor(now / 60000) * 60000;
  const [projection, setProjection] = useState<
    typeof import('@/lib/widget-snapshot') | null
  >(null);
  useEffect(() => {
    if (!ready || !port) return;
    let cancelled = false;
    void import('@/lib/widget-snapshot')
      .then((module) => {
        if (!cancelled) setProjection(module);
      })
      .catch(() => {
        if (!cancelled) reportError();
      });
    return () => {
      cancelled = true;
    };
  }, [ready, port]);
  useEffect(() => {
    if (!ready || !port || !state || !projection) return;
    // Recompute only on committed data / minute / locale changes, but clip at
    // the actual publication instant so a just-finished short timer appears now.
    let cancelled = false;
    void projection
      .loadWidgetSnapshot(
        state,
        zone,
        Date.now(),
        true,
        { tr, duration, dateTime },
        true,
      )
      .then(async (view) => {
        if (cancelled) return;
        const key = JSON.stringify(view);
        if (lastPublished.current === key) return;
        lastPublished.current = key;
        try {
          await port.publish(view);
          if (!cancelled) publicationError.current = false;
        } catch (error) {
          if (lastPublished.current === key) lastPublished.current = '';
          throw error;
        }
      })
      .catch(() => {
        if (!cancelled) reportError();
      });
    return () => {
      cancelled = true;
    };
  }, [state, ready, port, projection, zone, minute, tr, duration, dateTime]);
}
