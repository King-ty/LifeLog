import { calendarEngine, calendarNumber } from './calendar-engine.ts';
import { originalChanges, rememberOriginals } from './merge-base.ts';
import {
  clone,
  fromFiles,
  toFiles,
  validateWorkspace,
  type Entry,
  type Workspace,
} from './core.ts';
import { entryPath, utcDay } from './entry-path.ts';
import { sameContent } from './content-equal.ts';
import { AppError } from './errors.ts';
import { dataPath } from './git-tree.ts';
import type { EntryScope } from './entry-transaction.ts';

/**
 * The hot, disposable index has small day counters and the intervals that
 * can affect other days. ID lists live only in the private month shards.
 * Neither the index nor a record's physical address belongs in Git.
 */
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
type Month = FileCatalog & { members: Members };
const membership = new WeakMap<FileCatalog, Record<string, Members>>();
const own = (value: object, key: string) => Object.hasOwn(value, key);
export const validFolder = (value: string) =>
  /^\d{4}\/(0[1-9]|1[012])$/.test(value);
const validId = (id: string) =>
  typeof id === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(id);
const changed = () => new AppError('entryEdit.changed');
const dayOf = (entry: Entry) => entryPath(entry).slice(8, 18);
const byDay = (c: FileCatalog, day: string) =>
  c.counts[day.slice(0, 7)]?.[Number(day.slice(8)) - 1] ?? 0;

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
  const kind =
    calendarEngine()?.index(start, end ?? Infinity, !!entry.deletedAt) ??
    (end === null
      ? entry.deletedAt
        ? 1
        : 2
      : Number(
          Math.floor(start / 86400000) !== Math.floor((end - 1) / 86400000),
        ));
  if (kind) catalog.exceptions[entry.id] = [folder, start, end, kind === 2];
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

