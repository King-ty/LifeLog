import {
  dateKey,
  shiftDate,
  type Conflict,
  type PlanSeries,
  type Workspace,
} from './core.ts';
import { anchorDate, getPlan, occurrence } from './recurrence.ts';

export type SearchKind =
  | 'entry'
  | 'task'
  | 'plan'
  | 'note'
  | 'project'
  | 'habit';
export type SearchResult = {
  kind: SearchKind;
  id: string;
  targetId: string | null;
  title: string;
  text: string;
  date: string;
  updatedAt: string;
  deleted: boolean;
  recurring: boolean;
  category: string;
  tags: string[];
  conflict: boolean;
};
type SearchDocument = {
  result: SearchResult;
  title: string;
  searchable: string;
};
const normalize = (value: string) => value.normalize('NFKC').toLowerCase();

function seriesTarget(w: Workspace, series: PlanSeries, now: number) {
  const first = anchorDate(series);
  const today = dateKey(
    now,
    series.schedule.kind === 'timed' ? series.schedule.timeZone : 'UTC',
  );
  // Monthly rules can skip February/short months. Allow 64 days per skipped
  // override, so cancelled occurrences do not hide an otherwise active rule.
  const skipped = w.plans.filter(
    (p) => p.occurrence?.seriesId === series.id && p.deletedAt,
  ).length;
  for (const start of [today > first ? today : first, first]) {
    for (let offset = 0; offset < 64 * (skipped + 1); offset++) {
      const date = shiftDate(start, offset);
      if (series.recurrence.until && date > series.recurrence.until) break;
      const candidate = occurrence(series, date);
      if (!candidate) continue;
      const plan = getPlan(w, candidate.id);
      if (plan && (series.deletedAt || !plan.deletedAt)) return plan;
    }
  }
  return null;
}

