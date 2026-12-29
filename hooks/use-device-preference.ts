'use client';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import {
  parsePreference,
  preferenceEvent,
  preferenceKey,
  preferenceValue,
  savePreference,
} from '@/lib/device-layout';
const server = () => null;
export function useDevicePreference<T>(
  key: string,
  fallback: T,
  valid: (value: unknown) => value is T,
) {
  const subscribe = useCallback(
    (refresh: () => void) => {
      const changed = (event: Event) => {
        if (
          event instanceof StorageEvent
            ? event.key === null || event.key === preferenceKey(key)
            : (event as CustomEvent).detail === key
        )
          refresh();
      };
      window.addEventListener('storage', changed);
      window.addEventListener(preferenceEvent, changed);
      return () => {
        window.removeEventListener('storage', changed);
        window.removeEventListener(preferenceEvent, changed);
      };
    },
    [key],
  );
  const raw = useSyncExternalStore(
    subscribe,
    () => preferenceValue(key),
    server,
  );
  const [temporary, setTemporary] = useState<{ key: string; value: T } | null>(
    null,
  );
  const value = useMemo(
    () =>
      temporary?.key === key
        ? temporary.value
        : parsePreference(raw, fallback, valid),
    [temporary, key, raw, fallback, valid],
  );
  const set = useCallback(
    (next: T) => {
      const saved = savePreference(key, next);
      setTemporary(saved ? null : { key, value: next });
    },
    [key],
  );
  return [value, set] as const;
}
