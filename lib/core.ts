import { mergedRow } from './replica-merge.ts';
import { sumReportPages } from './report-pages.ts';
import { actionRule } from './action-engine.ts';
import {
  calendarEngine,
  calendarText,
  calendarNumber,
} from './calendar-engine.ts';
import { clearEditedStop, reconcileStops } from './timer-origin.ts';
import { clockAhead } from './entry-time.ts';
import { AppError } from './errors.ts';
import { DAY_FEATURE, entryDays, readEntryDay } from './entry-path.ts';
import { intervalCoverage } from './time-coverage.ts';
import type { Habit, HabitLog } from './habit-types.ts';
import { validateHabit, validateHabitLog } from './habit-validation.ts';
export type { Habit, HabitLog, HabitGoal } from './habit-types.ts';
import {
  entryEditMarker,
  groupEntryConflicts,
} from './entry-edit-conflicts.ts';
export type Category = {
  id: string;
  name: string;
  color: string;
  icon: string;
  style: 'soft' | 'outline' | 'solid';
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
};
export type Tag = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};
export type Project = {
  schemaVersion: 1;
  id: string;
  name: string;
  notes: string;
  color: string;
  totalBudgetMinutes: number | null;
  defaultWeeklyBudgetMinutes: number | null;
  completedAt: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdOnDeviceId: string;
  extensions: Record<string, unknown>;
};
export type ProjectBudget = {
  schemaVersion: 1;
  id: string;
  projectId: string;
  weekStart: string;
  minutes: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdOnDeviceId: string;
};
export type DailyNote = {
  schemaVersion: 1;
  id: string;
  date: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  createdOnDeviceId: string;
  deletedAt: string | null;
};
export type PlanSchedule =
  | { kind: 'timed'; start: string; end: string; timeZone: string }
  | { kind: 'all-day'; startDate: string; endDate: string };
export type Plan = {
  habitId?: string | null;
  projectId?: string | null;
  outcome?: { status: 'completed' | 'skipped'; at: string } | null;
  occurrence?: { seriesId: string; date: string };
  reminder?: { minutesBefore: number; timeZone: string } | null;
  schemaVersion: 1;
  id: string;
  title: string;
  notes: string;
  schedule: PlanSchedule;
  taskId: string | null;
  categoryId: string | null;
  tagIds: string[];
  createdAt: string;
  updatedAt: string;
  createdOnDeviceId: string;
  deletedAt: string | null;
  extensions: Record<string, unknown>;
};
export type RecurrenceRule = {
  frequency: 'daily' | 'weekdays' | 'weekly' | 'monthly';
  until: string | null;
};
export type PlanSeries = Omit<Plan, 'occurrence' | 'outcome'> & {
  recurrence: RecurrenceRule;
};
export type TaskInstant = { at: string; timeZone: string };
export type TaskReminder =
  | { basis: 'planned' | 'deadline'; minutesBefore: number }
  | ({ basis: 'custom' } & TaskInstant);
export type Task = {
  plannedAt?: TaskInstant | null;
  deadlineAt?: TaskInstant | null;
  reminder?: TaskReminder | null;
  scheduledPlanId?: string | null;
  projectId?: string | null;
  recurrence?:
    | (RecurrenceRule & {
        seriesId: string;
        index: number;
        anchorDate: string;
        timeZone: string;
      })
    | null;
  nextTaskId?: string | null;
  schemaVersion: 1;
  id: string;
  title: string;
  notes: string;
  categoryId: string | null;
  tagIds: string[];
  plannedDate: string | null;
  deadlineDate: string | null;
  estimateMinutes: number | null;
  completedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdOnDeviceId: string;
  extensions: Record<string, unknown>;
};
export type Entry = {
  habitId?: string | null;
  projectId?: string | null;
  schemaVersion: 1;
  id: string;
  createdAt: string;
  updatedAt: string;
  startedAt: string;
  endedAt: string | null;
  startTimeZone: string;
  endTimeZone: string | null;
  description: string;
  categoryId: string | null;
  tagIds: string[];
  taskId: string | null;
  planId: string | null;
  source: 'manual' | 'timer';
  createdOnDeviceId: string;
  deletedAt: string | null;
  extensions: Record<string, unknown>;
};
export const TEMPLATE_FEATURE = 'activity-templates-v1';
export type ActivityTemplate = {
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  categoryId: string | null;
  tagIds: string[];
  taskId: string | null;
  projectId: string | null;
  habitId: string | null;
  createdAt: string;
  updatedAt: string;
  createdOnDeviceId: string;
  deletedAt: string | null;
  extensions: Record<string, unknown>;
};
export type Workspace = {
  /** Only on a bounded UI projection. Never valid in a persisted workspace. */
  entryWindow?: { from: number; total: number };
  manifest: {
    format: 'timelog';
    schemaVersion: 1;
    workspaceId: string;
    createdAt: string;
    requiredFeatures: string[];
  };
  preferences: {
    timezoneMode: 'auto' | 'fixed';
    fixedTimeZone: string;
    weekStartsOn: 1;
  };
  entries: Entry[];
  tasks: Task[];
  notes: DailyNote[];
  plans: Plan[];
  planSeries: PlanSeries[];
  habits: Habit[];
  habitLogs: HabitLog[];
  templates: ActivityTemplate[];
  projects: Project[];
  projectBudgets: ProjectBudget[];
  categories: Category[];
  tags: Tag[];
};
export type Collection =
  | 'entries'
  | 'categories'
  | 'tags'
  | 'tasks'
  | 'notes'
  | 'plans'
  | 'planSeries'
  | 'projects'
  | 'projectBudgets'
  | 'habits'
  | 'habitLogs'
  | 'templates';
export type Conflict = {
  id: string;
  collection: Collection | 'preferences';
  entityId: string;
  base: unknown;
  local: unknown;
  remote: unknown;
  previousLocal?: unknown[];
  groupId?: string;
};
export type EntryInput = {
  habitId?: string | null;
  projectId?: string | null;
  description?: string;
  startedAt: string;
  endedAt: string | null;
  timeZone: string;
  categoryId?: string | null;
  tags?: string[];
  source?: 'manual' | 'timer';
  taskId?: string | null;
  planId?: string | null;
  extensions?: Record<string, unknown>;
};
export const ICONS = [
  'code',
  'book',
  'heart',
  'coffee',
  'briefcase',
  'pencil',
  'dumbbell',
  'music',
  'plane',
  'sparkles',
  'target',
  'folder',
];
export const COLORS = [
  '#5865ec',
  '#ed9c49',
  '#2aa898',
  '#b475bd',
  '#e06c7b',
  '#4f9fc7',
  '#8d72d8',
  '#8293a2',
];
// A partial download cannot inspect the IDs inside unread days. Only UUIDs
// minted here during that live session are eligible for early publication.
// Replayed, imported and externally supplied IDs wait for the full merge.
const issued = new Set<Set<string>>();
export function trackIssuedIds() {
  const ids = new Set<string>();
  issued.add(ids);
  return { ids, close: () => issued.delete(ids) };
}
export const uid = () => {
  const id = crypto.randomUUID();
  for (const session of issued) session.add(id);
  return id;
};
export const clone = <T>(value: T): T => structuredClone(value);
export const systemZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const zoneValidity = new Map<string, boolean>();
export function validZone(z: string) {
  if (zoneValidity.has(z)) return zoneValidity.get(z)!;
  try {
    new Intl.DateTimeFormat('en', { timeZone: z });
    if (zoneValidity.size >= 64) zoneValidity.clear();
    zoneValidity.set(z, true);
    return true;
  } catch {
    return false;
  }
}
export const effectiveZone = (w: Workspace) =>
  w.preferences.timezoneMode === 'fixed'
    ? w.preferences.fixedTimeZone
    : systemZone();