export function buildSearchIndex(
  w: Workspace,
  conflicts: Conflict[] = [],
  now = Date.now(),
): SearchDocument[] {
  const categories = new Map(w.categories.map((c) => [c.id, c]));
  const tags = new Map(w.tags.map((t) => [t.id, t.name]));
  const projects = new Map((w.projects || []).map((p) => [p.id, p.name]));
  const tasks = new Map(w.tasks.map((t) => [t.id, t.title]));
  const series = new Map((w.planSeries || []).map((s) => [s.id, s]));
  const locked = new Set(conflicts.map((c) => c.collection + ':' + c.entityId));
  const categoryPath = (id?: string | null) => {
    const names: string[] = [],
      visited = new Set<string>();
    while (id && !visited.has(id)) {
      visited.add(id);
      const category = categories.get(id);
      if (!category) break;
      names.unshift(category.name);
      id = category.parentId;
    }
    return names.join(' / ');
  };
  const documents: SearchDocument[] = [];
  function add(
    result: Omit<SearchResult, 'category' | 'tags'>,
    categoryId?: string | null,
    tagIds: string[] = [],
    taskId?: string | null,
    projectId?: string | null,
  ) {
    const category = categoryPath(categoryId);
    const names = tagIds
      .map((id) => tags.get(id))
      .filter((name): name is string => name !== undefined);
    documents.push({
      result: { ...result, category, tags: names },
      title: normalize(result.title),
      searchable: normalize(
        [
          result.title,
          result.text,
          category,
          ...names,
          taskId ? tasks.get(taskId) || '' : '',
          projectId ? projects.get(projectId) || '' : '',
        ].join('\n'),
      ),
    });
  }
  for (const e of w.entries)
    add(
      {
        kind: 'entry',
        id: e.id,
        targetId: e.id,
        title: e.description,
        text: '',
        date: e.startedAt,
        updatedAt: e.updatedAt,
        deleted: !!e.deletedAt,
        recurring: false,
        conflict: locked.has('entries:' + e.id),
      },
      e.categoryId,
      e.tagIds,
      e.taskId,
      e.projectId,
    );
  for (const t of w.tasks)
    add(
      {
        kind: 'task',
        id: t.id,
        targetId: t.id,
        title: t.title,
        text: t.notes,
        date: t.plannedDate || t.deadlineDate || '',
        updatedAt: t.updatedAt,
        deleted: !!t.deletedAt,
        recurring: !!t.recurrence,
        conflict: locked.has('tasks:' + t.id),
      },
      t.categoryId,
      t.tagIds,
      undefined,
      t.projectId,
    );
  for (const p of w.plans) {
    const parent = p.occurrence && series.get(p.occurrence.seriesId);
    add(
      {
        kind: 'plan',
        id: p.id,
        targetId: p.id,
        title: p.title,
        text: p.notes,
        date:
          p.schedule.kind === 'timed' ? p.schedule.start : p.schedule.startDate,
        updatedAt: p.updatedAt,
        deleted: !!(p.deletedAt || (parent && parent.deletedAt)),
        recurring: !!p.occurrence,
        conflict:
          locked.has('plans:' + p.id) ||
          !!(parent && locked.has('planSeries:' + parent.id)),
      },
      p.categoryId,
      p.tagIds,
      p.taskId,
      p.projectId,
    );
  }
  for (const s of w.planSeries || []) {
    const target = seriesTarget(w, s, now);
    add(
      {
        kind: 'plan',
        id: s.id,
        targetId: target?.id || null,
        title: s.title,
        text: s.notes,
        date: target
          ? target.schedule.kind === 'timed'
            ? target.schedule.start
            : target.schedule.startDate
          : anchorDate(s),
        updatedAt: s.updatedAt,
        deleted: !!s.deletedAt,
        recurring: true,
        conflict:
          locked.has('planSeries:' + s.id) ||
          !!(target && locked.has('plans:' + target.id)),
      },
      s.categoryId,
      s.tagIds,
      s.taskId,
      s.projectId,
    );
  }
  for (const n of w.notes || [])
    add({
      kind: 'note',
      id: n.id,
      targetId: n.id,
      title: n.text.split('\n')[0],
      text: n.text,
      date: n.date,
      updatedAt: n.updatedAt,
      deleted: !!n.deletedAt,
      recurring: false,
      conflict: locked.has('notes:' + n.id),
    });
  for (const p of w.projects || [])
    add({
      kind: 'project',
      id: p.id,
      targetId: p.id,
      title: p.name,
      text: p.notes,
      date: p.createdAt,
      updatedAt: p.updatedAt,
      deleted: !!p.deletedAt,
      recurring: false,
      conflict: locked.has('projects:' + p.id),
    });
  const habitNotes = new Map<string, string[]>();
  for (const log of w.habitLogs || [])
    if (!log.deletedAt && log.note) {
      const notes = habitNotes.get(log.habitId) || [];
      notes.push(`${log.date} ${log.note}`);
      habitNotes.set(log.habitId, notes);
    }
  for (const h of w.habits || [])
    add(
      {
        kind: 'habit',
        id: h.id,
        targetId: h.id,
        title: h.name,
        text: [h.notes, ...(habitNotes.get(h.id) || [])].join('\n'),
        date: h.startDate,
        updatedAt: h.updatedAt,
        deleted: !!h.deletedAt,
        recurring: false,
        conflict: locked.has('habits:' + h.id),
      },
      h.categoryId,
      h.tagIds,
      null,
      h.projectId,
    );
  return documents;
}

export function searchWorkspace(
  index: SearchDocument[],
  query: string,
  options: {
    kind?: SearchKind;
    includeDeleted?: boolean;
    limit?: number;
    offset?: number;
  } = {},
) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return { total: 0, items: [] as SearchResult[] };
  const matches = index.filter(
    ({ result, searchable }) =>
      (!options.kind || result.kind === options.kind) &&
      (options.includeDeleted || !result.deleted) &&
      terms.every((term) => searchable.includes(term)),
  );
  const titleScore = (document: SearchDocument) =>
    terms.filter((term) => document.title.includes(term)).length;
  matches.sort(
    (a, b) =>
      titleScore(b) - titleScore(a) ||
      b.result.updatedAt.localeCompare(a.result.updatedAt) ||
      a.result.kind.localeCompare(b.result.kind) ||
      a.result.id.localeCompare(b.result.id),
  );
  const offset = Math.max(0, Math.floor(options.offset || 0));
  const limit = Math.max(1, Math.floor(options.limit || 50));
  return {
    total: matches.length,
    items: matches.slice(offset, offset + limit).map(({ result }) => result),
  };
}

export function searchSnippet(text: string, query: string, length = 160) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const lower = text.toLowerCase();
  const hits = terms.map((term) => lower.indexOf(term)).filter((at) => at >= 0);
  const start = Math.max(0, (hits.length ? Math.min(...hits) : 0) - 35);
  return (
    (start ? '…' : '') +
    text.slice(start, start + length) +
    (start + length < text.length ? '…' : '')
  );
}
