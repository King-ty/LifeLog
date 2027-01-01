import {
  calendarEngine,
  calendarText,
  calendarNumber,
} from './calendar-engine.ts';
import type { Entry } from './core.ts';
import { AppError } from './errors.ts';

// The physical unit is a UTC start day. Entity identity and conflict resolution
// remain per record, including deleted records and intervals spanning midnight.
export const DAY_FEATURE = 'entry-days-v1';
type RecordTime = Pick<Entry, 'id' | 'startedAt'>;
export const legacyEntryPath =
  /^entries\/\d{4}\/(?:0[1-9]|1[0-2])\/([a-zA-Z0-9-]{8,80})\.json$/;
const validId = /^[a-zA-Z0-9-]{8,80}$/;
const invalid = () => new AppError('storage.entryDay');

export function utcDay(time: number) {
  if (!Number.isFinite(time) || Math.abs(time) > 8.64e15) throw invalid();
  const core = calendarEngine();
  if (core) {
    const code = core.utc(time);
    if (!code) throw invalid();
    return calendarText(code, '/');
  }
  const day = new Date(time).toISOString().slice(0, 10).replaceAll('-', '/');
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(day)) throw invalid();
  return day;
}

export function validDay(day: string) {
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(day)) return false;
  const core = calendarEngine();
  if (core) return !!core.shift(calendarNumber(day), 0);
  const ms = Date.parse(day.replaceAll('/', '-') + 'T00:00:00Z');
  return Number.isFinite(ms) && utcDay(ms) === day;
}

export function entryPath(entry: RecordTime) {
  if (
    !entry ||
    typeof entry.id !== 'string' ||
    !validId.test(entry.id) ||
    typeof entry.startedAt !== 'string' ||
    // A floating local time would be filed differently on two devices.
    !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(entry.startedAt)
  )
    throw invalid();
  const core = calendarEngine();
  const instant = core?.parse(entry.startedAt);
  // Preserve this platform's read path for nonportable historical values.
  const time =
    instant !== undefined && Number.isFinite(instant)
      ? instant
      : Date.parse(entry.startedAt);
  return 'entries/' + utcDay(time) + '.json';
}

export function entryDays(entries: Iterable<Entry>) {
  const days = new Map<string, Entry[]>();
  const ids = new Set<string>();
  for (const entry of entries) {
    const path = entryPath(entry);
    if (ids.has(entry.id)) throw invalid();
    ids.add(entry.id);
    const rows = days.get(path);
    if (rows) rows.push(entry);
    else days.set(path, [entry]);
  }
  // Avoid locale-dependent collation and don't reorder the live workspace.
  for (const rows of days.values())
    rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return days;
}

export function readEntryDay(path: string, body: string): Entry[] {
  const rows = JSON.parse(body);
  if (!Array.isArray(rows) || !rows.length) throw invalid();
  const ids = new Set<string>();
  for (const row of rows) {
    if (entryPath(row) !== path || ids.has(row.id)) throw invalid();
    ids.add(row.id);
  }
  return rows;
}
