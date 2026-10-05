import type { Entry } from './core.ts';

/** Build once per immutable workspace snapshot, never cache a mutable workspace globally. */
export function effortIndex(
  entries: Entry[],
  key: 'taskId' | 'planId',
  excludedIds: string[] = [],
) {
  const excluded = new Set(excludedIds),
    index = new Map<string, Entry[]>();
  for (const entry of entries) {
    const id = entry[key];
    if (!id || entry.deletedAt || excluded.has(entry.id)) continue;
    const group = index.get(id);
    if (group) group.push(entry);
    else index.set(id, [entry]);
  }
  return index;
}
export function entryEffort(source: Entry[], now: number) {
  const entries = [...source].sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
  let actualMs = 0,
    runningMs = 0,
    sessions = 0;
  const running: Entry[] = [];
  for (const e of entries) {
    if (e.endedAt) {
      actualMs += Date.parse(e.endedAt) - Date.parse(e.startedAt);
      sessions++;
    } else {
      runningMs += Math.max(0, now - Date.parse(e.startedAt));
      running.push(e);
    }
  }
  return { entries, actualMs, runningMs, sessions, running };
}
