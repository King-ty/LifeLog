'use client';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { getPlatform } from '@/lib/platform';
import type { LocalState } from '@/lib/local-state';
import type { WidgetRequest } from '@/lib/widget-actions';

export function useNativeQuickEntry(
  state: LocalState | null,
  demo: boolean,
  zone: string,
  now: number,
  handle: (request: WidgetRequest) => Promise<boolean>,
  onError: (error: unknown) => void,
  busy = false,
) {
  const { tr, duration, dateTime } = useI18n();
  const port = getPlatform().quickEntry;
  const processing = useRef(false);
  const rerun = useRef(false);
  const receive = useEffectEvent(async () => {
    if (processing.current) {
      rerun.current = true;
      return;
    }
    processing.current = true;
    try {
      do {
        rerun.current = false;
        while (true) {
          const request = await port!.peek();
          if (!request || !(await handle(request))) break;
          // Commit first, then acknowledge. A crash in between safely replays
          // the same operation UUID after reopening the app.
          await port!.acknowledge(request.id);
        }
      } while (rerun.current);
    } catch (error) {
      onError(error);
    } finally {
      processing.current = false;
    }
  });
  // Resume the durable mailbox after an in-app save. Mobile hosts do not run
  // the desktop polling fallback, so a tap during a save must not get stranded.
  const ready = !!state && !demo && !busy;
  useEffect(() => {
    if (ready && port)
      return port.onOpen(() => {
        void receive();
      });
  }, [ready, port]);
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
    const view = projection.widgetSnapshot(
      state,
      zone,
      Date.now(),
      true,
      {
        tr,
        duration,
        dateTime,
      },
      true,
    );
    const key = JSON.stringify(view);
    if (lastPublished.current === key) return;
    lastPublished.current = key;
    void port
      .publish(view)
      .then(() => {
        publicationError.current = false;
      })
      .catch(() => {
        if (lastPublished.current === key) lastPublished.current = '';
        reportError();
      });
  }, [state, ready, port, projection, zone, minute, tr, duration, dateTime]);
}
