import { calendarEngine, calendarNumber } from './calendar-engine.ts';
import { frequencies, recurrenceDates } from './agenda-dates.ts';
import {
  clone,
  dateKey,
  localInput,
  shiftDate,
  uid,
  validDate,
  validatePlan,
  type Plan,
  type PlanSchedule,
  type PlanSeries,
  type RecurrenceRule,
  type Workspace,
} from './core.ts';

export type EditScope = 'this' | 'future' | 'all';
export const recurrenceNames = {
  daily: '每天',
  weekdays: '每个工作日',
  weekly: '每周',
  monthly: '每月',
} as const;
export const anchorDate = (p: Plan) =>
  p.schedule.kind === 'timed'
    ? dateKey(p.schedule.start, p.schedule.timeZone)
    : p.schedule.startDate;
const daysBetween = (a: string, b: string) =>
  Math.round(
    (Date.parse(b + 'T12:00Z') - Date.parse(a + 'T12:00Z')) / 86400000,
  );
export function enablePlanFeatures(w: Workspace) {
  for (const feature of [
    'plans-v1',
    ...(w.planSeries?.length ? ['recurring-plans-v1'] : []),
    ...(w.plans.some((p) => p.outcome) ? ['plan-outcomes-v1'] : []),
    ...([...w.plans, ...(w.planSeries || [])].some((p) => p.reminder)
      ? ['reminders-v1']
      : []),
  ]) {
    if (!w.manifest.requiredFeatures.includes(feature))
      w.manifest.requiredFeatures.push(feature);
  }
}
// Compatible wall-clock recurrence: skip missing spring-forward times and use
// the first instant of an ambiguous fall-back time. Manual input remains strict.
export function recurringInstant(value: string, zone: string): string | null {
  const nominal = Date.parse(value + 'Z');
  const candidates = new Set<number>();
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const sample = nominal + hours * 3600000;
    const offset = Date.parse(localInput(sample, zone) + 'Z') - sample;
    const candidate = nominal - offset;
    if (localInput(candidate, zone) === value) candidates.add(candidate);
  }
  return candidates.size
    ? new Date(Math.min(...candidates)).toISOString()
    : null;
}
export function scheduleOn(
  schedule: PlanSchedule,
  date: string,
): PlanSchedule | null {
  if (schedule.kind === 'all-day')
    return {
      ...schedule,
      startDate: date,
      endDate: shiftDate(
        date,
        daysBetween(schedule.startDate, schedule.endDate),
      ),
    };
  const local = localInput(schedule.start, schedule.timeZone);
  const start = recurringInstant(date + local.slice(10), schedule.timeZone);
  if (!start) return null;
  const at =
    Date.parse(start) +
    (((Date.parse(schedule.start) % 60000) + 60000) % 60000);
  return {
    ...schedule,
    start: new Date(at).toISOString(),
    end: new Date(
      at + Date.parse(schedule.end) - Date.parse(schedule.start),
    ).toISOString(),
  };
}
export function matchesRule(s: PlanSeries, date: string) {
  const first = anchorDate(s);
  if (
    !validDate(date) ||
    date < first ||
    (s.recurrence.until && date > s.recurrence.until)
  )
    return false;
  const engine = calendarEngine();
  if (engine)
    return engine.repeats(
      frequencies[s.recurrence.frequency],
      calendarNumber(first),
      calendarNumber(date),
    );
  const delta = daysBetween(first, date);
  switch (s.recurrence.frequency) {
    case 'daily':
      return true;
    case 'weekdays':
      return ![0, 6].includes(new Date(date + 'T12:00Z').getUTCDay());
    case 'weekly':
      return delta % 7 === 0;
    case 'monthly':
      return first.slice(8) === date.slice(8);
  }
}
export function occurrence(s: PlanSeries, date: string): Plan | undefined {
  if (!matchesRule(s, date)) return;
  const schedule = scheduleOn(s.schedule, date);
  if (!schedule) return;
  const { recurrence: _, ...template } = clone(s);
  return {
    ...template,
    id: `${s.id}-on-${date}`,
    occurrence: { seriesId: s.id, date },
    schedule,
  };
}
export type PlanCatalog = Pick<Workspace, 'tasks' | 'plans' | 'planSeries'>;

