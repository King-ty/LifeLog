import {
  dateKey,
  type Conflict,
  type DailyNote,
  type Workspace,
} from './core.ts';
import { expandedPlans } from './recurrence.ts';
import { occursOn } from './plans.ts';
import { taskPlan } from './task-time.ts';

export type WidgetAgenda = {
  date: string;
  dateText: string;
  rows: {
    id: string;
    title: string;
    color: string;
    time: string;
    badge: string;
  }[];
  remaining: string;
  labels: {
    title: string;
    empty: string;
    calendar: string;
    newPlan: string;
    newTask: string;
  };
};
export type WidgetNote = {
  text: string;
  timestamp: string;
  labels: { title: string; empty: string; write: string };
};
type Copy = {
  agenda: WidgetAgenda['labels'];
  note: WidgetNote['labels'];
  allDay: string;
  next: string;
  ongoing: string;
  todo: string;
  remaining: (count: number) => string;
  dateTime: (
    value: string | number,
    zone: string,
    options: Intl.DateTimeFormatOptions,
  ) => string;
};
const bounded = (text: string, length: number) => {
  const chars = Array.from(text.trim());
  return chars.slice(0, length).join('') + (chars.length > length ? '…' : '');
};

/** Local launcher snapshot only: two agenda rows and one bounded note excerpt.
 * Reuses recurrence and timezone rules; excludes unresolved conflict candidates.
 * No change to workspace, sync format, or reminder scheduling. */
export function widgetOverview(
  w: Workspace,
  conflicts: Conflict[],
  zone: string,
  now: number,
  copy: Copy,
) {
  const date = dateKey(now, zone);
  const blocked = new Set(
    conflicts.map((c) => c.collection + ':' + c.entityId),
  );
  const categories = new Map(w.categories.map((c) => [c.id, c.color]));
  const plans = new Map(w.plans.map((p) => [p.id, p]));
  const tasks = new Map(w.tasks.map((t) => [t.id, t]));
  const clock = (at: string) =>
    copy.dateTime(at, zone, {
      ...(dateKey(at, zone) !== date
        ? { month: 'numeric', day: 'numeric' }
        : {}),
      hour: '2-digit',
      minute: '2-digit',
    });
  const rows: (WidgetAgenda['rows'][number] & { order: number })[] = [];
  for (const p of expandedPlans(
    w,
    date,
    date,
    zone,
    (s) => !blocked.has('planSeries:' + s.id),
  )) {
    if (
      p.deletedAt ||
      p.outcome ||
      blocked.has('plans:' + p.id) ||
      (p.occurrence && blocked.has('planSeries:' + p.occurrence.seriesId)) ||
      (p.taskId &&
        (blocked.has('tasks:' + p.taskId) ||
          tasks.get(p.taskId)?.completedAt ||
          tasks.get(p.taskId)?.deletedAt)) ||
      !occursOn(p.schedule, date, zone)
    )
      continue;
    const s = p.schedule;
    if (s.kind === 'timed' && Date.parse(s.end) <= now) continue;
    const start = s.kind === 'timed' ? Date.parse(s.start) : -Infinity;
    rows.push({
      id: p.id,
      title: bounded(p.title, 100),
      color: categories.get(p.categoryId || '') || '#5B5FEF',
      time:
        s.kind === 'timed' ? clock(s.start) + '–' + clock(s.end) : copy.allDay,
      badge: s.kind === 'timed' && start <= now ? copy.ongoing : '',
      order: start,
    });
  }
  for (const t of w.tasks) {
    if (
      t.deletedAt ||
      t.completedAt ||
      blocked.has('tasks:' + t.id) ||
      !t.plannedAt ||
      dateKey(t.plannedAt.at, zone) !== date ||
      taskPlan(w, t, plans)
    )
      continue;
    rows.push({
      id: t.id,
      title: bounded(t.title, 100),
      color: categories.get(t.categoryId || '') || '#5B5FEF',
      time: clock(t.plannedAt.at),
      badge: copy.todo,
      order: Date.parse(t.plannedAt.at),
    });
  }
  rows.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const next = rows.find((row) => row.order > now);
  if (next && !next.badge) next.badge = copy.next;
  let latest: DailyNote | undefined;
  for (const n of w.notes) {
    if (n.deletedAt || !n.text.trim() || blocked.has('notes:' + n.id)) continue;
    // Same date / creation order as the notes list, without sorting all notes.
    if (
      !latest ||
      n.date > latest.date ||
      (n.date === latest.date &&
        (n.createdAt > latest.createdAt ||
          (n.createdAt === latest.createdAt && n.id > latest.id)))
    )
      latest = n;
  }
  return {
    agenda: {
      date,
      dateText: copy.dateTime(now, zone, {
        month: 'numeric',
        day: 'numeric',
        weekday: 'short',
      }),
      rows: rows.slice(0, 2).map(({ order: _order, ...row }) => row),
      remaining: rows.length > 2 ? copy.remaining(rows.length - 2) : '',
      labels: copy.agenda,
    } satisfies WidgetAgenda,
    latestNote: {
      text: latest ? bounded(latest.text, 160) : '',
      timestamp: latest ? latest.date.replaceAll('-', '.') : '',
      labels: copy.note,
    } satisfies WidgetNote,
  };
}