export function createWorkspace(): Workspace {
  const now = new Date().toISOString();
  return {
    manifest: {
      format: 'timelog',
      schemaVersion: 1,
      workspaceId: uid(),
      createdAt: now,
      requiredFeatures: ['entries-v1', 'taxonomy-v1', DAY_FEATURE],
    },
    preferences: {
      timezoneMode: 'auto',
      fixedTimeZone: systemZone(),
      weekStartsOn: 1,
    },
    entries: [],
    tasks: [],
    notes: [],
    plans: [],
    planSeries: [],
    projects: [],
    projectBudgets: [],
    habits: [],
    habitLogs: [],
    templates: [],
    categories: ['工作', '学习', '生活', '休息'].map((name, i) => ({
      id: uid(),
      name,
      color: COLORS[i],
      icon: ICONS[i],
      style: 'soft',
      parentId: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    })),
    tags: [],
  };
}
const dateFormatters = new Map<string, Intl.DateTimeFormat>();
export function parts(instant: string | number | Date, zone: string) {
  let f = dateFormatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    if (dateFormatters.size >= 32) dateFormatters.clear();
    dateFormatters.set(zone, f);
  }
  return Object.fromEntries(
    f
      .formatToParts(new Date(instant))
      .filter((x) => x.type !== 'literal')
      .map((x) => [x.type, x.value]),
  );
}
export function dateKey(instant: string | number | Date, zone: string) {
  const p = parts(instant, zone);
  return p.year + '-' + p.month + '-' + p.day;
}
export function localInput(
  instant: string | number | Date,
  zone: string,
  seconds = false,
) {
  const p = parts(instant, zone);
  return (
    p.year +
    '-' +
    p.month +
    '-' +
    p.day +
    'T' +
    p.hour +
    ':' +
    p.minute +
    (seconds ? ':' + p.second : '')
  );
}
export function timeLabel(instant: string | number | Date, zone: string) {
  const p = parts(instant, zone);
  return p.hour + ':' + p.minute;
}
export function shiftDate(date: string, days: number) {
  const core = calendarEngine();
  if (core && /^\d{4}-\d{2}-\d{2}$/.test(date) && days === (days | 0)) {
    const shifted = core.shift(calendarNumber(date), days);
    if (shifted) return calendarText(shifted, '-');
  }
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function zonedInputToISO(value: string, zone: string): string {
  if (!validZone(zone)) throw new Error('无效时区：' + zone);
  if (/(Z|[+-]\d\d:\d\d)$/.test(value)) {
    const d = new Date(value);
    if (!Number.isFinite(+d)) throw new Error('无效时间');
    return d.toISOString();
  }
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (!match) throw new Error('请填写完整日期和时间');
  const [y, m, d, h, min, sec] = match.slice(1).map((x) => Number(x || 0));
  const nominal = Date.UTC(y, m - 1, d, h, min, sec);
  const expected = value.slice(0, 16);
  const offsetAt = (instant: number) => {
    const p = parts(instant, zone);
    return (
      Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) -
      instant
    );
  };
  const offsets = new Set<number>();
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    offsets.add(offsetAt(nominal + hours * 3600000));
  }
  const core = calendarEngine();
  if (
    core &&
    new Date(nominal).toISOString().slice(0, 19) ===
      (value.length === 16 ? value + ':00' : value)
  ) {
    const pairs: number[] = [];
    for (const offset of offsets) {
      pairs.push(offset, offsetAt(nominal - offset));
    }
    const resolved = core.resolve(nominal, pairs);
    if (Number.isFinite(resolved)) return new Date(resolved).toISOString();
    return invalidWallTime(resolved === Infinity);
  }
  const matches = [...offsets]
    .map((offset) => nominal - offset)
    .filter(
      (t) =>
        localInput(t, zone) === expected &&
        parts(t, zone).second === String(sec).padStart(2, '0'),
    );
  if (matches.length !== 1) return invalidWallTime(matches.length > 0);
  return new Date(matches[0]).toISOString();
}
function invalidWallTime(overlap: boolean): never {
  throw new Error(
    overlap
      ? '该时间处于夏令时重叠，请在时间后填写明确偏移量，例如 -04:00'
      : '该日期或时间不存在，请重新选择',
  );
}
export function rangeBounds(from: string, to: string, zone: string) {
  if (from > to) throw new Error('结束日期不能早于开始日期');
  return {
    start: +new Date(zonedInputToISO(from + 'T00:00', zone)),
    end: +new Date(zonedInputToISO(shiftDate(to, 1) + 'T00:00', zone)),
  };
}
export function periodRange(period: string, zone: string, now = new Date()) {
  const today = dateKey(now, zone);
  if (period === 'week') {
    const wd = new Date(today + 'T12:00Z').getUTCDay();
    return { from: shiftDate(today, -((wd + 6) % 7)), to: today };
  }
  if (period === 'month') return { from: today.slice(0, 8) + '01', to: today };
  return { from: today, to: today };
}
export type DurationParts =
  | { kind: 'zero' }
  | { kind: 'subMinute' }
  | { kind: 'minutes'; hours: number; minutes: number };
