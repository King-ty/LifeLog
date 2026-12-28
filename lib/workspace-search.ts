import {
  dateKey,
  shiftDate,
  type Conflict,
  type PlanSeries,
  type Workspace,
  type Entry,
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
export type SearchDocument = {
  result: SearchResult;
  title: string;
  searchable: string;
  task?: string;
  project?: string;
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

export function createSearchBuilder(
  w: Workspace,
  conflicts: Conflict[] = [],
  now = Date.now(),
  cache = new Map<string, SearchDocument>(),
) {
  const visited = new Set<string>();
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
    const task = taskId ? tasks.get(taskId) : undefined;
    const project = projectId ? projects.get(projectId) : undefined;
    const key = result.kind + ':' + result.id;
    if (visited.has(key)) return;
    visited.add(key);
    const existing = cache.get(key),
      previous = existing?.result;
    if (
      existing &&
      previous &&
      existing.task === task &&
      existing.project === project &&
      previous.category === category &&
      previous.tags.length === names.length &&
      names.every((name, i) => name === previous.tags[i]) &&
      previous.title === result.title &&
      previous.text === result.text &&
      previous.date === result.date &&
      previous.updatedAt === result.updatedAt &&
      previous.targetId === result.targetId &&
      previous.deleted === result.deleted &&
      previous.recurring === result.recurring &&
      previous.conflict === result.conflict
    ) {
      documents.push(existing);
      return;
    }
    const next = {
      result: { ...result, category, tags: names },
      task,
      project,
      title: normalize(result.title),
      searchable: normalize(
        [
          result.title,
          result.text,
          category,
          ...names,
          task ?? '',
          project ?? '',
        ].join('\n'),
      ),
    };
    cache.set(key, next);
    documents.push(next);
  }
  function include(entries: readonly Entry[]) {
    for (const e of entries)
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
  }
  function catalog() {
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
            p.schedule.kind === 'timed'
              ? p.schedule.start
              : p.schedule.startDate,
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
  }
  return {
    documents,
    include,
    catalog,
    finish() {
      for (const key of cache.keys()) if (!visited.has(key)) cache.delete(key);
      return documents;
    },
  };
}

export function buildSearchIndex(
  w: Workspace,
  conflicts: Conflict[] = [],
  now = Date.now(),
): SearchDocument[] {
  const builder = createSearchBuilder(w, conflicts, now);
  builder.include(w.entries);
  builder.catalog();
  return builder.finish();
}

/** Yield the recent set first, then append immutable snapshots while reading
 * older pages. The cache belongs to the open workspace only. A cancelled
 * generation cannot publish results or prune the next generation's cache. */
export async function* progressiveIndex(
  w: Workspace,
  conflicts: Conflict[],
  now: number,
  options: {
    cache: Map<string, SearchDocument>;
    signal: AbortSignal;
    history?: AsyncIterable<Entry[]>;
    batchSize?: number;
  },
) {
  const { cache, signal, history } = options;
  if (signal.aborted) return;
  const builder = createSearchBuilder(w, conflicts, now, cache);
  const d = new Date(now);
  const since =
    w.entryWindow?.from ??
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) - 36 * 3600000;
  const recent: Entry[] = [],
    old: Entry[] = [];
  for (const e of w.entries) {
    const end = e.endedAt ?? (e.deletedAt ? e.startedAt : null);
    if (w.entryWindow || !end || Date.parse(end) > since) recent.push(e);
    else old.push(e);
  }
  builder.include(recent);
  builder.catalog();
  const hasOlder =
    old.length > 0 || (w.entryWindow?.total ?? 0) > recent.length;
  if (hasOlder) yield { index: builder.documents.slice(), complete: false };
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const batchSize = Math.max(1, options.batchSize ?? 1000);
  const pages = async function* () {
    for (let i = 0; i < old.length; i += batchSize)
      yield old.slice(i, i + batchSize);
    if (history) yield* history;
  };
  if (hasOlder) {
    let last = Date.now(),
      total = recent.length;
    for await (const batch of pages()) {
      if (signal.aborted) return;
      await pause();
      if (signal.aborted) return;
      const before = builder.documents.length;
      builder.include(batch);
      total += builder.documents.length - before;
      if (Date.now() - last >= 80) {
        yield { index: builder.documents.slice(), complete: false };
        last = Date.now();
      }
    }
    if (total < (w.entryWindow?.total ?? 0)) {
      yield {
        index: builder.documents.slice(),
        complete: false,
        incomplete: true,
      };
      return;
    }
  }
  if (!signal.aborted) yield { index: builder.finish(), complete: true };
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
