import type { Entry } from '../../lib/core.ts';
import { AppError } from '../../lib/errors.ts';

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
  const day = new Date(time).toISOString().slice(0, 10).replaceAll('-', '/');
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(day)) throw invalid();
  return day;
}

export function validDay(day: string) {
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(day)) return false;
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
  return 'entries/' + utcDay(Date.parse(entry.startedAt)) + '.json';
}