export function durationParts(ms: number): DurationParts {
  const total =
    calendarEngine()?.minutes(ms) ?? (ms <= 0 ? -1 : Math.round(ms / 60000));
  if (total < 0) return { kind: 'zero' };
  if (total === 0) return { kind: 'subMinute' };
  return {
    kind: 'minutes',
    hours: Math.floor(total / 60),
    minutes: total % 60,
  };
}
export function clockDuration(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
export function duration(ms: number, seconds = false) {
  if (seconds) return clockDuration(ms);
  const p = durationParts(ms);
  if (p.kind === 'zero') return '0 分钟';
  if (p.kind === 'subMinute') return '不足 1 分钟';
  if (p.hours === 0) return p.minutes + ' 分钟';
  return p.minutes > 0
    ? p.hours + ' 小时 ' + p.minutes + ' 分钟'
    : p.hours + ' 小时';
}
export function ensureTags(w: Workspace, names: string[]) {
  const now = new Date().toISOString();
  return [...new Set(names.map((n) => n.trim()).filter(Boolean))]
    .map((name) => {
      let tag = w.tags.find((t) => t.name === name);
      if (!tag) {
        tag = { id: uid(), name, createdAt: now, updatedAt: now };
        w.tags.push(tag);
      }
      return tag.id;
    })
    .sort();
}
export function addEntry(w: Workspace, input: EntryInput, deviceId: string) {
  const now = new Date().toISOString();
  const linkedPlan = w.plans.find((p) => p.id === input.planId);
  const startedAt = input.startedAt;
  const taskProject =
    input.projectId === undefined && linkedPlan?.projectId === undefined
      ? w.tasks.find((t) => t.id === input.taskId)?.projectId
      : undefined;
  const duration = !!(
    input.habitId === undefined &&
    linkedPlan?.habitId &&
    w.habits?.some((h) => h.id === linkedPlan.habitId && h.kind === 'duration')
  );
  const links = actionRule('links', {
    selection: {
      projectId: input.projectId,
      planProject: linkedPlan?.projectId,
      taskProject,
      habitId: input.habitId,
      planHabit: linkedPlan?.habitId,
      duration,
    },
  }) ?? {
    projectId:
      input.projectId !== undefined
        ? input.projectId
        : linkedPlan?.projectId !== undefined
          ? linkedPlan.projectId
          : (taskProject ?? null),
    ...(input.habitId !== undefined
      ? { habitId: input.habitId }
      : duration
        ? { habitId: linkedPlan!.habitId }
        : {}),
  };
  const e: Entry = {
    schemaVersion: 1,
    id: uid(),
    createdAt: now,
    updatedAt: now,
    startedAt,
    endedAt: input.endedAt,
    startTimeZone: input.timeZone,
    endTimeZone: input.endedAt ? input.timeZone : null,
    description: (input.description || '').trim(),
    categoryId: input.categoryId || null,
    tagIds: ensureTags(w, input.tags || []),
    taskId: input.taskId || null,
    planId: input.planId || null,
    projectId: links.projectId,
    ...(links.habitId !== undefined ? { habitId: links.habitId } : {}),
    source: input.source || 'manual',
    createdOnDeviceId: deviceId,
    deletedAt: null,
    extensions: input.extensions ? { ...input.extensions } : {},
  };
  validateEntry(e, w);
  w.entries.push(e);
  return e;
}
export function updateEntry(w: Workspace, id: string, patch: Partial<Entry>) {
  const index = w.entries.findIndex((e) => e.id === id);
  if (index < 0) throw new Error('记录不存在');
  const prev = w.entries[index];
  const next = {
    ...prev,
    ...patch,
    id: prev.id,
    createdAt: prev.createdAt,
    updatedAt: new Date().toISOString(),
  };
  clearEditedStop(prev, next);
  validateEntry(next, w);
  w.entries[index] = next;
  return next;
}
// A validation pass owns its index. Never cache against mutable workspace objects:
// a following edit/import must recheck references against the current collections.
type ReferenceCollection =
  | 'categories'
  | 'tags'
  | 'tasks'
  | 'plans'
  | 'planSeries'
  | 'projects';
type WorkspaceReferences = Record<ReferenceCollection, Set<string>> & {
  planTasks: Map<string, string | null>;
};
function referencesFor(w: Workspace): WorkspaceReferences {
  const refs = Object.fromEntries(
    (
      [
        'categories',
        'tags',
        'tasks',
        'plans',
        'planSeries',
        'projects',
      ] as const
    ).map((key) => [key, new Set((w[key] || []).map((item) => item.id))]),
  ) as Record<ReferenceCollection, Set<string>>;
  return { ...refs, planTasks: new Map(w.plans.map((p) => [p.id, p.taskId])) };
}
function hasReference(
  w: Workspace,
  key: ReferenceCollection,
  id: unknown,
  refs?: WorkspaceReferences,
) {
  return refs
    ? refs[key].has(id as string)
    : w[key]?.some((item) => item.id === id);
}
export function validateEntry(e: Entry, w: Workspace) {
  validateStoredEntry(e, w);
  if (clockAhead(e, Date.now())) {
    if (!e.endedAt) throw new AppError('entry.futureStart');
    throw new Error('实际记录的结束时间不能在未来');
  }
}

/** Use only for a single pass over an unchanged catalog, including its history pages. */
export function storedEntryValidator(w: Workspace) {
  const refs = referencesFor(w);
  const organized = w.manifest.requiredFeatures.includes(
    'entry-organization-v1',
  );
  return (entry: Entry) => {
    validateStoredEntry(entry, w, refs);
    if (!organized && entryEditMarker(entry))
      throw new Error('记录整理数据缺少 entry-organization-v1 能力声明');
  };
}

// Clock drift is not structural corruption. All data read from disk or Git
// still passes schema, reference, time-zone and positive-duration checks.
export function validateStoredEntry(
  e: Entry,
  w: Workspace,
  refs?: WorkspaceReferences,
) {
  if (
    !e ||
    typeof e.id !== 'string' ||
    !e.id.match(/^[a-zA-Z0-9-]{8,80}$/) ||
    !Number.isFinite(Date.parse(e.createdAt)) ||
    !Number.isFinite(Date.parse(e.startedAt))
  )
    throw new Error('记录格式或开始时间无效');
  const marker = entryEditMarker(e);
  if (
    marker &&
    (typeof marker.id !== 'string' ||
      !/^[a-zA-Z0-9-]{8,80}$/.test(marker.id) ||
      !Array.isArray(marker.members) ||
      marker.members.length < 3 ||
      marker.members.length > 101 ||
      new Set(marker.members).size !== marker.members.length ||
      !marker.members.includes(e.id) ||
      marker.members.some(
        (id) => typeof id !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(id),
      ))
  )
    throw new Error('记录整理关联格式无效');
  if (
    e.endedAt !== null &&
    (!Number.isFinite(Date.parse(e.endedAt)) ||
      Date.parse(e.endedAt) <= Date.parse(e.startedAt))
  )
    throw new Error('结束时间必须晚于开始时间');
  if (
    typeof e.description !== 'string' ||
    !Array.isArray(e.tagIds) ||
    !validZone(e.startTimeZone) ||
    (e.endedAt && !validZone(e.endTimeZone || ''))
  )
    throw new Error('记录内容或时区无效');
  if (
    e.taskId !== null &&
    (typeof e.taskId !== 'string' || !hasReference(w, 'tasks', e.taskId, refs))
  )
    throw new Error('记录引用了不存在的任务');
  if (e.categoryId && !hasReference(w, 'categories', e.categoryId, refs))
    throw new Error('记录引用了不存在的分类');
  if (e.tagIds.some((id) => !hasReference(w, 'tags', id, refs)))
    throw new Error('记录引用了不存在的标签');
  validateProjectReference(e.projectId, w, refs);
  if (
    e.habitId != null &&
    !w.habits?.some((h) => h.id === e.habitId && h.kind === 'duration')
  )
    throw new Error('时间记录只能关联时长型习惯');
  if (
    e.planId !== null &&
    (typeof e.planId !== 'string' || !hasReference(w, 'plans', e.planId, refs))
  )
    throw new Error('记录引用了不存在的日程');
}
export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const core = calendarEngine();
  if (core) return !!core.shift(calendarNumber(value), 0);
  return (
    Number.isFinite(Date.parse(value + 'T12:00:00Z')) &&
    new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value
  );
}
export function validateNote(n: DailyNote) {
  if (
    !n ||
    n.schemaVersion !== 1 ||
    typeof n.id !== 'string' ||
    !/^[a-zA-Z0-9-]{8,80}$/.test(n.id) ||
    !validDate(n.date) ||
    typeof n.text !== 'string' ||
    !n.text.trim() ||
    typeof n.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(n.createdAt)) ||
    typeof n.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(n.updatedAt)) ||
    typeof n.createdOnDeviceId !== 'string' ||
    !n.createdOnDeviceId ||
    (n.deletedAt !== null &&
      (typeof n.deletedAt !== 'string' ||
        !Number.isFinite(Date.parse(n.deletedAt))))
  )
    throw new Error('随手记格式无效，请填写日期和文字内容');
}
export function validatePlan(
  p: Plan,
  w: Workspace,
  refs?: WorkspaceReferences,
) {
  if (p) validateProjectReference(p.projectId, w, refs);
  if (p?.habitId != null && !w.habits?.some((h) => h.id === p.habitId))
    throw new Error('习惯关联不存在');
  if (
    !p ||
    p.schemaVersion !== 1 ||
    typeof p.id !== 'string' ||
    !/^[a-zA-Z0-9-]{8,80}$/.test(p.id) ||
    typeof p.title !== 'string' ||
    !p.title.trim() ||
    typeof p.notes !== 'string' ||
    typeof p.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(p.createdAt)) ||
    typeof p.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(p.updatedAt)) ||
    typeof p.createdOnDeviceId !== 'string' ||
    !p.createdOnDeviceId ||
    !p.extensions ||
    typeof p.extensions !== 'object' ||
    Array.isArray(p.extensions) ||
    (p.deletedAt !== null &&
      (typeof p.deletedAt !== 'string' ||
        !Number.isFinite(Date.parse(p.deletedAt))))
  )
    throw new Error('日程格式或标题无效');
  const s = p.schedule;
  if (s?.kind === 'timed') {
    const instant = (v: unknown) =>
      typeof v === 'string' &&
      /(Z|[+-]\d\d:\d\d)$/.test(v) &&
      Number.isFinite(Date.parse(v));
    if (
      !instant(s.start) ||
      !instant(s.end) ||
      Date.parse(s.end) <= Date.parse(s.start) ||
      !s.timeZone ||
      !validZone(s.timeZone)
    )
      throw new Error('日程结束时间须晚于开始时间，且需要有效时区');
  } else if (s?.kind === 'all-day') {
    if (
      !validDate(s.startDate) ||
      !validDate(s.endDate) ||
      s.endDate <= s.startDate
    )
      throw new Error('全天日程日期范围无效');
  } else throw new Error('日程时间格式无效');
  if (
    p.reminder !== undefined &&
    p.reminder !== null &&
    (!p.reminder ||
      typeof p.reminder !== 'object' ||
      !Number.isSafeInteger(p.reminder.minutesBefore) ||
      p.reminder.minutesBefore < 0 ||
      p.reminder.minutesBefore > 10080 ||
      !validZone(p.reminder.timeZone))
  )
    throw new Error('提醒时间无效');
  if (
    p.occurrence !== undefined &&
    (!p.occurrence ||
      typeof p.occurrence !== 'object' ||
      !validDate(p.occurrence.date) ||
      !hasReference(w, 'planSeries', p.occurrence!.seriesId, refs))
  )
    throw new Error('重复日程来源无效');
  if (
    p.outcome != null &&
    (!['completed', 'skipped'].includes(p.outcome.status) ||
      typeof p.outcome.at !== 'string' ||
      !Number.isFinite(Date.parse(p.outcome.at)))
  )
    throw new Error('日程完成状态无效');
  if (p.taskId !== null && !hasReference(w, 'tasks', p.taskId, refs))
    throw new Error('日程引用了不存在的任务');
  if (
    p.categoryId !== null &&
    !hasReference(w, 'categories', p.categoryId, refs)
  )
    throw new Error('日程引用了不存在的分类');
  if (
    !Array.isArray(p.tagIds) ||
    new Set(p.tagIds).size !== p.tagIds.length ||
    p.tagIds.some((id) => !hasReference(w, 'tags', id, refs))
  )
    throw new Error('日程引用了不存在或重复的标签');
}
export function validateTask(
  t: Task,
  w: Workspace,
  refs?: WorkspaceReferences,
) {
  if (t) validateProjectReference(t.projectId, w, refs);
  if (
    !t ||
    t.schemaVersion !== 1 ||
    typeof t.id !== 'string' ||
    !/^[a-zA-Z0-9-]{8,80}$/.test(t.id) ||
    typeof t.title !== 'string' ||
    !t.title.trim() ||
    typeof t.notes !== 'string' ||
    !Number.isFinite(Date.parse(t.createdAt)) ||
    !Number.isFinite(Date.parse(t.updatedAt)) ||
    typeof t.createdOnDeviceId !== 'string' ||
    !t.createdOnDeviceId ||
    !t.extensions ||
    typeof t.extensions !== 'object' ||
    Array.isArray(t.extensions)
  )
    throw new Error('任务格式或标题无效');
  for (const d of [t.plannedDate, t.deadlineDate])
    if (d !== null && !validDate(d))
      throw new Error('任务日期无效，请使用 YYYY-MM-DD');
  for (const [instant, day] of [
    [t.plannedAt, t.plannedDate],
    [t.deadlineAt, t.deadlineDate],
  ] as const) {
    if (
      instant != null &&
      (!instant ||
        typeof instant !== 'object' ||
        typeof instant.at !== 'string' ||
        !/(Z|[+-]\d\d:\d\d)$/.test(instant.at) ||
        !Number.isFinite(Date.parse(instant.at)) ||
        typeof instant.timeZone !== 'string' ||
        !instant.timeZone ||
        !validZone(instant.timeZone) ||
        dateKey(instant.at, instant.timeZone) !== day)
    )
      throw new Error('待办时刻需要有效的日期、时间和时区');
  }
  if (
    t.scheduledPlanId != null &&
    (typeof t.scheduledPlanId !== 'string' ||
      (refs
        ? refs.planTasks.get(t.scheduledPlanId) !== t.id
        : !w.plans.some(
            (p) => p.id === t.scheduledPlanId && p.taskId === t.id,
          )) ||
      t.plannedAt)
  )
    throw new Error('待办关联的安排无效');
  if (t.reminder != null) {
    const r = t.reminder;
    if (r.basis === 'custom') {
      if (
        typeof r.at !== 'string' ||
        !/(Z|[+-]\d\d:\d\d)$/.test(r.at) ||
        !Number.isFinite(Date.parse(r.at)) ||
        typeof r.timeZone !== 'string' ||
        !r.timeZone ||
        !validZone(r.timeZone)
      )
        throw new Error('提醒时间无效');
    } else if (
      !['planned', 'deadline'].includes(r.basis) ||
      !Number.isSafeInteger(r.minutesBefore) ||
      r.minutesBefore < 0 ||
      r.minutesBefore > 10080 ||
      (r.basis === 'planned' ? !t.plannedAt : !t.deadlineAt)
    )
      throw new Error('请先设置提醒对应的具体时刻');
  }
  if (t.recurrence != null) {
    const r = t.recurrence;
    if (
      typeof r !== 'object' ||
      !t.plannedDate ||
      !validDate(r.anchorDate) ||
      typeof r.timeZone !== 'string' ||
      !r.timeZone ||
      !validZone(r.timeZone) ||
      !/^[a-zA-Z0-9-]{8,50}$/.test(r.seriesId) ||
      !Number.isSafeInteger(r.index) ||
      r.index < 0 ||
      !['daily', 'weekdays', 'weekly', 'monthly'].includes(r.frequency) ||
      (r.until !== null && (!validDate(r.until) || r.until < r.anchorDate))
    )
      throw new Error('重复待办需要有效的计划日期、时区和重复规则');
  }
  if (
    t.nextTaskId != null &&
    (typeof t.nextTaskId !== 'string' ||
      t.nextTaskId === t.id ||
      !hasReference(w, 'tasks', t.nextTaskId, refs))
  )
    throw new Error('重复待办的下一次任务不存在');
  for (const at of [t.completedAt, t.deletedAt])
    if (
      at !== null &&
      (typeof at !== 'string' || !Number.isFinite(Date.parse(at)))
    )
      throw new Error('任务完成或删除时间无效');
  if (
    t.estimateMinutes !== null &&
    (!Number.isSafeInteger(t.estimateMinutes) || t.estimateMinutes <= 0)
  )
    throw new Error('预计用时应为大于 0 的整数分钟，或留空');
  if (
    t.categoryId !== null &&
    !hasReference(w, 'categories', t.categoryId, refs)
  )
    throw new Error('任务引用了不存在的分类');
  if (
    !Array.isArray(t.tagIds) ||
    new Set(t.tagIds).size !== t.tagIds.length ||
    t.tagIds.some((id) => !hasReference(w, 'tags', id, refs))
  )
    throw new Error('任务引用了不存在或重复的标签');
}
export function validateProjectReference(
  id: unknown,
  w: Workspace,
  refs?: WorkspaceReferences,
) {
  if (
    id !== undefined &&
    id !== null &&
    (typeof id !== 'string' || !hasReference(w, 'projects', id, refs))
  )
    throw new Error('引用了不存在的项目');
}
export function validBudget(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    value >= 0 &&
    Number.isSafeInteger(value) &&
    Number.isSafeInteger(value * 60000)
  );
}
const templateFields = new Set([
  'schemaVersion',
  'id',
  'name',
  'description',
  'categoryId',
  'tagIds',
  'taskId',
  'projectId',
  'habitId',
  'createdAt',
  'updatedAt',
  'createdOnDeviceId',
  'deletedAt',
  'extensions',
]);
// Only portable activity attributes live here. Never accept a plan instance,
// a time interval or local shortcut configuration as part of a template.
export function validateTemplate(
  t: ActivityTemplate,
  w: Workspace,
  refs?: WorkspaceReferences,
  habits?: Map<string, Habit>,
) {
  const date = (value: unknown) =>
    typeof value === 'string' && Number.isFinite(Date.parse(value));
  if (
    !t ||
    t.schemaVersion !== 1 ||
    Object.keys(t).some((key) => !templateFields.has(key)) ||
    typeof t.name !== 'string' ||
    !t.name.trim() ||
    t.name.length > 200 ||
    typeof t.description !== 'string' ||
    typeof t.createdOnDeviceId !== 'string' ||
    !t.createdOnDeviceId.trim() ||
    !date(t.createdAt) ||
    !date(t.updatedAt) ||
    (t.deletedAt !== null && !date(t.deletedAt)) ||
    !t.extensions ||
    typeof t.extensions !== 'object' ||
    Array.isArray(t.extensions) ||
    !Array.isArray(t.tagIds) ||
    new Set(t.tagIds).size !== t.tagIds.length ||
    t.tagIds.some((id) => !hasReference(w, 'tags', id, refs)) ||
    (t.categoryId !== null &&
      !hasReference(w, 'categories', t.categoryId, refs)) ||
    (t.taskId !== null && !hasReference(w, 'tasks', t.taskId, refs)) ||
    (t.projectId !== null && !hasReference(w, 'projects', t.projectId, refs)) ||
    (t.habitId !== null &&
      (habits
        ? habits.get(t.habitId)
        : w.habits.find((h) => h.id === t.habitId)
      )?.kind !== 'duration')
  )
    throw new AppError('template.invalid');
}
export function validateProject(p: Project) {
  if (
    !p ||
    p.schemaVersion !== 1 ||
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    p.name.length > 200 ||
    typeof p.notes !== 'string' ||
    !/^#[a-fA-F0-9]{6}$/.test(p.color) ||
    (p.totalBudgetMinutes !== null && !validBudget(p.totalBudgetMinutes)) ||
    (p.defaultWeeklyBudgetMinutes !== null &&
      !validBudget(p.defaultWeeklyBudgetMinutes)) ||
    !Number.isFinite(Date.parse(p.createdAt)) ||
    !Number.isFinite(Date.parse(p.updatedAt)) ||
    typeof p.createdOnDeviceId !== 'string' ||
    !p.createdOnDeviceId ||
    [p.completedAt, p.archivedAt, p.deletedAt].some(
      (at) => at !== null && !Number.isFinite(Date.parse(at)),
    )
  )
    throw new Error('项目名称、颜色、预算或日期无效');
}
export function validateProjectBudget(
  b: ProjectBudget,
  w: Workspace,
  refs?: WorkspaceReferences,
) {
  if (
    !b ||
    b.schemaVersion !== 1 ||
    typeof b.projectId !== 'string' ||
    !b.projectId ||
    !validDate(b.weekStart) ||
    new Date(b.weekStart + 'T12:00Z').getUTCDay() !== 1 ||
    b.id !== `${b.projectId}-week-${b.weekStart}` ||
    !validBudget(b.minutes) ||
    !Number.isFinite(Date.parse(b.createdAt)) ||
    !Number.isFinite(Date.parse(b.updatedAt)) ||
    typeof b.createdOnDeviceId !== 'string' ||
    !b.createdOnDeviceId ||
    (b.deletedAt !== null && !Number.isFinite(Date.parse(b.deletedAt)))
  )
    throw new Error('周预算日期须为周一，时长须为非负整数分钟');
  validateProjectReference(b.projectId, w, refs);
}
export function requireComplete(w: Workspace) {
  if (w?.entryWindow !== undefined) throw new AppError('storage.incomplete');
}
// UI sync cooperatively schedules these same steps. Synchronous callers
// (CLI and already-open IDB transactions) drain them without yielding.
export function finishSteps<T>(steps: Generator<number, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
export function validateWorkspace(input: unknown): Workspace {
  return finishSteps(workspaceChecks(input));
}
function* workspaceChecks(input: unknown): Generator<number, Workspace> {
  requireComplete(input as Workspace);
  const w = input as Workspace;
  if (
    !w ||
    w.manifest?.format !== 'timelog' ||
    w.manifest.schemaVersion !== 1 ||
    !Array.isArray(w.entries) ||
    !Array.isArray(w.categories) ||
    !Array.isArray(w.tags)
  )
    throw new Error('不是受支持的 LifeLog 数据格式');
  if (!Array.isArray(w.manifest.requiredFeatures))
    throw new Error('工作区能力声明无效');
  if (
    w.entries.some((e) => entryEditMarker(e)) &&
    !w.manifest.requiredFeatures.includes('entry-organization-v1')
  )
    throw new Error('记录整理数据缺少 entry-organization-v1 能力声明');
  if (
    w.manifest.requiredFeatures.some(
      (f) =>
        ![
          'entries-v1',
          DAY_FEATURE,
          'taxonomy-v1',
          'tasks-v1',
          'daily-notes-v1',
          'plans-v1',
          'recurring-plans-v1',
          'reminders-v1',
          'plan-outcomes-v1',
          'recurring-tasks-v1',
          'task-times-v1',
          'projects-v1',
          'habits-v1',
          'time-goals-v1',
          'entry-organization-v1',
          TEMPLATE_FEATURE,
        ].includes(f),
    )
  )
    throw new Error('此工作区包含当前预览版不支持的功能，请升级客户端');
  // Legacy backups and IndexedDB records may lack tasks, notes or plans. Enable each
  // feature only when first used, so record-only clients still interoperate.
  if (w.notes === undefined) w.notes = [];
  if (w.plans === undefined) w.plans = [];
  if (w.planSeries === undefined) w.planSeries = [];
  if (w.projects === undefined) w.projects = [];
  if (w.projectBudgets === undefined) w.projectBudgets = [];
  if (w.habits === undefined) w.habits = [];
  if (w.habitLogs === undefined) w.habitLogs = [];
  if (w.templates === undefined) w.templates = [];
  if (!Array.isArray(w.templates) || w.templates.some((t) => !t))
    throw new AppError('template.invalid');
  if (
    w.templates.length &&
    !w.manifest.requiredFeatures.includes(TEMPLATE_FEATURE)
  )
    throw new AppError('template.feature');
  if (!Array.isArray(w.habits) || !Array.isArray(w.habitLogs))
    throw new Error('习惯集合格式无效');
  if (
    (w.habits.length ||
      w.habitLogs.length ||
      [...w.entries, ...(w.plans || []), ...(w.planSeries || [])].some(
        (e) => e.habitId,
      )) &&
    !w.manifest.requiredFeatures.includes('habits-v1')
  )
    throw new Error('习惯数据缺少 habits-v1 能力声明');
  if (
    w.habits.some(
      (h) =>
        h?.progressReminder ||
        (Array.isArray(h?.goals) &&
          h.goals.some(
            (g) => g?.match !== undefined || g?.bound !== undefined,
          )),
    ) &&
    !w.manifest.requiredFeatures.includes('time-goals-v1')
  )
    throw new Error('时间目标缺少 time-goals-v1 能力声明');
  if (!Array.isArray(w.projects) || !Array.isArray(w.projectBudgets))
    throw new Error('项目或预算集合格式无效');
  if (!Array.isArray(w.plans)) throw new Error('日程集合格式无效');
  if (!Array.isArray(w.planSeries)) throw new Error('重复日程集合格式无效');
  if (
    (w.planSeries.length || w.plans.some((p) => p.occurrence)) &&
    !w.manifest.requiredFeatures.includes('recurring-plans-v1')
  )
    throw new Error('重复日程缺少能力声明');
  if (
    [...w.plans, ...w.planSeries].some((p) => p.reminder) &&
    !w.manifest.requiredFeatures.includes('reminders-v1')
  )
    throw new Error('提醒缺少能力声明');
  if (!Array.isArray(w.plans)) throw new Error('日程集合格式无效');
  if (
    (w.plans.length || w.planSeries.length) &&
    !w.manifest.requiredFeatures.includes('plans-v1')
  )
    throw new Error('日程数据缺少 plans-v1 能力声明');
  if (!Array.isArray(w.notes)) throw new Error('随手记集合格式无效');
  if (w.notes.length && !w.manifest.requiredFeatures.includes('daily-notes-v1'))
    throw new Error('随手记数据缺少 daily-notes-v1 能力声明');
  if (w.tasks === undefined) w.tasks = [];
  if (!Array.isArray(w.tasks)) throw new Error('任务集合格式无效');
  if (
    (w.tasks.some(
      (t) => t.plannedAt || t.deadlineAt || t.reminder || t.scheduledPlanId,
    ) ||
      w.plans.some((p) => p.extensions?.taskSchedule === true)) &&
    !w.manifest.requiredFeatures.includes('task-times-v1')
  )
    throw new Error('待办时间缺少 task-times-v1 能力声明');
  if (
    w.tasks.some((t) => t.recurrence || t.nextTaskId) &&
    !w.manifest.requiredFeatures.includes('recurring-tasks-v1')
  )
    throw new Error('重复待办缺少能力声明');
  if (
    w.plans.some((p) => p.outcome) &&
    !w.manifest.requiredFeatures.includes('plan-outcomes-v1')
  )
    throw new Error('日程完成状态缺少能力声明');
  if (w.tasks.length && !w.manifest.requiredFeatures.includes('tasks-v1'))
    throw new Error('任务数据缺少 tasks-v1 能力声明');
  if (
    (w.projects.length ||
      w.projectBudgets.length ||
      [...w.entries, ...w.tasks, ...w.plans, ...w.planSeries, ...w.habits].some(
        (item) => item.projectId,
      )) &&
    !w.manifest.requiredFeatures.includes('projects-v1')
  )
    throw new Error('项目数据缺少 projects-v1 能力声明');
  if (
    !w.preferences ||
    !['auto', 'fixed'].includes(w.preferences.timezoneMode) ||
    !validZone(w.preferences.fixedTimeZone)
  )
    throw new Error('时区设置无效');
  for (const collection of [
    w.entries,
    w.categories,
    w.tags,
    w.tasks,
    w.notes,
    w.plans,
    w.planSeries,
    w.projects,
    w.projectBudgets,
    w.habits,
    w.habitLogs,
    w.templates,
  ]) {
    const ids = new Set<string>();
    for (const { id } of collection) {
      if (
        typeof id !== 'string' ||
        !/^[a-zA-Z0-9-]{8,80}$/.test(id) ||
        ids.has(id)
      )
        throw new Error('数据包含无效或重复 ID');
      ids.add(id);
      yield id.length;
    }
  }
  const refs = referencesFor(w);
  const categoriesById = new Map(w.categories.map((c) => [c.id, c]));
  for (const c of w.categories) {
    if (
      typeof c.name !== 'string' ||
      !/^#[a-fA-F0-9]{6}$/.test(c.color) ||
      !['soft', 'outline', 'solid'].includes(c.style)
    )
      throw new Error('分类名称、颜色或样式无效');
    const seen = new Set([c.id]);
    let parent = c.parentId;
    while (parent) {
      if (seen.has(parent)) throw new Error('分类层级存在循环');
      seen.add(parent);
      const p = categoriesById.get(parent);
      if (!p) throw new Error('分类父级不存在');
      parent = p.parentId;
    }
  }
  for (const t of w.tags)
    if (typeof t.name !== 'string') throw new Error('标签格式无效');
  for (const n of w.notes) validateNote(n);
  for (const p of w.projects) validateProject(p);
  for (const h of w.habits) validateHabit(h, w);
  const habitMap = new Map(w.habits.map((h) => [h.id, h]));
  for (const t of w.templates) validateTemplate(t, w, refs, habitMap);
  for (const log of w.habitLogs)
    validateHabitLog(log, habitMap.get(log.habitId));
  for (const b of w.projectBudgets) validateProjectBudget(b, w, refs);
  for (const t of w.tasks) validateTask(t, w, refs);
  for (const p of w.planSeries) {
    if ((p as Plan).outcome) throw new Error('完成或跳过只适用于单次日程');
    validatePlan(p, w, refs);
    if (
      p.schedule.kind === 'timed' &&
      Date.parse(p.schedule.end) - Date.parse(p.schedule.start) > 366 * 86400000
    )
      throw new Error('单次重复日程请控制在一年以内');
    if (
      !p.recurrence ||
      !['daily', 'weekdays', 'weekly', 'monthly'].includes(
        p.recurrence.frequency,
      ) ||
      (p.recurrence.until !== null && !validDate(p.recurrence.until))
    )
      throw new Error('重复规则无效');
  }
  for (const p of w.plans) validatePlan(p, w, refs);
  const occurrenceKeys = w.plans
    .filter((p) => p.occurrence)
    .map((p) => p.occurrence!.seriesId + ':' + p.occurrence!.date);
  if (new Set(occurrenceKeys).size !== occurrenceKeys.length)
    throw new Error('重复日程包含同一次安排的多个例外，请先解决同步冲突');
  for (const e of w.entries) {
    validateStoredEntry(e, w, refs);
    yield 0;
  }
  if (!w.manifest.requiredFeatures.includes(DAY_FEATURE))
    throw new AppError('storage.entryDay');
  return w;
}
export function categoryPath(w: Workspace, id: string | null): string {
  if (!id) return '未分类';
  const c = w.categories.find((x) => x.id === id);
  return c
    ? (c.parentId ? categoryPath(w, c.parentId) + ' / ' : '') + c.name
    : '未分类';
}
export function categoryIncludes(
  w: Pick<Workspace, 'categories'>,
  parent: string,
  id: string | null,
) {
  if (parent === 'none') return id === null;
  const seen = new Set<string>();
  while (id) {
    if (id === parent) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    id = w.categories.find((c) => c.id === id)?.parentId || null;
  }
  return false;
}
export function report(
  w: Workspace,
  from: string,
  to: string,
  zone: string,
  options: {
    categoryId?: string;
    tagId?: string;
    search?: string;
    excludedIds?: string[];
    /** Clip actual time at this instant; never includes running timers. */
    endAt?: number;
  } = {},
) {
  const bounds = rangeBounds(from, to, zone);
  const calendarMs = bounds.end - bounds.start;
  if (options.endAt !== undefined) {
    if (!Number.isFinite(options.endAt)) throw new Error('无效时间');
    bounds.end = Math.max(bounds.start, Math.min(bounds.end, options.endAt));
  }
  // Calculate local-day boundaries once, before scanning entries. Sparse category
  // buckets avoid allocating categories × days and double-counting parents.
  const daily: {
    date: string;
    totalMs: number;
    categoryTotals: Record<string, number>;
  }[] = [];
  const dayBounds: { start: number; end: number }[] = [];
  for (let date = from; date <= to; date = shiftDate(date, 1)) {
    if (daily.length >= 366) throw new Error('一次分析最多支持 366 天');
    daily.push({ date, totalMs: 0, categoryTotals: {} });
    dayBounds.push(rangeBounds(date, date, zone));
  }
  const excluded = new Set(options.excludedIds || []);
  let excludedCount = 0,
    runningCount = 0,
    runningFrom = Infinity;
  const eligible = w.entries.filter((e) => {
    if (
      e.deletedAt ||
      bounds.end <= bounds.start ||
      (options.categoryId &&
        !categoryIncludes(w, options.categoryId, e.categoryId)) ||
      (options.tagId && !e.tagIds.includes(options.tagId)) ||
      (options.search &&
        !e.description.toLowerCase().includes(options.search.toLowerCase())) ||
      Date.parse(e.startedAt) >= bounds.end ||
      (e.endedAt && Date.parse(e.endedAt) <= bounds.start)
    )
      return false;
    if (excluded.has(e.id)) {
      excludedCount++;
      return false;
    }
    if (!e.endedAt) {
      runningCount++;
      if (options.endAt !== undefined)
        runningFrom = Math.min(
          runningFrom,
          Math.max(bounds.start, Date.parse(e.startedAt)),
        );
      return false;
    }
    return true;
  });
  const entries = eligible;
  const intervals = entries
    .map((e) => [
      Math.max(bounds.start, Date.parse(e.startedAt)),
      Math.min(bounds.end, Date.parse(e.endedAt!)),
    ])
    .sort((a, b) => a[0] - b[0]);
  const { coveredMs, overlapMs, totalMs, occupiedMs } = intervalCoverage(
    intervals,
    runningFrom,
    bounds.end,
  );
  const elapsedMs = bounds.end - bounds.start;
  const categories = w.categories.map((c) => ({ ...c, totalMs: 0 }));
  const tags = w.tags.map((t) => ({ ...t, totalMs: 0 }));
  const categoriesById = new Map(categories.map((c) => [c.id, c]));
  const tagsById = new Map(tags.map((t) => [t.id, t]));
  const roots = new Map<string, string>();
  let uncategorizedMs = 0;
  const taskTotals = new Map<string, number>();
  const sum = sumReportPages(
    entries,
    bounds,
    dayBounds,
    categories,
    tags,
    daily,
    taskTotals,
  );
  if (sum !== undefined) uncategorizedMs = sum;
  else {
    // A projected page can still be too large if it contains many tags.
    // Discard partial counters before using the reference pass.
    for (const c of categories) c.totalMs = 0;
    for (const t of tags) t.totalMs = 0;
    for (const d of daily) {
      d.totalMs = 0;
      d.categoryTotals = {};
    }
    taskTotals.clear();
    for (const e of entries) {
      const ms =
        Math.min(bounds.end, Date.parse(e.endedAt!)) -
        Math.max(bounds.start, Date.parse(e.startedAt));
      if (e.taskId)
        taskTotals.set(e.taskId, (taskTotals.get(e.taskId) || 0) + ms);
      const entryStart = Math.max(bounds.start, Date.parse(e.startedAt));
      const entryEnd = Math.min(bounds.end, Date.parse(e.endedAt!));
      let root = roots.get(e.categoryId || 'none');
      if (!root) {
        let ancestor = categoriesById.get(e.categoryId || '');
        const visited = new Set<string>();
        root = 'none';
        while (ancestor && !visited.has(ancestor.id)) {
          visited.add(ancestor.id);
          root = ancestor.id;
          ancestor = categoriesById.get(ancestor.parentId || '');
        }
        roots.set(e.categoryId || 'none', root);
      }
      let low = 0,
        high = dayBounds.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (dayBounds[mid].end <= entryStart) low = mid + 1;
        else high = mid;
      }
      for (
        let i = low;
        i < daily.length && dayBounds[i].start < entryEnd;
        i++
      ) {
        const portion = Math.max(
          0,
          Math.min(dayBounds[i].end, entryEnd) -
            Math.max(dayBounds[i].start, entryStart),
        );
        daily[i].totalMs += portion;
        daily[i].categoryTotals[root] =
          (daily[i].categoryTotals[root] || 0) + portion;
      }
      let c = categoriesById.get(e.categoryId || '');
      if (!c) uncategorizedMs += ms;
      const seen = new Set<string>();
      while (c && !seen.has(c.id)) {
        seen.add(c.id);
        c.totalMs += ms;
        c = categoriesById.get(c.parentId || '');
      }
      for (const id of e.tagIds) {
        const t = tagsById.get(id);
        if (t) t.totalMs += ms;
      }
    }
  }
  return {
    from,
    to,
    timeZone: zone,
    startAt: bounds.start,
    endAt: bounds.end,
    excludedCount,
    runningCount,
    totalMs,
    coveredMs,
    overlapMs,
    occupiedMs,
    elapsedMs,
    calendarMs,
    unrecordedMs: Math.max(0, elapsedMs - occupiedMs),
    remainingMs: Math.max(0, calendarMs - elapsedMs),
    count: entries.length,
    entries,
    categories: categories.sort((a, b) => b.totalMs - a.totalMs),
    tags: tags.sort((a, b) => b.totalMs - a.totalMs),
    uncategorizedMs,
    daily,
    tasks: (w.tasks || [])
      .map((t) => ({
        id: t.id,
        title: t.title,
        deletedAt: t.deletedAt,
        completedAt: t.completedAt,
        estimateMinutes: t.estimateMinutes,
        totalMs: taskTotals.get(t.id) || 0,
      }))
      .filter((t) => t.totalMs > 0)
      .sort((a, b) => b.totalMs - a.totalMs),
  };
}
export function categoryBreakdown(r: ReturnType<typeof report>) {
  return [
    ...r.categories.filter((c) => c.totalMs > 0 && !c.parentId),
    ...(r.uncategorizedMs > 0
      ? [
          {
            id: 'none',
            name: '未分类',
            color: '#9aa4b7',
            icon: 'folder',
            style: 'soft' as const,
            totalMs: r.uncategorizedMs,
          },
        ]
      : []),
  ];
}

