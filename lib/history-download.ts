import {
  runLocal,
  batches,
  MAX_READ_BYTES,
  BATCH_BYTES,
} from './sync-batches.ts';
import { workspaceFromRows, type Workspace } from './core.ts';
import type { GitFile } from './git-tree.ts';
import type { DownloadProgress } from './local-state.ts';
import type { EntryPages } from './entry-pages.ts';
import { readEntryDay } from './entry-path.ts';
import { getPlatform } from './platform/index.ts';

export type ReportDownload = (
  progress: DownloadProgress,
  recent?: Workspace,
  persist?: boolean,
) => Promise<void>;

function month(path: string) {
  return path.startsWith('entries/') ? path.slice(8, 15).replace('/', '-') : '';
}

// The data tree deliberately has no mutable timer index. Known running
// records from a resumed checkpoint can be surfaced before their old month.
function active(text: string) {
  try {
    const rows = JSON.parse(text);
    return (
      Array.isArray(rows) &&
      rows.some((entry) => entry.endedAt === null && !entry.deletedAt)
    );
  } catch {
    // Full schema validation is still mandatory before any merge.
    return false;
  }
}

export function recentFile() {
  const today = new Date(Date.now());
  const cutoff = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1),
  )
    .toISOString()
    .slice(0, 7);
  return (file: GitFile) => !month(file.path) || month(file.path) >= cutoff;
}

export async function prepareDownload(
  key: string,
  head: string,
  files: GitFile[],
  known: Map<string, string>,
  oid: (text: string) => Promise<string>,
  report: ReportDownload,
  sink?: EntryPages,
) {
  const first = recentFile();
  const primary = files.filter(first);
  if (sink)
    primary.sort(
      (a, b) =>
        Number(!!month(a.path)) - Number(!!month(b.path)) ||
        b.path.localeCompare(a.path),
    );
  const history = files
    .filter((file) => !first(file))
    .sort((a, b) => month(b.path).localeCompare(month(a.path)));
  const ordered = [...primary, ...history];
  const byId = new Map<string, GitFile[]>();
  const outstanding = new Map<string, number>();
  for (const file of ordered) {
    if (!byId.has(file.sha)) byId.set(file.sha, []);
    byId.get(file.sha)!.push(file);
    const at = month(file.path);
    if (at) outstanding.set(at, (outstanding.get(at) ?? 0) + 1);
  }
  const cache = getPlatform().syncCache;
  let needed = primary.length;
  let downloaded = 0,
    last = -1;
  let preview = false,
    newTimer = false;
  const recent: Record<string, string> = {};
  // Bound the live projection even if decades of data were backfilled into
  // a single recent month. Never publish half a day as a verified base.
  let previewBytes = 0;
  const previewLimit = 4 * BATCH_BYTES;
  function include(file: GitFile, text: string) {
    if (!sink || !month(file.path)) return true;
    const size = file.size ?? new TextEncoder().encode(text).length;
    if (previewBytes + size > previewLimit) return false;
    previewBytes += size;
    return true;
  }
  const account = (sha: string, text: string) => {
    for (const file of byId.get(sha) ?? []) {
      downloaded++;
      const at = month(file.path);
      if (at) {
        const remaining = outstanding.get(at)! - 1;
        if (remaining === 0) outstanding.delete(at);
        else outstanding.set(at, remaining);
      }
      if (first(file)) {
        needed--;
        if (include(file, text)) recent[file.path] = text;
      } else if (active(text) && include(file, text)) {
        recent[file.path] = text;
        newTimer = true;
      }
    }
  };
  // A staged day needs only a presence marker in the request inventory.
  // Drain verified resume pages here, before the next checkpoint is read.
  const consume = async (group: [string, string][], remember: boolean) => {
    const entries: import('./archive-backup.ts').Positioned[] = [];
    for (const [sha, text] of group) {
      account(sha, text);
      const paths = byId.get(sha)!;
      if (!sink) continue;
      for (const file of paths) {
        if (!month(file.path)) continue;
        for (const entry of readEntryDay(file.path, text)) {
          entries.push([sink.count + entries.length, entry]);
        }
      }
      if (remember && paths.every((p) => month(p.path))) known.set(sha, '');
    }
    if (entries.length) await sink!.append(entries);
  };
  for (const group of batches(known, (r) => r[1].length * 3)) {
    await consume(
      group.filter(([sha]) => byId.has(sha)),
      true,
    );
  }
  for await (const rows of cache.downloadPages(key)) {
    const verified = await Promise.all(
      rows.map(async (row) => {
        if (!Array.isArray(row) || row.length !== 2) return false;
        const [sha, text] = row;
        return (
          byId.has(sha) &&
          !known.has(sha) &&
          typeof text === 'string' &&
          new TextEncoder().encode(text).length <= MAX_READ_BYTES &&
          (await oid(text)) === sha
        );
      }),
    );
    const fresh: [string, string][] = [];
    for (const [i, row] of rows.entries()) {
      if (!verified[i] || known.has(row[0])) continue;
      known.set(row[0], row[1]);
      fresh.push(row);
    }
    await consume(fresh, true);
  }
  const total = ordered.length;
  let durable = true;
  const flush = async (batch: [string, string][], force = false) => {
    if (batch.length) {
      // If persistence is unavailable, a final atomic import is still safe.
      // Never advertise progress past a failed checkpoint.
      for (const rows of batches(batch, (r) => r[1].length * 3))
        if (!(await cache.stage(key, rows))) durable = false;
      if (!durable && !sink) return;
      await consume(batch, false);
    }
    if (!durable || downloaded === total) return;
    const prepare = !needed && (!preview || newTimer);
    // Store exact per-object checkpoints. UI progress can be coalesced to
    // avoid rewriting the application header for every six network reads.
    if (
      !prepare &&
      !force &&
      last >= 0 &&
      downloaded - last < Math.max(6, Math.ceil(total / 25))
    )
      return;
    const months = [...outstanding.keys()].sort();
    const snapshot = prepare
      ? await runLocal(workspaceFromRows(Object.entries(recent)))
      : null;
    if (snapshot) {
      preview = true;
      newTimer = false;
    }
    await report(
      {
        key,
        head,
        total,
        downloaded,
        ...(months.length ? { oldest: months[0], newest: months.at(-1) } : {}),
        ready: preview,
      },
      snapshot ?? undefined,
      prepare || force || last < 0,
    );
    last = downloaded;
  };
  return { ordered, first, flush };
}
