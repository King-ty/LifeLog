'use client';
import { useEffect, useMemo, useState } from 'react';
import type { Workspace, Conflict } from '@/lib/core';
import { withRunningTime, type HabitIndex } from '@/lib/habit-progress';
import { timeGoalLookup } from '@/lib/time-goals';

export function useGoalProgress(
  w: Workspace,
  conflicts: Conflict[],
  index: HabitIndex,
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
  return useMemo(
    () =>
      withRunningTime(index, active, from, to, conflicts, Math.max(tick, now)),
    [index, active, from, to, conflicts, tick, now],
  );
}
