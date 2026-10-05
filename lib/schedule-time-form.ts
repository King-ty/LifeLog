import { localInput } from './core.ts';
import { resolveEntryInput } from './entry-intervals.ts';

export type ScheduleTimeFields = {
  start: string;
  end: string;
  timeZone: string;
  durationMinutes: string;
};
export type ScheduleTimeAnchor = {
  start: number;
  end: number;
  zone: string;
};

export function validScheduleDuration(value: string) {
  return (
    value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) > 0
  );
}

export function scheduleTimeRange(
  fields: ScheduleTimeFields,
  anchor: ScheduleTimeAnchor | null,
): ScheduleTimeAnchor {
  const saved = anchor?.zone === fields.timeZone ? anchor : null;
  return {
    start: Date.parse(
      resolveEntryInput(fields.start, fields.timeZone, saved?.start),
    ),
    end: Date.parse(resolveEntryInput(fields.end, fields.timeZone, saved?.end)),
    zone: fields.timeZone,
  };
}

/** Keep draft inputs editable, including temporarily empty native date fields. */
export function linkScheduleTime<T extends ScheduleTimeFields>(
  fields: T,
  field: keyof ScheduleTimeFields,
  value: string,
  anchor: ScheduleTimeAnchor | null,
): { fields: T; anchor: ScheduleTimeAnchor | null } {
  const next = { ...fields, [field]: value };
  try {
    if (field === 'start' || field === 'durationMinutes') {
      if (!validScheduleDuration(next.durationMinutes))
        return { fields: next, anchor };
      const start = Date.parse(
        resolveEntryInput(
          next.start,
          next.timeZone,
          anchor?.zone === next.timeZone ? anchor.start : null,
        ),
      );
      const end = start + Number(next.durationMinutes) * 60000;
      next.end = localInput(end, next.timeZone);
      // The computed end can be the second occurrence of a repeated DST hour.
      // Retain its instant instead of reinterpreting the displayed wall clock.
      return { fields: next, anchor: { start, end, zone: next.timeZone } };
    }
    const range = scheduleTimeRange(next, anchor);
    next.durationMinutes =
      range.end > range.start ? String((range.end - range.start) / 60000) : '';
    return { fields: next, anchor: range };
  } catch {
    if (field === 'end' || field === 'timeZone') next.durationMinutes = '';
    return { fields: next, anchor };
  }
}
