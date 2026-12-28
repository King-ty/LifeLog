import type { Entry } from './core.ts';
import { CLOCK_TOLERANCE_MS } from './entry-time.ts';

const stopKey = 'lifelog.timerStop';

type Stop = {
  operation: string;
  entry: string;
  start: string;
  end: string;
  zone: string;
};

export function stoppedExtensions(
  entry: Entry,
  operation: string,
  end: string,
  zone: string,
) {
  const evidence: Stop = {
    operation,
    entry: entry.id,
    start: entry.startedAt,
    end,
    zone,
  };
  return { ...entry.extensions, [stopKey]: evidence };
}

// Editing either boundary invalidates previous evidence, even if someone
// subsequently edits it back. Description-only changes keep the receipt.
export function clearEditedStop(before: Entry, after: Entry) {
  if (!before.extensions?.[stopKey]) return;
  if (
    before.startedAt !== after.startedAt ||
    before.endedAt !== after.endedAt ||
    before.endTimeZone !== after.endTimeZone ||
    before.deletedAt !== after.deletedAt
  ) {
    after.extensions = { ...after.extensions };
    delete after.extensions[stopKey];
  }
}

function explicitStop(base: Entry, entry: Entry) {
  const value = entry.extensions?.[stopKey] as Partial<Stop> | undefined;
  return (
    !!value &&
    !!entry.endedAt &&
    !entry.deletedAt &&
    !base.deletedAt &&
    !base.endedAt &&
    typeof value.operation === 'string' &&
    /^[a-f0-9-]{36}$/i.test(value.operation) &&
    base.id === entry.id &&
    entry.id === value.entry &&
    entry.startedAt === base.startedAt &&
    entry.startedAt === value.start &&
    entry.endedAt === value.end &&
    entry.endTimeZone === value.zone &&
    Date.parse(entry.endedAt) > Date.parse(entry.startedAt)
  );
}

export function reconcileStops(base: Entry, left: Entry, right: Entry) {
  if (!explicitStop(base, left) || !explicitStop(base, right)) return;
  const diff = Date.parse(left.endedAt!) - Date.parse(right.endedAt!);
  if (Math.abs(diff) > CLOCK_TOLERANCE_MS) return;
  const key = (entry: Entry) => (entry.extensions[stopKey] as Stop).operation;
  const chosen =
    diff < 0 || (diff === 0 && key(left) < key(right)) ? left : right;
  const normalize = (e: Entry) => ({
    ...e,
    endedAt: chosen.endedAt,
    endTimeZone: chosen.endTimeZone,
    extensions: { ...e.extensions, [stopKey]: chosen.extensions[stopKey] },
  });
  return [normalize(left), normalize(right)] as const;
}
