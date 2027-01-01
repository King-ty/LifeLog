import { localChecksum as mark } from './local-checksum.ts';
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

// Verify the old contents of one complete UTC month at a time. The
// caller keeps the file guard across reads and rechecks each page's digest
// under the write lock. Other months contribute only their cached totals.
export function fileMonthUpdate(v: string) {
  const groups = parse(v);
  if (!groups) return null;
  const seen = new Set<string>();
  return {
    replace(month: string, w: Workspace, previous: Entry[], current: Entry[]) {
      if (seen.has(month)) return false;
      const before = summarize(w, previous);
      for (const name of ['catalog', month]) {
        if (
          JSON.stringify(before.get(name)) !== JSON.stringify(groups.get(name))
        )
          return false;
      }
      seen.add(month);
      const after = summarize(w, current).get(month);
      if (after) groups.set(month, after);
      else groups.delete(month);
      return true;
    },
    finish(count: number) {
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
    },
  };
}

// selected contains whole folders, including tombstones. Never pass a
// filtered display window here.
export function nextFileVersion(
  v: string,
  selected: Workspace,
  rows: EntryChange[],
  folders: string[],
  count: number,
) {
  requireComplete(selected);
  const update = fileMonthUpdate(v);
  if (!update) return null;
  const affected = new Set<string>();
  const originals = new Map<string, Entry[]>();
  const changed = new Set(rows.map((r) => r.entry.id));
  for (const { entry, original } of rows) {
    affected.add(entryPath(entry).slice(8, 15));
    if (original) {
      const month = entryPath(original).slice(8, 15);
      affected.add(month);
      const prior = originals.get(month) ?? [];
      prior.push(original);
      originals.set(month, prior);
    }
  }
  const groups = new Map<string, Entry[]>();
  for (const entry of selected.entries) {
    const month = entryPath(entry).slice(8, 15);
    const entries = groups.get(month) ?? [];
    entries.push(entry);
    groups.set(month, entries);
  }
  for (const month of affected) {
    if (!folders.includes(month)) return null;
    const current = groups.get(month) ?? [];
    const before = current
      .filter((e) => !changed.has(e.id))
      .concat(originals.get(month) ?? []);
    if (!update.replace(month, selected, before, current)) return null;
  }
  return update.finish(count);
}
