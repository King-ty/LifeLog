import { mask, rowSide, fieldSide, keepTag } from './replica-policy.ts';
import { sameContent } from './content-equal.ts';
import { reconcileStops } from './timer-origin.ts';
import { AppError } from './errors.ts';
import type { Conflict, Entry } from './core.ts';

type Row = Record<string, unknown>;
export const presence = (item?: { deletedAt?: unknown } | null) =>
  !item ? 0 : item.deletedAt ? 2 : 1;

function compare(base: unknown, local: unknown, remote: unknown) {
  return mask(
    sameContent(local, remote),
    sameContent(local, base),
    sameContent(remote, base),
  );
}

// Some habit actions use the same deterministic identity on two devices.
// An arbitrary pair of new rows with the same ID must still conflict.
function logOrder(id: string, local: Row, remote: Row) {
  if (!/-(day|skip|total)-\d{4}-\d{2}-\d{2}$/.test(id)) return 0;
  for (const field of ['habitId', 'date', 'status', 'amount', 'note'])
    if (!sameContent(local[field], remote[field])) return 0;
  return String(local.createdAt) < String(remote.createdAt) ||
    (local.createdAt === remote.createdAt &&
      String(local.createdOnDeviceId) < String(remote.createdOnDeviceId))
    ? -1
    : 1;
}

const timing = (row: Row) =>
  [
    row.plannedDate,
    row.plannedAt,
    row.deadlineDate,
    row.deadlineAt,
    row.reminder,
    row.scheduledPlanId,
  ].map((value) => value ?? null);

// null always requires user review.
export function mergedRow(
  collection: Conflict['collection'],
  id: string,
  base?: Row,
  local?: Row,
  remote?: Row,
): Row | null {
  const equal = sameContent(local, remote);
  const localUnchanged = !!base && !equal && sameContent(local, base);
  const side = rowSide(
    !!base,
    presence(local),
    presence(remote),
    equal,
    localUnchanged,
    !!base && !equal && !localUnchanged && sameContent(remote, base),
    collection === 'habitLogs' && !base && local && remote && !equal
      ? logOrder(id, local, remote)
      : 0,
  );
  if (side === -1 && local) return structuredClone(local);
  if (side === 1 && remote) return structuredClone(remote);
  if (side === 0) return null;
  if (side !== 2 || !base || !local || !remote)
    throw new AppError('storage.journal');

  const pair =
    collection === 'entries'
      ? reconcileStops(base as Entry, local as Entry, remote as Entry)
      : undefined;
  const left: Row = pair?.[0] ?? local;
  const right: Row = pair?.[1] ?? remote;
  const keys = new Set([
    ...Object.keys(base),
    ...Object.keys(left),
    ...Object.keys(right),
  ]);
  const ordinary = [...keys].filter((k) => k !== 'updatedAt' && k !== 'tagIds');
  const tagSet = (value: Row) =>
    new Set((value.tagIds as string[] | undefined) || []);
  const old = tagSet(base),
    a = tagSet(left),
    b = tagSet(right);
  const labels = [...new Set([...a, ...b])].sort();
  if (
    collection === 'tasks' &&
    !fieldSide(compare(timing(base), timing(left), timing(right)))
  )
    return null;
  const fields = ordinary.map((k) =>
    fieldSide(compare(base[k], left[k], right[k])),
  );
  if (fields.includes(0)) return null;
  const selected = labels.filter((tag) =>
    keepTag(old.has(tag), a.has(tag), b.has(tag)),
  );
  // Preserve right-hand insertion order and clone extension values exactly.
  const result: Row = { ...right };
  let position = 0;
  for (const key of keys) {
    if (key === 'updatedAt')
      result[key] = [left[key], right[key]]
        .filter((v) => typeof v === 'string')
        .sort()
        .at(-1);
    else if (key === 'tagIds') result[key] = selected;
    else {
      const source = fields[position++] === -1 ? left : right;
      Object.defineProperty(result, key, {
        value: structuredClone(source[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return result;
}
