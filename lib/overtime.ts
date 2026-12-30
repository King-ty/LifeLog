import type { Entry, Conflict, Workspace } from './core.ts';
import { AppError } from './errors.ts';
import type { ReminderItem } from './reminders.ts';

export type OvertimeSettings = {
  minutes: number;
  categories: Record<string, number>;
};
export const defaultOvertime: OvertimeSettings = {
  minutes: 120,
  categories: {},
};

export function validMinutes(value: number) {
  return (
    Number.isInteger(value) && value > 0 && Number.isSafeInteger(value * 60000)
  );
}
export function overtimeMinutes(
  settings: OvertimeSettings,
  categoryId: string | null,
) {
  const override = categoryId ? settings.categories?.[categoryId] : undefined;
  if (override !== undefined && validMinutes(override)) return override;
  return validMinutes(settings.minutes)
    ? settings.minutes
    : defaultOvertime.minutes;
}
export function overtimeItems(
  w: Workspace,
  conflicts: readonly Conflict[],
  settings: OvertimeSettings,
  now: number,
): ReminderItem[] {
  const blocked = new Set(
    conflicts.filter((c) => c.collection === 'entries').map((c) => c.entityId),
  );
  const alerts: ReminderItem[] = [];
  for (const entry of w.entries) {
    if (entry.deletedAt || entry.endedAt || blocked.has(entry.id)) continue;
    const minutes = overtimeMinutes(settings, entry.categoryId);
    const startsAt = Date.parse(entry.startedAt);
    const due = startsAt + minutes * 60000;
    if (!Number.isFinite(due) || due > now + 8 * 86400000) continue;
    // Text edits don't re-arm an alert. A different start or timeout does.
    alerts.push({
      key: ['overtime', entry.id, startsAt, minutes].join(':'),
      basis: 'overtime',
      entryId: entry.id,
      planId: '',
      startsAt,
      due,
      title:
        entry.description.trim() ||
        w.categories.find((c) => c.id === entry.categoryId)?.name ||
        '',
    });
  }
  return alerts;
}
export function overtimeTarget(
  w: Workspace,
  conflicts: readonly Conflict[],
  item: ReminderItem,
): Entry {
  const entry = w.entries.find((e) => e.id === item.entryId);
  if (
    item.basis !== 'overtime' ||
    !entry ||
    entry.deletedAt ||
    entry.endedAt ||
    Date.parse(entry.startedAt) !== item.startsAt ||
    conflicts.some((c) => c.collection === 'entries' && c.entityId === entry.id)
  )
    throw new AppError('timer.stale');
  return entry;
}
