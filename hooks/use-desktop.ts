'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getPlatform } from '@/lib/platform';
import { useI18n } from '@/components/i18n-provider';

export type DesktopAction =
  | 'start'
  | 'stop'
  | 'sync'
  | 'quick-add'
  | 'compact'
  | 'quit';

export function useDesktop(options: {
  running: boolean;
  label: string;
  status: string;
  onAction: (action: DesktopAction) => Promise<void>;
  onError: (message: string) => void;
  onCompact: (enabled: boolean) => void;
}) {
  const { tr, message } = useI18n();
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  }, [options]);
  const [dataPath, setDataPath] = useState('');
  useEffect(() => {
    const host = getPlatform().host;
    if (!host) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let handling = false;
    void host
      .listen<DesktopAction>('desktop-action', async (action) => {
        if (disposed || handling) return;
        if (
          !['start', 'stop', 'sync', 'quick-add', 'compact', 'quit'].includes(
            action,
          )
        )
          return;
        handling = true;
        try {
          await latest.current.onAction(action);
        } catch (error) {
          latest.current.onError(
            error instanceof Error ? error.message : String(error),
          );
          void host.show().catch(() => {});
        } finally {
          handling = false;
        }
      })
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch((error) => latest.current.onError(String(error)));
    void host
      .dataPath()
      .then((snapshot) => {
        if (!disposed) setDataPath(snapshot);
      })
      .catch((error) => latest.current.onError(String(error)));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  useEffect(() => {
    const host = getPlatform().host;
    if (!host) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void host
      .listen<boolean>('desktop-compact', (value) => {
        if (!disposed) latest.current.onCompact(value);
      })
      .then((stop) => {
        if (disposed) stop();
        else cleanup = stop;
      })
      .catch((error) => latest.current.onError(String(error)));
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);
  useEffect(() => {
    const host = getPlatform().host;
    if (!host) return;
    void host
      .updateTray({
        running: options.running,
        label: options.label,
        status: tr('立即同步') + ' · ' + message(options.status),
      })
      .catch((error) => latest.current.onError(String(error)));
  }, [options.running, options.label, options.status, tr, message]);
  return { dataPath };
}