export function parseFileCatalog(body: string): FileCatalog | null {
  try {
    const value: FileCatalog = JSON.parse(body);
    if (
      value?.version !== 2 ||
      !Number.isSafeInteger(value.count) ||
      [value.months, value.counts, value.exceptions].some(
        (v) => !v || Array.isArray(v) || typeof v !== 'object',
      ) ||
      Object.keys(value.months).length !== Object.keys(value.counts).length
    )
      return null;
    let count = 0;
    for (const [folder, n] of Object.entries(value.months)) {
      const days = value.counts[folder];
      if (
        !validFolder(folder) ||
        !Number.isSafeInteger(n) ||
        n <= 0 ||
        !Array.isArray(days) ||
        days.length !== 31 ||
        days.some((d) => !Number.isSafeInteger(d) || d < 0) ||
        days.reduce((a, b) => a + b, 0) !== n
      )
        return null;
      count += n;
    }
    if (count !== value.count) return null;
    const remaining = { ...value.months };
    for (const [id, row] of Object.entries(value.exceptions)) {
      if (!validId(id) || !Array.isArray(row) || row.length !== 4) return null;
      const [folder, start, end, active] = row;
      if (
        typeof folder !== 'string' ||
        !own(remaining, folder) ||
        --remaining[folder] < 0 ||
        !Number.isFinite(start) ||
        utcDay(start).slice(0, 7) !== folder ||
        !byDay(value, utcDay(start)) ||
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

export function parseMonth(body: string, month: string): Month | null {
  const part = parseFileCatalog(body) as Month | null;
  if (
    !part ||
    !part.members ||
    typeof part.members !== 'object' ||
    Array.isArray(part.members) ||
    Object.keys(part.months).some((folder) => folder !== month)
  )
    return null;
  const ids = new Set<string>();
  for (const [date, rows] of Object.entries(part.members)) {
    if (
      !/^(0[1-9]|[12]\d|3[01])$/.test(date) ||
      !Array.isArray(rows) ||
      !rows.length ||
      rows.length !== byDay(part, month + '/' + date)
    )
      return null;
    for (const id of rows) {
      if (!validId(id) || ids.has(id)) return null;
      ids.add(id);
    }
  }
  if (
    ids.size !== part.count ||
    Object.keys(part.exceptions).some((id) => !ids.has(id))
  )
    return null;
  return part;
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
  const engine = calendarEngine();
  const range = scope.range;
  if (range) {
    const first = utcDay(range.start),
      last = utcDay(range.end - 1);
    const firstCode = calendarNumber(first),
      lastCode = calendarNumber(last);
    for (const folder of Object.keys(catalog.months)) {
      if (folder < first.slice(0, 7) || folder > last.slice(0, 7)) continue;
      const mask = engine?.month(calendarNumber(folder), firstCode, lastCode);
      if (mask === 0) continue;
      if (
        mask !== undefined
          ? mask === -1
          : first <= folder + '/01' && last >= folder + '/31'
      ) {
        folders.push(folder);
        continue;
      }
      for (const [n, count] of catalog.counts[folder].entries()) {
        if (!count) continue;
        const day = folder + '/' + String(n + 1).padStart(2, '0');
        if (mask !== undefined ? mask & (1 << n) : day >= first && day <= last)
          days.add(day);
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
        (engine?.overlaps(
          start,
          end ?? Infinity,
          active,
          range.start,
          range.end,
        ) ??
          (start < range.end &&
            (end ?? (active ? Infinity : start + 1)) > range.start)))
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

/** A selected file can have been edited in place without changing the
 * enclosing directory. Never write through an incomplete day. */
export function mismatchedMonths(
  catalog: FileCatalog,
  selection: FileSelection,
  workspace: Workspace,
) {
  const rows = buildFileCatalog(workspace);
  const invalid = new Set<string>();
  const folders = new Set(selection.folders);
  for (const folder of folders)
    if (!sameContent(rows.counts[folder], catalog.counts[folder]))
      invalid.add(folder);
  const days = new Set(selection.days);
  for (const entry of workspace.entries) days.add(dayOf(entry));
  for (const day of days)
    if (byDay(rows, day) !== byDay(catalog, day)) invalid.add(day.slice(0, 7));
  const selected = new Set(selection.ids);
  for (const [id, [folder, start]] of Object.entries(catalog.exceptions))
    if (
      (selected.has(id) || folders.has(folder) || days.has(utcDay(start))) &&
      !own(rows.exceptions, id)
    )
      invalid.add(folder);
  for (const entry of workspace.entries) {
    const prior = own(catalog.exceptions, entry.id)
      ? catalog.exceptions[entry.id]
      : undefined;
    const current = own(rows.exceptions, entry.id)
      ? rows.exceptions[entry.id]
      : undefined;
    if (sameContent(prior, current)) continue;
    if (prior) invalid.add(prior[0]);
    invalid.add(dayOf(entry).slice(0, 7));
  }
  return invalid;
}

export function selectionAgrees(
  catalog: FileCatalog,
  selection: FileSelection,
  workspace: Workspace,
) {
  return mismatchedMonths(catalog, selection, workspace).size === 0;
}

// Monthly ID lists are never part of the global JSON or a portable backup.
// If a cache disappeared between reads, don't checkpoint a partial list.
export function monthCatalogs(catalog: FileCatalog, months: Iterable<string>) {
  const parts: Record<string, Month> = {};
  const members = membership.get(catalog);
  for (const month of months) {
    if (!validFolder(month)) throw new AppError('storage.journal');
    const part: Month = {
      ...emptyCatalog(false),
      members: members?.[month] ?? {},
    };
    const count = catalog.months[month] ?? 0;
    let n = 0;
    for (const rows of Object.values(part.members)) {
      n += rows.length;
      rows.sort();
    }
    if (n !== count) continue;
    if (count) {
      part.count = part.months[month] = count;
      part.counts[month] = catalog.counts[month];
    }
    parts[month] = part;
  }
  for (const [id, row] of Object.entries(catalog.exceptions)) {
    if (own(parts, row[0])) parts[row[0]].exceptions[id] = row;
  }
  return Object.fromEntries(
    Object.entries(parts).map(([k, v]) => [k, JSON.stringify(v)]),
  );
}

export function selectedWorkspace(files: Record<string, string>) {
  const workspace = fromFiles(files);
  if (!workspace) throw new AppError('storage.journal');
  return workspace;
}

// The callback may choose a different date after reading the old record.
// Extend the same guarded selection once, without invoking the callback twice.
export function includeDestinations(
  selection: FileSelection,
  catalog: FileCatalog,
  previous: Workspace,
  next: Workspace,
) {
  const loaded = new Set(previous.entries.map(dayOf));
  const requested = new Set(selection.days);
  const more = new Set<string>();
  for (const entry of next.entries) {
    const day = dayOf(entry),
      month = day.slice(0, 7);
    if (
      catalog.months[month] &&
      !selection.folders.includes(month) &&
      !loaded.has(day) &&
      !requested.has(day)
    )
      more.add(day);
  }
  return more.size
    ? { ...selection, days: [...requested, ...more].sort() }
    : null;
}

export function includeSiblings(
  before: Record<string, string>,
  after: Record<string, string>,
  next: Workspace,
  expanded: Workspace,
) {
  for (const [path, text] of Object.entries(before))
    if (text !== after[path]) throw changed();
  for (const e of expanded.entries)
    if (!own(before, entryPath(e))) next.entries.push(e);
}

export function entryPatch(
  catalog: FileCatalog,
  previous: Workspace,
  next: Workspace,
  shards?: unknown,
) {
  validateWorkspace(next);
  if (previous.manifest.workspaceId !== next.manifest.workspaceId)
    throw changed();
  const oldRows = new Map(previous.entries.map((e) => [e.id, e]));
  const index = clone(catalog);
  const changedIds: string[] = [];
  for (const entry of next.entries) {
    const old = oldRows.get(entry.id);
    oldRows.delete(entry.id);
    if (old && sameContent(old, entry)) continue;
    if (old) {
      const day = dayOf(old),
        folder = day.slice(0, 7);
      if (!byDay(index, day)) throw changed();
      index.counts[folder][Number(day.slice(8)) - 1]--;
      if (--index.months[folder] === 0) {
        delete index.months[folder];
        delete index.counts[folder];
      }
      index.count--;
      delete index.exceptions[old.id];
    }
    changedIds.push(entry.id);
    indexEntry(index, entry);
  }
  // Entry deletion is a tombstone. Only a move may retire a physical path.
  if (oldRows.size) throw changed();
  // Gather counts and month membership in the same pass that encodes the
  // selected days. Neither a partial record nor a missing sibling can be saved.
  const prior = new Map<string, number>();
  const members: Record<string, Members> = {};
  const before = toFiles(previous, (_, path) =>
    prior.set(path, (prior.get(path) ?? 0) + 1),
  );
  const after = toFiles(next, (entry, path) => {
    const month = (members[path.slice(8, 15)] ??= {});
    (month[path.slice(16, 18)] ??= []).push(entry.id);
  });
  const files: Record<string, string> = {};
  let modified = false;
  for (const [path, text] of Object.entries(after)) {
    const differs = before[path] !== text;
    if (differs) modified = true;
    if (differs || path === 'manifest.json' || path === 'preferences.json')
      files[path] = text;
  }
  const removed = Object.keys(before).filter((p) => !own(after, p));
  if (
    removed.some(
      (p) =>
        p === 'manifest.json' ||
        p === 'preferences.json' ||
        (!p.startsWith('entries/') && !dataPath(p)),
    )
  )
    throw changed();
  const touched = Object.keys(files)
    .concat(removed)
    .filter((path) => path.startsWith('entries/'));
  const months = new Set(touched.map((path) => path.slice(8, 15)));
  const addresses: Record<string, Members> = {};
  for (const month of months) {
    const raw = (shards as Record<string, unknown> | undefined)?.[month];
    const cached =
      typeof raw === 'string' ? parseMonth(raw, month)?.members : undefined;
    addresses[month] = { ...(cached ?? membership.get(catalog)?.[month]) };
  }
  for (const path of touched) {
    const day = path.slice(8, 18);
    if (byDay(catalog, day) !== (prior.get(path) ?? 0)) throw changed();
    delete addresses[day.slice(0, 7)][day.slice(8)];
  }
  // Include unchanged selected dates too, in case a complete month was read
  // without a checkpoint. Only modified months are persisted.
  for (const month of months) Object.assign(addresses[month], members[month]);
  membership.set(index, addresses);
  const parts = monthCatalogs(index, months);
  membership.delete(index);
  return {
    files,
    removed,
    catalog: index,
    monthCatalogs: parts,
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
