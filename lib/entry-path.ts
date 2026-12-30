import type { Entry, Workspace } from './core.ts';
import { AppError } from './errors.ts';

type RecordTime = Pick<Entry, 'id' | 'startedAt'>;
export type EntryLocations = Record<string, { month: string; folder: string }>;
const observed = new WeakMap<Workspace, EntryLocations>();
const folderPattern = /^\d{4}\/(0[1-9]|1[0-2])$/;
const validId = /^[a-zA-Z0-9-]{8,80}$/;

function utcMonth(entry: RecordTime) {
  const ms = Date.parse(entry.startedAt);
  if (!Number.isFinite(ms) || !validId.test(entry.id))
    throw new AppError('storage.journal');
  const month = new Date(ms).toISOString().slice(0, 7).replace('-', '/');
  if (!folderPattern.test(month)) throw new AppError('storage.journal');
  return month;
}
export function entryPath(entry: RecordTime, locations?: EntryLocations) {
  const month = utcMonth(entry);
  const prior =
    locations && Object.hasOwn(locations, entry.id)
      ? locations[entry.id]
      : undefined;
  if (
    prior &&
    (!folderPattern.test(prior.month) || !folderPattern.test(prior.folder))
  )
    throw new AppError('storage.journal');
  return (
    'entries/' +
    (prior?.month === month ? prior.folder : month) +
    '/' +
    entry.id +
    '.json'
  );
}

// Paths belong to the observed file tree, never to the portable entity.
// Only noncanonical locations need to be retained. Keep a legacy location
// until an explicit migration or a change to this ID's UTC start month.
export function observeEntryPath(
  locations: EntryLocations,
  path: string,
  entry: Entry,
) {
  const match = /^entries\/(\d{4}\/\d{2})\/([^/]+)\.json$/.exec(path);
  if (!match || !folderPattern.test(match[1]) || match[2] !== entry?.id)
    throw new AppError('storage.journal');
  const month = utcMonth(entry);
  if (match[1] !== month) locations[entry.id] = { month, folder: match[1] };
}
export function locateWorkspace(w: Workspace, locations: EntryLocations) {
  observed.set(w, locations);
  return w;
}
export function locationsOf(w: Workspace | null) {
  return w ? observed.get(w) : undefined;
}
export function retainedLocations(
  previous: Workspace | null,
  next: Workspace,
): EntryLocations {
  const locations = locationsOf(previous);
  if (
    !locations ||
    previous?.manifest.workspaceId !== next.manifest.workspaceId ||
    !Object.keys(locations).length
  )
    return {};
  const kept: EntryLocations = {};
  for (const e of next.entries) {
    const old = Object.hasOwn(locations, e.id) ? locations[e.id] : undefined;
    if (old && old.month === utcMonth(e)) kept[e.id] = old;
  }
  return kept;
}