// Keep portable JSON stable across JavaScript insertion order and Rust's
// sorted object maps. Preserve array order and all fields, including audits.
function orderedFields(_key: string, value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const fields = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(fields)
      .sort()
      .map((key) => [key, fields[key]]),
  );
}

export function encodeDataFile(value: unknown): string {
  // A day is a valid JSON array with one complete record per line. Editing
  // one record leaves every sibling line intact, even for multiline notes.
  if (Array.isArray(value) && value.length) {
    const lines = value.map(
      (row) => JSON.stringify(row, orderedFields) ?? 'null',
    );
    return '[\n  ' + lines.join(',\n  ') + '\n]\n';
  }
  return JSON.stringify(value, orderedFields, 2) + '\n';
}

const folders = {
  categories: 'categories',
  tags: 'tags',
  notes: 'notes',
  plans: 'plans',
  planSeries: 'plan-series',
  tasks: 'tasks',
  projects: 'projects',
  projectBudgets: 'project-budgets',
  habits: 'habits',
  templates: 'templates',
  habitLogs: 'habit-logs',
} as const satisfies Record<Exclude<Collection, 'entries'>, string>;
const folderKeys = Object.keys(folders) as (keyof typeof folders)[];
const byFolder = new Map<string, Collection>(
  folderKeys.map((k) => [folders[k], k]),
);

