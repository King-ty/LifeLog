'use client';
import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { rangeBounds, type Workspace } from '@/lib/core';
import { LocalRanges, addRange, monthNeighbors } from '@/lib/local-ranges';
import { getPlatform } from '@/lib/platform';
import type { LocalState } from '@/lib/local-state';

type Read = {
  state: LocalState;
  key: string;
  workspace?: Workspace;
  error?: unknown;
};

export function whenIdle(task: () => void) {
  if (window.requestIdleCallback) {
    const id = window.requestIdleCallback(task, { timeout: 1000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(task, 60);
  return () => clearTimeout(id);
}

export function useLocalRange(
  state: LocalState | null | undefined,
  from: string,
  to: string,
  zone: string,
  home = false,
) {
  const { message } = useI18n();
  const source = state?.workspace;
  const [result, setResult] = useState<Read | null>(null);
  const cache = useMemo(() => {
    if (!state?.workspace.entryWindow) return null;
    const store = getPlatform().workspace;
    return store.range
      ? new LocalRanges((query) => store.range!(query, state))
      : null;
  }, [state]);
  const query = useMemo(() => {
    if (!cache || !from || !to) return null;
    // Report validation caps a period at 366 days. Never fetch centuries
    // while the date field still contains a partial year.
    if (Date.parse(to) - Date.parse(from) > 732 * 86400000) return null;
    try {
      const { start, end } = rangeBounds(from, to, zone);
      // History is older than the (always resident) running/recent set.
      // Include touching endpoints for the adjoining-entry editor.
      return { start: start - (home ? 1 : 0), end: end + (home ? 1 : 0) };
    } catch {
      return null;
    } // The date control reports invalid ranges.
  }, [cache, from, to, zone, home]);
  const since = source?.entryWindow?.from ?? -Infinity;
  const key = [from, to, zone, home].join('/');
  if (result && (result.state !== state || result.key !== key)) setResult(null);
  const pending = !!query && query.start < since;
  useEffect(() => {
    if (!cache || !state || !source || !query) return;
    let cancelled = false;
    let cancelIdle: (() => void) | undefined;
    async function load() {
      if (!cache || !state || !source || !query) return;
      const rows = pending ? await cache.get(query) : [];
      if (cancelled) return;
      if (pending)
        setResult({ state, key, workspace: addRange(source, [rows]) });
      if (!home) return;
      cancelIdle = whenIdle(() => {
        void (async () => {
          const months = monthNeighbors(from, zone);
          const pages = [rows];
          for (const range of months) {
            if (cancelled) return;
            if (range.start < since) pages.push(await cache.get(range));
          }
          if (!cancelled && pages.length > 1)
            setResult({ state, key, workspace: addRange(source, pages) });
        })().catch(() => {
          /* Prefetch is optional. The next explicit read retries. */
        });
      });
    }
    void load().catch((error: unknown) => {
      if (!cancelled) setResult({ state, key, error });
    });
    return () => {
      cancelled = true;
      cancelIdle?.();
    };
  }, [cache, from, zone, home, key, pending, query, since, source, state]);
  const current =
    result?.state === state && result?.key === key ? result : null;
  return {
    workspace: current?.workspace ?? source,
    loading: pending && !current,
    error: current?.error ? message(current.error) : '',
  };
}