function effectivePlan(
  w: PlanCatalog,
  p: Plan,
  owners?: Map<string, string | null | undefined>,
) {
  if (
    p.extensions.taskSchedule &&
    p.taskId &&
    (owners
      ? owners.get(p.taskId)
      : w.tasks.find((t) => t.id === p.taskId)?.scheduledPlanId) !== p.id
  )
    return { ...p, deletedAt: p.deletedAt || p.updatedAt };
  const parent =
    p.occurrence && w.planSeries?.find((s) => s.id === p.occurrence!.seriesId);
  return parent?.deletedAt && !p.deletedAt
    ? { ...p, deletedAt: parent.deletedAt }
    : p;
}
export function getPlan(w: Workspace, id?: string | null): Plan | undefined {
  if (!id) return;
  const saved = w.plans.find((p) => p.id === id);
  if (saved) return effectivePlan(w, saved);
  const match = id.match(/^(.+)-on-(\d{4}-\d{2}-\d{2})$/);
  if (!match) return;
  const s = w.planSeries?.find((s) => s.id === match[1]);
  if (!s) return;
  const override = w.plans.find(
    (p) => p.occurrence?.seriesId === s.id && p.occurrence.date === match[2],
  );
  return override ? effectivePlan(w, override) : occurrence(s, match[2]);
}
export function materializePlan(w: Workspace, id: string) {
  const p = getPlan(w, id);
  if (!p) throw new Error('日程不存在');
  if (!w.plans.some((saved) => saved.id === p.id)) w.plans.push(clone(p));
  enablePlanFeatures(w);
  return p;
}
export function expandedPlans(
  w: PlanCatalog,
  from: string,
  to: string,
  _zone = 'UTC',
  includeSeries: (series: PlanSeries) => boolean = () => true,
): Plan[] {
  if (
    !validDate(from) ||
    !validDate(to) ||
    from > to ||
    daysBetween(from, to) > 3660
  )
    throw new Error('日程查询范围须在十年以内');
  const owners = new Map(w.tasks.map((t) => [t.id, t.scheduledPlanId]));
  // Unchosen conversion candidates remain in open data/conflicts but are not
  // cancelled appointments that could accidentally be restored over a point.
  const result = w.plans
    .filter(
      (p) => !p.extensions.taskSchedule || owners.get(p.taskId || '') === p.id,
    )
    .map((p) => effectivePlan(w, p, owners));
  const overrides = new Set(
    w.plans
      .filter((p) => p.occurrence)
      .map((p) => `${p.occurrence!.seriesId}:${p.occurrence!.date}`),
  );
  for (const s of w.planSeries || []) {
    if (s.deletedAt || !includeSeries(s)) continue;
    const span =
      s.schedule.kind === 'timed'
        ? Math.ceil(
            (Date.parse(s.schedule.end) - Date.parse(s.schedule.start)) /
              86400000,
          )
        : daysBetween(s.schedule.startDate, s.schedule.endDate);
    // ±2 days cover conversion between opposite sides of the date line.
    const beginning = shiftDate(from, -Math.min(span, 3660) - 2);
    const anchor = anchorDate(s);
    const start = beginning > anchor ? beginning : anchor;
    const end = shiftDate(to, 2);
    const dates = recurrenceDates(s.recurrence, anchor, start, end);
    if (dates) {
      for (const date of dates) {
        if (overrides.has(s.id + ':' + date)) continue;
        const p = occurrence(s, date);
        if (p) result.push(p);
      }
      continue;
    }
    for (let d = start; d <= end; d = shiftDate(d, 1)) {
      if (s.recurrence.until && d > s.recurrence.until) break;
      if (overrides.has(`${s.id}:${d}`)) continue;
      const p = occurrence(s, d);
      if (p) result.push(p);
    }
  }
  return result;
}
export function createSeries(
  w: Workspace,
  template: Plan,
  recurrence: RecurrenceRule,
): PlanSeries {
  if (template.extensions.taskSchedule)
    throw new Error('关联时段请在待办中设置重复规则');
  if (
    !Object.hasOwn(recurrenceNames, recurrence.frequency) ||
    (recurrence.until !== null &&
      (!validDate(recurrence.until) || recurrence.until < anchorDate(template)))
  )
    throw new Error('重复结束日期不能早于开始日期');
  if (
    template.schedule.kind === 'timed' &&
    Date.parse(template.schedule.end) - Date.parse(template.schedule.start) >
      366 * 86400000
  )
    throw new Error('单次重复日程请控制在一年以内');
  const { occurrence: _, outcome: _outcome, ...fields } = clone(template);
  const s: PlanSeries = { ...fields, id: uid(), recurrence: clone(recurrence) };
  validatePlan(s, w);
  w.planSeries ??= [];
  w.planSeries.push(s);
  enablePlanFeatures(w);
  return s;
}
export function editOccurrence(
  w: Workspace,
  id: string,
  patch: Partial<Plan>,
  scope: EditScope = 'this',
  rule?: RecurrenceRule,
) {
  const p = getPlan(w, id);
  if (!p) throw new Error('日程不存在');
  if ('outcome' in patch && scope !== 'this')
    throw new Error('完成或跳过只适用于这一次');
  const at = new Date().toISOString();
  const apply = (before: Plan): Plan => {
    const next = {
      ...before,
      ...clone(patch),
      id: before.id,
      createdAt: before.createdAt,
      createdOnDeviceId: before.createdOnDeviceId,
      updatedAt: at,
    };
    if (before.occurrence) next.occurrence = clone(before.occurrence);
    else delete next.occurrence;
    return next;
  };
  if (
    rule &&
    (!Object.hasOwn(recurrenceNames, rule.frequency) ||
      (rule.until !== null && !validDate(rule.until)))
  )
    throw new Error('重复规则无效');
  if (!p.occurrence || scope === 'this') {
    const parent = w.planSeries.find((s) => s.id === p.occurrence?.seriesId);
    if (parent?.deletedAt && patch.deletedAt === null)
      throw new Error('整组日程已取消，请选择恢复整组');
    materializePlan(w, id);
    const next = apply(p);
    validatePlan(next, w);
    w.plans[w.plans.findIndex((v) => v.id === p.id)] = next;
    enablePlanFeatures(w);
    return next;
  }
  const s = w.planSeries.find((s) => s.id === p.occurrence!.seriesId)!;
  if ('deletedAt' in patch) {
    if (scope === 'all') {
      s.deletedAt = patch.deletedAt!;
      s.updatedAt = at;
    } else {
      if (!patch.deletedAt) throw new Error('请恢复整组日程，或仅恢复这一次');
      const hasEarlier = Array.from({ length: 7 }, (_, i) =>
        shiftDate(anchorDate(s), i),
      ).some((date) => date < p.occurrence!.date && matchesRule(s, date));
      if (!hasEarlier) {
        s.deletedAt = at;
        s.updatedAt = at;
        return p;
      }
      s.recurrence.until = shiftDate(p.occurrence.date, -1);
      s.updatedAt = at;
      for (const item of w.plans.filter(
        (v) =>
          v.occurrence?.seriesId === s.id &&
          v.occurrence.date >= p.occurrence!.date,
      )) {
        item.deletedAt = at;
        item.updatedAt = at;
      }
    }
    return getPlan(w, id) || p;
  }
  if (scope === 'future') {
    const next = apply(p);
    const replacement = createSeries(w, next, rule || s.recurrence);
    s.recurrence.until = shiftDate(p.occurrence.date, -1);
    s.updatedAt = at;
    const delta = daysBetween(p.occurrence.date, anchorDate(next));
    for (const item of w.plans.filter(
      (v) =>
        v.occurrence?.seriesId === s.id &&
        v.occurrence.date >= p.occurrence!.date,
    )) {
      item.occurrence = {
        seriesId: replacement.id,
        date: shiftDate(item.occurrence!.date, delta),
      };
      item.updatedAt = at;
      if (item.id === p.id)
        Object.assign(item, next, { occurrence: item.occurrence });
    }
    return occurrence(replacement, anchorDate(next));
  }
  const changed = apply(s);
  // Editing a later occurrence changes the series clock without moving its anchor date.
  if (patch.schedule) {
    const translated = scheduleOn(
      patch.schedule,
      shiftDate(
        anchorDate(s),
        daysBetween(
          p.occurrence.date,
          anchorDate({ ...p, schedule: patch.schedule }),
        ),
      ),
    );
    if (!translated)
      throw new Error('整组起始时间处于夏令时跳跃，请仅修改这一次或此后日程');
    changed.schedule = translated;
  }
  validatePlan(changed, w);
  const recurrence = clone(rule || s.recurrence);
  if (recurrence.until && recurrence.until < anchorDate(changed))
    throw new Error('重复结束日期不能早于开始日期');
  Object.assign(s, changed, { recurrence });
  delete (s as Plan).occurrence;
  // Recorded/edited exceptions retain their own schedule and actual entry IDs.
  if (w.plans.some((v) => v.id === p.id)) {
    const next = apply(p);
    validatePlan(next, w);
    w.plans[w.plans.findIndex((v) => v.id === p.id)] = next;
  }
  enablePlanFeatures(w);
  return getPlan(w, id);
}
