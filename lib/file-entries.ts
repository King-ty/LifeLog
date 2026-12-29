import { originalChanges, rememberOriginals } from './merge-base.ts';
import {
  clone,
  fromFiles,
  toFiles,
  validateWorkspace,
  type Entry,
  type Workspace,
} from './core.ts';
import {
  entryPath,
  locationsOf,
  retainedLocations,
  type EntryLocations,
} from './entry-path.ts';
import { sameContent } from './content-equal.ts';
import { AppError } from './errors.ts';
import type { EntryScope } from './entry-transaction.ts';

/**
 * Derived, private and disposable. Normal entries cost one counter per physical
 * month. Exceptions carry only interval keys, never descriptions or tags.
 * Both file clients use the same planner and the same guarded journal delta.
 */
type Exception = [
  folder: string,
  start: number,
  end: number | null,
  active: boolean,
];
export type FileCatalog = {
  version: 1;
  count: number;
  months: Record<string, number>;
  exceptions: Record<string, Exception>;
};
export type FileSelection = {
  folders: string[];
  ids: string[];
};
const month = (time: number) =>
  new Date(time).toISOString().slice(0, 7).replace('-', '/');
const folderOf = (entry: Entry, locations?: EntryLocations) =>
  entryPath(entry, locations).slice(8, 15);
const own = (value: object, key: string) => Object.hasOwn(value, key);
const validFolder = (value: string) => /^\d{4}\/(0[1-9]|1[012])$/.test(value);
const validId = (id: string) => /^[A-Za-z0-9-]{8,80}$/.test(id);
const changed = () => new AppError('entryEdit.changed');

function indexEntry(
  catalog: FileCatalog,
  entry: Entry,
  locations?: EntryLocations,
) {
  const folder = folderOf(entry, locations);
  catalog.months[folder] = (catalog.months[folder] || 0) + 1;
  catalog.count++;
  const start = Date.parse(entry.startedAt),
    end = entry.endedAt ? Date.parse(entry.endedAt) : null;
  if (end === null || month(start) !== folder || month(end - 1) !== folder)
    catalog.exceptions[entry.id] = [
      folder,
      start,
      end,
      !entry.deletedAt && end === null,
    ];
}

export function buildFileCatalog(workspace: Workspace): FileCatalog {
  if (workspace.entryWindow) throw new AppError('storage.incomplete');
  const result: FileCatalog = {
    version: 1,
    count: 0,
    months: {},
    exceptions: {},
  };
  for (const entry of workspace.entries)
    indexEntry(result, entry, locationsOf(workspace));
  return result;
}

export function parseFileCatalog(body: string): FileCatalog | null {
  try {
    const value: FileCatalog = JSON.parse(body);
    if (
      value?.version !== 1 ||
      !Number.isSafeInteger(value.count) ||
      !value.months ||
      Array.isArray(value.months) ||
      typeof value.months !== 'object' ||
      !value.exceptions ||
      Array.isArray(value.exceptions) ||
      typeof value.exceptions !== 'object'
    )
      return null;
    let count = 0;
    for (const [folder, n] of Object.entries(value.months)) {
      if (!validFolder(folder) || !Number.isSafeInteger(n) || n <= 0)
        return null;
      count += n;
    }
    if (count !== value.count) return null;
    for (const [id, row] of Object.entries(value.exceptions)) {
      if (!validId(id) || !Array.isArray(row) || row.length !== 4) return null;
      const [folder, start, end, active] = row;
      if (
        !own(value.months, folder) ||
        !Number.isFinite(start) ||
        (end !== null && (!Number.isFinite(end) || end <= start)) ||
        typeof active !== 'boolean' ||
        (active && end !== null)
      )
        return null;
    }
    return value;
  } catch {
    return null;
  }
}

export function selectFiles(
  catalog: FileCatalog,
  scope: EntryScope,
): FileSelection {
  const ids = new Set([...(scope.ids || []), ...(scope.probes || [])]);
  const range = scope.range;
  const folders: string[] = [];
  if (range) {
    const first = month(range.start),
      last = month(range.end - 1);
    for (const folder of Object.keys(catalog.months))
      if (folder >= first && folder <= last) folders.push(folder);
  }
  for (const [id, [folder, start, end, active]] of Object.entries(
    catalog.exceptions,
  )) {
    // A complete month already contains its running and crossing rows.
    // Explicit ID probes above still check for collisions in other folders.
    if (folders.includes(folder)) continue;
    if (
      (active && scope.running) ||
      (range &&
        start < range.end &&
        (end ?? (active ? Infinity : start + 1)) > range.start)
    )
      ids.add(id);
  }
  return { folders: folders.sort(), ids: [...ids].sort() };
}