type EntryVisitor = (entry: Entry, path: string) => void;

export function* workspaceFiles(
  w: Workspace,
  visitEntry?: EntryVisitor,
): Generator<[string, unknown]> {
  requireComplete(w);
  if (!w.manifest.requiredFeatures.includes(DAY_FEATURE))
    throw new AppError('storage.entryDay');
  yield ['manifest.json', w.manifest];
  yield ['preferences.json', w.preferences];
  for (const key of folderKeys)
    for (const item of w[key] || [])
      yield [folders[key] + '/' + item.id + '.json', item];
  for (const [path, rows] of entryDays(w.entries)) {
    if (visitEntry) for (const entry of rows) visitEntry(entry, path);
    yield [path, rows];
  }
}
export function toFiles(
  w: Workspace,
  visitEntry?: EntryVisitor,
): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [path, entity] of workspaceFiles(w, visitEntry))
    files[path] = encodeDataFile(entity);
  return files;
}
export function* workspaceFromRows(
  rows: Iterable<[string, string]>,
): Generator<number, Workspace | null> {
  const w = { entries: [] } as unknown as Workspace;
  for (const key of folderKeys) w[key] = [];
  const dates = new Set<string>();
  for (const [path, body] of rows) {
    if (path === 'manifest.json') w.manifest = JSON.parse(body);
    else if (path === 'preferences.json') w.preferences = JSON.parse(body);
    else if (path.startsWith('entries/')) {
      if (dates.has(path)) throw new AppError('storage.entryDay');
      dates.add(path);
      for (const entry of readEntryDay(path, body)) w.entries.push(entry);
    } else {
      const match = /^([^/]+)\/[^/]+\.json$/.exec(path);
      const key = match && byFolder.get(match[1]);
      if (!key) continue;
      const item = JSON.parse(body);
      if (key === 'templates' && path !== 'templates/' + item?.id + '.json')
        throw new AppError('template.invalid');
      (w[key] as unknown[]).push(item);
    }
    // Three bytes per UTF-16 code unit is a safe upper bound on UTF-8.
    yield body.length * 3;
  }
  if (!w.manifest) {
    if (dates.size) throw new AppError('storage.entryDay');
    return null;
  }
  return yield* workspaceChecks(w);
}
export function fromFiles(files: Record<string, string>): Workspace | null {
  if (!files['manifest.json']) {
    if (Object.keys(files).some((path) => path.startsWith('entries/')))
      throw new AppError('storage.entryDay');
    return null;
  }
  return finishSteps(workspaceFromRows(Object.entries(files)));
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .filter(([k]) => k !== 'updatedAt')
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
        .join(',') +
      '}'
    );
  return JSON.stringify(value) ?? 'null';
}
export function mergeWorkspaces(
  base: Workspace | null,
  local: Workspace,
  remote: Workspace,
) {
  return finishSteps(mergeWorkspaceSteps(base, local, remote));
}
export function* mergeWorkspaceSteps(
  base: Workspace | null,
  local: Workspace,
  remote: Workspace,
) {
  requireComplete(local);
  requireComplete(remote);
  if (base) requireComplete(base);
  if (local.manifest.workspaceId !== remote.manifest.workspaceId)
    throw new Error('仓库属于另一个工作区，请先导出本地备份，再载入仓库');
  if (base) {
    for (const name of [
      'entries',
      'categories',
      'tags',
      'tasks',
      'notes',
      'plans',
      'planSeries',
      'projects',
      'projectBudgets',
      'habits',
      'habitLogs',
      'templates',
    ] as const) {
      const localIds = new Set((local[name] || []).map((item) => item.id)),
        remoteIds = new Set((remote[name] || []).map((item) => item.id));
      for (const item of base[name] || []) {
        yield 0;
        if (!localIds.has(item.id) || !remoteIds.has(item.id))
          throw new Error(
            '检测到手工移除的数据文件。预览版已停止同步，请恢复文件后用应用或 CLI 删除／归档，保留删除标记。',
          );
      }
    }
  }
  // Every collection and preferences are rebuilt below. Do not clone all
  // remote rows twice before merging the first one.
  const result = { ...remote, manifest: clone(remote.manifest) },
    conflicts: Conflict[] = [];
  function conflict<T>(
    collection: Conflict['collection'],
    id: string,
    b: T | undefined,
    l: T | undefined,
    r: T | undefined,
  ) {
    conflicts.push({
      id: collection + ':' + id,
      collection,
      entityId: id,
      base: clone(b ?? null),
      local: clone(l ?? null),
      remote: clone(r ?? null),
    });
    return clone(l ?? r);
  }
  function merge<T extends object>(
    collection: Conflict['collection'],
    id: string,
    baseValue: T | undefined,
    localValue: T | undefined,
    remoteValue: T | undefined,
  ): T | undefined {
    const b = baseValue as Record<string, unknown> | undefined;
    let l = localValue as Record<string, unknown> | undefined,
      r = remoteValue as Record<string, unknown> | undefined;
    const chosen = mergedRow(collection, id, b, l, r);
    if (chosen === null)
      return conflict(collection, id, baseValue, localValue, remoteValue);
    if (chosen !== undefined) return chosen as T;
    if (canonical(l) === canonical(r)) return clone(localValue);
    if (b !== undefined && canonical(l) === canonical(b))
      return clone(remoteValue);
    if (b !== undefined && canonical(r) === canonical(b))
      return clone(localValue);
    if (l === undefined || r === undefined)
      return b === undefined
        ? clone(localValue ?? remoteValue)
        : conflict(collection, id, baseValue, localValue, remoteValue);
    if (
      collection === 'habitLogs' &&
      !b &&
      !l.deletedAt &&
      !r.deletedAt &&
      /-(day|skip|total)-\d{4}-\d{2}-\d{2}$/.test(id)
    ) {
      const logical = (v: Record<string, unknown>) => [
        v.habitId,
        v.date,
        v.status,
        v.amount,
        v.note,
      ];
      if (canonical(logical(l)) === canonical(logical(r)))
        return clone(
          String(l.createdAt) < String(r.createdAt) ||
            (l.createdAt === r.createdAt &&
              String(l.createdOnDeviceId) < String(r.createdOnDeviceId))
            ? localValue
            : remoteValue,
        );
    }
    if (!b || !!l.deletedAt !== !!r.deletedAt)
      return conflict(collection, id, baseValue, localValue, remoteValue);
    if (collection === 'entries') {
      const pair = reconcileStops(b as Entry, l as Entry, r as Entry);
      if (pair) [l, r] = pair;
    }
    if (collection === 'tasks') {
      // Dates, instants and reminder anchors form one semantic edit. Do not
      // splice a new date into another device's reminder or time-zone choice.
      const keys = [
        'plannedDate',
        'plannedAt',
        'deadlineDate',
        'deadlineAt',
        'reminder',
        'scheduledPlanId',
      ];
      const timing = (v: Record<string, unknown>) =>
        keys.map((key) => v[key] ?? null);
      if (
        canonical(timing(l)) !== canonical(timing(b)) &&
        canonical(timing(r)) !== canonical(timing(b)) &&
        canonical(timing(l)) !== canonical(timing(r))
      )
        return conflict(collection, id, baseValue, localValue, remoteValue);
    }
    const merged: Record<string, unknown> = { ...r };
    let bad = false;
    for (const k of new Set([
      ...Object.keys(b),
      ...Object.keys(l),
      ...Object.keys(r),
    ])) {
      if (k === 'updatedAt') {
        merged[k] = [l[k], r[k]]
          .filter((value): value is string => typeof value === 'string')
          .sort()
          .at(-1);
        continue;
      }
      if (k === 'tagIds') {
        const bs = new Set((b[k] as string[] | undefined) || []),
          ls = new Set((l[k] as string[] | undefined) || []),
          rs = new Set((r[k] as string[] | undefined) || []);
        merged[k] = [...new Set([...ls, ...rs])]
          .filter((t) => !bs.has(t) || (ls.has(t) && rs.has(t)))
          .sort();
        continue;
      }
      if (canonical(l[k]) === canonical(r[k])) merged[k] = clone(l[k]);
      else if (canonical(l[k]) === canonical(b[k])) merged[k] = clone(r[k]);
      else if (canonical(r[k]) === canonical(b[k])) merged[k] = clone(l[k]);
      else bad = true;
    }
    return bad
      ? conflict(collection, id, baseValue, localValue, remoteValue)
      : (merged as T);
  }
  for (const name of [
    'categories',
    'tags',
    'tasks',
    'notes',
    'plans',
    'planSeries',
    'projects',
    'projectBudgets',
    'habits',
    'habitLogs',
    'templates',
    'entries',
  ] as const) {
    const bm = new Map(base?.[name]?.map((e) => [e.id, e]) || []),
      lm = new Map((local[name] || []).map((e) => [e.id, e])),
      rm = new Map((remote[name] || []).map((e) => [e.id, e]));
    const entities = [];
    for (const id of new Set([...bm.keys(), ...lm.keys(), ...rm.keys()])) {
      const entity = merge(name, id, bm.get(id), lm.get(id), rm.get(id));
      if (entity !== undefined) entities.push(entity);
      yield 0;
    }
    Object.assign(result, { [name]: entities });
  }
  // A path-only move must not cause a later sync to rewrite an unchanged
  // manifest just to reorder capability names.
  const advertised = new Set(remote.manifest.requiredFeatures);
  result.manifest.requiredFeatures = [
    ...remote.manifest.requiredFeatures,
    ...[...new Set(local.manifest.requiredFeatures)]
      .filter((name) => !advertised.has(name))
      .sort(),
  ];
  result.preferences = merge(
    'preferences',
    'preferences',
    base?.preferences,
    local.preferences,
    remote.preferences,
  )!;
  const refs = referencesFor(result);
  for (const e of result.entries) {
    yield 0;
    try {
      validateStoredEntry(e, result, refs);
    } catch {
      const l = local.entries.find((x) => x.id === e.id),
        r = remote.entries.find((x) => x.id === e.id);
      if (!conflicts.some((c) => c.entityId === e.id))
        conflict(
          'entries',
          e.id,
          base?.entries.find((x) => x.id === e.id),
          l,
          r,
        );
      if (l) Object.assign(e, l);
    }
  }
  groupEntryConflicts(base, local, remote, result, conflicts);
  try {
    yield* workspaceChecks(result);
  } catch (error) {
    throw new Error(
      '合并后的分类关系或数据无效，已停止同步，双方原始内容仍保留。' +
        (error instanceof Error ? error.message : ''),
    );
  }
  return { workspace: result, conflicts };
}
export function csv(
  w: Workspace,
  entries = w.entries.filter((e) => !e.deletedAt),
  zone = effectiveZone(w),
) {
  const tags = new Map(w.tags.map((item) => [item.id, item.name])),
    tasks = new Map((w.tasks || []).map((item) => [item.id, item.title])),
    plans = new Map((w.plans || []).map((item) => [item.id, item.title])),
    projects = new Map((w.projects || []).map((item) => [item.id, item.name])),
    habits = new Map((w.habits || []).map((item) => [item.id, item.name]));
  const categoryNames = new Map<string | null, string>();
  const nameForCategory = (id: string | null) => {
    if (!categoryNames.has(id)) categoryNames.set(id, categoryPath(w, id));
    return categoryNames.get(id)!;
  };
  const cell = (x: string | number | null | undefined) => {
    let s = String(x ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  const rows = [
    [
      'id',
      '开始时间',
      '结束时间',
      '显示时区',
      '时长秒',
      '内容',
      '分类',
      '标签',
      '任务ID',
      '任务',
      '日程ID',
      '日程',
      '项目ID',
      '项目',
      '习惯ID',
      '习惯',
    ],
    ...entries.map((e) => [
      e.id,
      e.startedAt,
      e.endedAt || '',
      zone,
      e.endedAt ? (Date.parse(e.endedAt) - Date.parse(e.startedAt)) / 1000 : '',
      e.description,
      nameForCategory(e.categoryId),
      JSON.stringify(e.tagIds.map((id) => tags.get(id) || id)),
      e.taskId || '',
      tasks.get(e.taskId || '') || '',
      e.planId || '',
      plans.get(e.planId || '') || '',
      e.projectId || '',
      projects.get(e.projectId || '') || '',
      e.habitId || '',
      habits.get(e.habitId || '') || '',
    ]),
  ];
  return '\ufeff' + rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

export function combineConflicts(...groups: Conflict[][]): Conflict[] {
  const result: Conflict[] = [];
  for (const c of groups.flat()) {
    if (result.some((x) => canonical(x) === canonical(c))) continue;
    result.push(
      result.some((x) => x.id === c.id)
        ? { ...clone(c), id: c.id + ':' + uid() }
        : clone(c),
    );
  }
  return result;
}

// Entity order is presentation state, not a data change.
export function workspaceFingerprint(w: Workspace) {
  const sorted = (items: { id: string }[]) =>
    [...items].sort((a, b) => a.id.localeCompare(b.id));
  // Empty template catalogs must preserve checksums of pre-template sparse bases.
  const { templates, ...workspace } = w;
  return canonical({
    ...workspace,
    ...(templates?.length ? { templates: sorted(templates) } : {}),
    entries: sorted(w.entries),
    tasks: sorted(w.tasks || []),
    notes: sorted(w.notes || []),
    plans: sorted(w.plans || []),
    planSeries: sorted(w.planSeries || []),
    projects: sorted(w.projects || []),
    projectBudgets: sorted(w.projectBudgets || []),
    habits: sorted(w.habits || []),
    habitLogs: sorted(w.habitLogs || []),
    categories: sorted(w.categories),
    tags: sorted(w.tags),
  });
}
