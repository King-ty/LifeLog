import {
  encodeDataFile,
  requireComplete,
  toFiles,
  type Entry,
  type Workspace,
} from './core.ts';
import { entryDays, entryPath } from './entry-path.ts';
import type { EntryChange } from './entry-upload.ts';

// File clients can be edited outside the app. Before publishing one ID,
// recheck the complete affected UTC months plus references against the
// confirmed version. Other months contribute only their recorded sizes.
// Private consistency metadata, never a Git object ID or authentication.
const prefix = 'file-months-v2:';
type Group = [files: number, bytes: number, mark: number, records: number];
type Groups = Map<string, Group>;
const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
function size(s: string) {
  return encoder
    ? encoder.encode(s).byteLength
    : encodeURIComponent(s).replace(/%[0-9A-F]{2}/g, 'x').length;
}
function mark(input: string, h = 2166136261) {
  for (let i = 0; i < input.length; i++)
    h = Math.imul(h ^ input.charCodeAt(i), 16777619);
  return h >>> 0;
}
function summarize(w: Workspace, entries: Entry[]) {
  const groups: Groups = new Map();
  const files = toFiles({ ...w, entries: [] });
  const values: Group = [0, 0, 2166136261, 0];
  groups.set('catalog', values);
  for (const path of Object.keys(files).sort()) add(values, path, files[path]);
  const days = entryDays(entries);
  for (const path of [...days.keys()].sort()) {
    const month = path.slice(8, 15),
      rows = days.get(path)!;
    const group: Group = groups.get(month) ?? [0, 0, 2166136261, 0];
    add(group, path, encodeDataFile(rows));
    group[3] += rows.length;
    groups.set(month, group);
  }
  return groups;
}
function add(group: Group, path: string, text: string) {
  group[0]++;
  group[1] += size(text);
  group[2] = mark(text, mark(path + '\n', group[2]));
}
function version(groups: Groups) {
  const body = JSON.stringify(
    [...groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return prefix + mark(body) + ':' + body;
}
// EntryPages yields complete days in ascending UTC order, sorted by ID.
export async function pagedFileVersion(
  w: Workspace,
  days: AsyncIterable<Entry[]>,
) {
  const groups = summarize(w, []);
  let last = '';
  for await (const rows of days) {
    const path = entryPath(rows[0]);
    if (path <= last) throw new Error('storage.entryDay');
    last = path;
    const month = path.slice(8, 15);
    const group: Group = groups.get(month) ?? [0, 0, 2166136261, 0];
    add(group, path, encodeDataFile(rows));
    group[3] += rows.length;
    groups.set(month, group);
  }
  return version(groups);
}

export function fileBaseVersion(w: Workspace) {
  requireComplete(w);
  return version(summarize(w, w.entries));
}
export function fileVersion(v: unknown): v is string {
  return typeof v === 'string' && v.startsWith(prefix);
}
function parse(v: string) {
  if (!fileVersion(v)) return null;
  try {
    const body = v.slice(v.indexOf(':', prefix.length) + 1);
    const groups: Groups = new Map(JSON.parse(body));
    if (!groups.has('catalog') || version(groups) !== v) return null;
    for (const [month, g] of groups) {
      if (
        (month !== 'catalog' && !/^\d{4}\/(0[1-9]|1[0-2])$/.test(month)) ||
        !Array.isArray(g) ||
        g.length !== 4 ||
        !g.every((k) => Number.isSafeInteger(k) && k >= 0) ||
        !g[0]
      )
        return null;
    }
    return groups;
  } catch {
    return null;
  }
}

// selected contains whole folders, including tombstones. Never pass a
// filtered display window here. A move from an unselected folder, a
// noncanonical file or a broken summary falls back to full verification.
export function nextFileVersion(
  v: string,
  selected: Workspace,
  rows: EntryChange[],
  folders: string[],
  count: number,
) {
  requireComplete(selected);
  const groups = parse(v);
  if (!groups) return null;
  const affected = new Set<string>();
  for (const { entry, original } of rows) {
    affected.add(entryPath(entry).slice(8, 15));
    if (original) affected.add(entryPath(original).slice(8, 15));
  }
  // A newly created folder can be missing on one side of a move. All
  // pre-existing months must be included in the on-disk selection.
  for (const folder of affected) if (!folders.includes(folder)) return null;
  const relevant = selected.entries.filter((e) =>
    affected.has(entryPath(e).slice(8, 15)),
  );
  const changed = new Set(rows.map((r) => r.entry.id));
  const prior = relevant.filter((e) => !changed.has(e.id));
  for (const row of rows) if (row.original) prior.push(row.original);
  const before = summarize(selected, prior);
  for (const name of ['catalog', ...affected]) {
    if (JSON.stringify(before.get(name)) !== JSON.stringify(groups.get(name)))
      return null;
  }
  const after = summarize(selected, relevant);
  for (const month of affected) {
    const group = after.get(month);
    if (group) groups.set(month, group);
    else groups.delete(month);
  }
  let files = 0,
    records = 0,
    bytes = 0;
  for (const [n, b, , rows] of groups.values()) {
    records += rows;
    files += n;
    bytes += b;
  }
  if (records !== count) return null;
  return { files, bytes, checksum: version(groups) };
}