export function recentEntryRange(now: number, todayFirst = false) {
  const d = new Date(now);
  return {
    // A short February plus the first day of March can be shorter than
    // the rolling 30 days used by local activity suggestions.
    // Before the catalog reveals the display zone, bound the first paint
    // to one local day with room for DST, skew and an adjacent record.
    start: todayFirst
      ? now - 36 * 3600000
      : Math.min(
          Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) - 36 * 3600000,
          now - 30 * 86400000,
        ),
    end: Date.UTC(9999, 11, 31, 23, 59, 59, 999),
  };
}

/** A selected file can have been edited in place by another program without
 * changing the enclosing directory. Never write through a stale selection. */
export function selectionAgrees(
  catalog: FileCatalog,
  selection: FileSelection,
  workspace: Workspace,
) {
  const rows = buildFileCatalog(workspace);
  for (const folder of selection.folders)
    if ((rows.months[folder] ?? 0) !== (catalog.months[folder] ?? 0))
      return false;
  const present = new Set(workspace.entries.map((e) => e.id));
  for (const id of selection.ids)
    if (own(catalog.exceptions, id) && !present.has(id)) return false;
  for (const id of present)
    if (!sameContent(catalog.exceptions[id], rows.exceptions[id])) return false;
  return true;
}

export function selectedWorkspace(files: Record<string, string>) {
  const workspace = fromFiles(files);
  if (!workspace) throw new AppError('storage.journal');
  return workspace;
}

export function entryPatch(
  catalog: FileCatalog,
  previous: Workspace,
  next: Workspace,
) {
  validateWorkspace(next);
  if (previous.manifest.workspaceId !== next.manifest.workspaceId)
    throw changed();
  const oldRows = new Map(previous.entries.map((e) => [e.id, e]));
  const beforeLocations = locationsOf(previous);
  const afterLocations = retainedLocations(previous, next);
  const index = clone(catalog);
  const changedIds: string[] = [];
  for (const entry of next.entries) {
    const old = oldRows.get(entry.id);
    oldRows.delete(entry.id);
    if (old && sameContent(old, entry)) continue;
    if (old) {
      const folder = folderOf(old, beforeLocations);
      if (!index.months[folder]) throw changed();
      if (--index.months[folder] === 0) delete index.months[folder];
      index.count--;
      delete index.exceptions[old.id];
    }
    changedIds.push(entry.id);
    indexEntry(index, entry, afterLocations);
  }
  // Entry deletion is a tombstone. Only a move may retire a physical path.
  if (oldRows.size) throw changed();
  const before = toFiles(previous, beforeLocations);
  const after = toFiles(next, afterLocations);
  const files: Record<string, string> = {};
  let modified = false;
  for (const [path, text] of Object.entries(after)) {
    const differs = before[path] !== text;
    if (differs) modified = true;
    if (differs || path === 'manifest.json' || path === 'preferences.json')
      files[path] = text;
  }
  const removed = Object.keys(before).filter((p) => !own(after, p));
  if (removed.some((p) => !p.startsWith('entries/'))) throw changed();
  return {
    files,
    removed,
    catalog: index,
    changedIds,
    originals: originalChanges(next, previous),
    modified: modified || !!removed.length,
  };
}

export function stageEntryChanges(
  meta: {
    revision: number;
    localRevision?: number;
    baseline?: unknown;
    pendingEntries?: Record<string, number>;
    dirty?: boolean;
  },
  patch: ReturnType<typeof entryPatch>,
  deferSync = false,
) {
  meta.revision++;
  if (!patch.modified) return;
  meta.dirty = true;
  rememberOriginals(meta.baseline, patch.originals);
  if (!deferSync) meta.localRevision = (meta.localRevision || 0) + 1;
  const pending = (meta.pendingEntries ??= {});
  for (const id of patch.changedIds) pending[id] = meta.revision;
}
