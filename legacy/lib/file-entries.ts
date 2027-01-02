import { AppError } from '../../lib/errors.ts';
import type { Entry, Workspace } from '../../lib/core.ts';
import type { EntryScope } from '../../lib/entry-transaction.ts';
import { entryPath, utcDay } from './entry-path.ts';
type Exception = [
  folder: string,
  start: number,
  end: number | null,
  active: boolean,
];
export type FileCatalog = {
  version: 2;
  count: number;
  months: Record<string, number>;
  counts: Record<string, number[]>;
  exceptions: Record<string, Exception>;
};
export type FileSelection = {
  folders: string[];
  days?: string[];
  ids: string[];
  write?: boolean;
};
type Members = Record<string, string[]>;
const membership = new WeakMap<FileCatalog, Record<string, Members>>();
const dayOf = (entry: Entry) => entryPath(entry).slice(8, 18);
export function indexEntry(catalog: FileCatalog, entry: Entry) {
  indexEntryAt(catalog, entry, dayOf(entry));
}

// Reuse the exact day chosen by the serializer during a bulk write.
export function indexEntryAt(catalog: FileCatalog, entry: Entry, day: string) {
  const folder = day.slice(0, 7),
    date = day.slice(8);
  const counts = (catalog.counts[folder] ??= Array<number>(31).fill(0));
  counts[Number(date) - 1]++;
  catalog.months[folder] = (catalog.months[folder] || 0) + 1;
  catalog.count++;
  const start = Date.parse(entry.startedAt),
    end = entry.endedAt ? Date.parse(entry.endedAt) : null;
  if (
    end === null ||
    Math.floor(start / 86400000) !== Math.floor((end - 1) / 86400000)
  )
    catalog.exceptions[entry.id] = [
      folder,
      start,
      end,
      !entry.deletedAt && end === null,
    ];
  const index = membership.get(catalog);
  if (index) ((index[folder] ??= {})[date] ??= []).push(entry.id);
}

export function emptyCatalog(collectIds = true): FileCatalog {
  const index: FileCatalog = {
    version: 2,
    count: 0,
    months: {},
    counts: {},
    exceptions: {},
  };
  if (collectIds) membership.set(index, {});
  return index;
}

export function buildFileCatalog(workspace: Workspace): FileCatalog {
  if (workspace.entryWindow) throw new AppError('storage.incomplete');
  const result = emptyCatalog();
  for (const entry of workspace.entries) indexEntry(result, entry);
  return result;
}

export function selectFiles(
  catalog: FileCatalog,
  scope: EntryScope,
  known: Entry[] = [],
): FileSelection {
  const ids = new Set(scope.ids);
  const folders: string[] = [];
  const days = new Set<string>();
  if (ids.size)
    for (const entry of known) if (ids.delete(entry.id)) days.add(dayOf(entry));
  const range = scope.range;
  if (range) {
    const first = utcDay(range.start),
      last = utcDay(range.end - 1);
    for (const folder of Object.keys(catalog.months)) {
      if (folder < first.slice(0, 7) || folder > last.slice(0, 7)) continue;
      if (first <= folder + '/01' && last >= folder + '/31') {
        folders.push(folder);
        continue;
      }
      for (const [n, count] of catalog.counts[folder].entries()) {
        if (!count) continue;
        const day = folder + '/' + String(n + 1).padStart(2, '0');
        if (day >= first && day <= last) days.add(day);
      }
    }
  }
  for (const [id, [folder, start, end, active]] of Object.entries(
    catalog.exceptions,
  )) {
    if (
      ids.delete(id) ||
      (active && scope.running) ||
      (range &&
        start < range.end &&
        (end ?? (active ? Infinity : start + 1)) > range.start)
    )
      if (!folders.includes(folder)) days.add(utcDay(start));
  }
  // Replay IDs can have moved since the request was created. Resolve them
  // from the private monthly lists even if the UI has no matching row.
  for (const id of scope.probes || []) ids.add(id);
  return {
    folders: folders.sort(),
    days: [...days].sort(),
    ids: [...ids].sort(),
  };
}
