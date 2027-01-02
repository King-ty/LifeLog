'use client';
import { useEffect, useMemo, useState } from 'react';
import type { Workspace, Conflict, Habit } from '@/lib/core';
import { run } from '@/lib/operation';
import { useApplicationQuery } from './use-application-query';
import {
  progressProgram,
  habitIndex,
  withRunningTime,
  type HabitIndex,
} from '@/lib/habit-progress';
import { timeGoalLookup } from '@/lib/time-goals';

export function useGoalProgress(
  w: Workspace,
  conflicts: Conflict[],
  visible: Habit[],
  from: string,
  to: string,
  now: number,
) {
  const active = useMemo(() => {
    const lookup = timeGoalLookup(w);
    const entries = w.entries.filter(
      (e) => !e.endedAt && !e.deletedAt && lookup.candidates(e).length > 0,
    );
    return { ...w, entries };
  }, [w]);
  const [tick, setTick] = useState(0);
  const running = active.entries.length > 0;
  useEffect(() => {
    if (!running) return;
    const update = () => {
      if (!document.hidden) setTick(Date.now());
    };
    const timer = setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [running]);
  const read = useMemo(
    () => () =>
      run(
        progressProgram(habitIndex(w, from, to, conflicts), visible, from, to),
      ),
    [w, from, to, conflicts, visible],
  );
  const result = useApplicationQuery(read);
  const index = result?.value;
  const [live, setLive] = useState<{
    source: HabitIndex;
    index?: HabitIndex;
    error?: unknown;
  }>();
  // Refresh only the selected week and only affected habits. While a tick is
  // in flight the preceding tick is valid for this same immutable index.
  useEffect(() => {
    if (!index || !running) return;
    let current = true;
    const merged = withRunningTime(
      index,
      active,
      from,
      to,
      conflicts,
      Math.max(tick, now),
    );
    const affected = visible.filter(
      (h) => merged.days.get(h.id) !== index.days.get(h.id),
    );
    void run(progressProgram(merged, affected, to, to)).then(
      (next) => {
        if (current)
          setLive({
            source: index,
            index: {
              ...next,
              prepared: new Map([...index.prepared!, ...next.prepared!]),
            },
          });
      },
      (error) => {
        if (current) setLive({ source: index, error });
      },
    );
    return () => {
      current = false;
    };
  }, [index, visible, running, active, from, to, conflicts, tick, now]);
  const display = live?.source === index ? live : undefined;
  return {
    index,
    progress: display?.index ?? index,
    error: result?.error ?? display?.error,
  };
}
