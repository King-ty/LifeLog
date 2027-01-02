import { AppError } from './errors.ts';

export type ReplicaPolicy = {
  rows: number[];
  fields: number[];
  tags: boolean[];
  blobs: number[];
  restore: number[];
  review: number[];
};

let active: ReplicaPolicy | undefined;
const signed = (n: number) => n === -1 || n === 0 || n === 1;

export function installReplicaPolicy(value: ReplicaPolicy) {
  const valid = <T>(a: T[], count: number, accept: (item: T) => boolean) =>
    Array.isArray(a) && a.length === count && a.every(accept);
  if (
    !value ||
    !valid(value.rows, 432, (n) => signed(n) || n === 2) ||
    !valid(value.fields, 8, signed) ||
    !valid(value.tags, 8, (t) => typeof t === 'boolean') ||
    !valid(value.blobs, 8, signed) ||
    !valid(value.restore, 9, signed) ||
    !valid(value.review, 8, (n) => Number.isInteger(n) && n >= 0 && n <= 3)
  )
    throw new AppError('core.command');
  for (const arr of Object.values(value)) Object.freeze(arr);
  active = Object.freeze(value);
}

export const mask = (a: boolean, b: boolean, c: boolean) =>
  (Number(a) << 2) | (Number(b) << 1) | Number(c);

function decisions() {
  if (!active) throw new AppError('core.command');
  return active;
}

// Index in the same mixed-radix order as replica::decisions. No user data
// goes into the table. Its byte size and startup cost do not depend on
// workspace age or extension sizes.
export function rowSide(
  base: boolean,
  local: number,
  remote: number,
  equal: boolean,
  localUnchanged: boolean,
  remoteUnchanged: boolean,
  order: number,
) {
  const sides = (Number(base) * 3 + local) * 3 + remote;
  const facts = sides * 8 + mask(equal, localUnchanged, remoteUnchanged);
  return decisions().rows[facts * 3 + order + 1];
}

export const fieldSide = (facts: number) => decisions().fields[facts];
export const keepTag = (base: boolean, local: boolean, remote: boolean) =>
  decisions().tags[mask(base, local, remote)];
export const blobChange = (before: boolean, after: boolean, equal: boolean) =>
  decisions().blobs[mask(before, after, equal)];
export const restoreChange = (local: number, incoming: number) =>
  decisions().restore[local * 3 + incoming];
export const reviewCode = (
  incomplete: boolean,
  busy: boolean,
  stale: boolean,
) => decisions().review[mask(incomplete, busy, stale)];
