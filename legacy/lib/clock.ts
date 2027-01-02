import { parts, localInput, validZone } from '../../lib/core.ts';
export { clockAhead, floorMinute } from './entry-time.ts';
export { entryPath, utcDay, validDay } from './entry-path.ts';
export function shiftDate(date: string, days: number) {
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
  const offsets = new Set<number>();
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const sample = nominal + hours * 3600000;
    const p = parts(sample, zone);
    offsets.add(
      Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) -
        sample,
    );
  }
  const matches = [...offsets]
    .map((offset) => nominal - offset)
    .filter(
      (t) =>
        localInput(t, zone) === expected &&
        parts(t, zone).second === String(sec).padStart(2, '0'),
    );
  if (matches.length !== 1)
    throw new Error(
      matches.length
        ? '该时间处于夏令时重叠，请在时间后填写明确偏移量，例如 -04:00'
        : '该日期或时间不存在，请重新选择',
    );
  return new Date(matches[0]).toISOString();
}
export function rangeBounds(from: string, to: string, zone: string) {
  if (from > to) throw new Error('结束日期不能早于开始日期');
  return {
    start: +new Date(zonedInputToISO(from + 'T00:00', zone)),
    end: +new Date(zonedInputToISO(shiftDate(to, 1) + 'T00:00', zone)),
  };
}
export type DurationParts =
  | { kind: 'zero' }
  | { kind: 'subMinute' }
  | { kind: 'minutes'; hours: number; minutes: number };
export function durationParts(ms: number): DurationParts {
  if (ms <= 0) return { kind: 'zero' };
  if (ms < 30000) return { kind: 'subMinute' };
  const total = Math.round(ms / 60000);
  return {
    kind: 'minutes',
    hours: Math.floor(total / 60),
    minutes: total % 60,
  };
}
export function validDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + 'T12:00:00Z')) &&
    new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value
  );
}
