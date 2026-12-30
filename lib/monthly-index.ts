import { storedEntryValidator, type Entry } from './core.ts';
import { observeEntryPath, type EntryLocations } from './entry-path.ts';
import type { IndexProgress } from './entry-transaction.ts';
import { AppError } from './errors.ts';
import {
  emptyCatalog,
  indexEntry,
  monthCatalogs,
  parseFileCatalog,
  selectedWorkspace,
  validFolder,
  type FileCatalog,
} from './file-entries.ts';

type Files = Record<string, string>;
type Cached = { stamp: string; body?: string | null };
export type CatalogRead = Cached & {
  fresh?: boolean;
  repair?: { files: Files; months: Record<string, Cached> } | null;
};
type Request =
  | {
      operation: 'indexPage';
      args: { stamp: string; month: string; offset: number };
    }
  | {
      operation: 'index';
      args: { stamp: string; month: string; body: string };
    };
type Reply = { files: Files; more: boolean } | boolean | null;
const corrupt = () => new AppError('storage.journal');

// Shared by asynchronous hosts and synchronous background widgets. A null
// result means the caller must obtain a new guard before selecting any rows.
// A checkpoint is useful on restart, but never authorizes a partial view.
export function* fileIndex(
  current: CatalogRead,
  invalid: ReadonlySet<string>,
  progress?: (value: IndexProgress) => void,
): Generator<Request, FileCatalog | null, Reply> {
  const cached = current.body ? parseFileCatalog(current.body) : null;
  if (!current.repair) {
    if (cached && !invalid.size) return cached;
    if (current.body && !invalid.size) return null;
    throw corrupt();
  }
  const { files, months } = current.repair;
  const folders = Object.keys(months).sort().reverse();
  // A verified pre-sharding catalog already has everything needed to
  // populate monthly caches. Upgrading it must not open the entry files.
  const legacy =
    cached && Object.keys(cached.months).every((m) => Object.hasOwn(months, m))
      ? monthCatalogs(cached, folders)
      : {};
  const combined = emptyCatalog();
  const seen = new Set<string>();
  let validate = current.fresh
    ? storedEntryValidator(selectedWorkspace(files))
    : undefined;
  let recovering = false;
  for (const [done, month] of folders.entries()) {
    if (!validFolder(month)) throw corrupt();
    const { stamp, body } = months[month];
    const raw = invalid.has(month) ? null : body || legacy[month];
    let part = raw ? parseFileCatalog(raw) : null;
    let save = raw !== body;
    if (!part || Object.keys(part.months).some((name) => name !== month)) {
      save = true;
      recovering = true;
      progress?.({ done, total: folders.length });
      validate ??= storedEntryValidator(selectedWorkspace(files));
      part = emptyCatalog();
      for (;;) {
        const page = yield {
          operation: 'indexPage',
          args: { stamp, month, offset: part.count },
        };
        if (page === null) return null;
        if (
          typeof page !== 'object' ||
          typeof page.more !== 'boolean' ||
          !page.files
        )
          throw corrupt();
        const batch = Object.entries(page.files);
        if (page.more && !batch.length) throw corrupt();
        // Keep only interval exceptions and IDs across pages. Do not retain
        // a workspace or a list of raw record bodies from previous pages.
        const locations: EntryLocations = {};
        for (const [path, text] of batch) {
          if (path.slice(8, 15) !== month) throw corrupt();
          const entry: Entry = JSON.parse(text);
          observeEntryPath(locations, path, entry);
          validate(entry);
          if (seen.has(entry.id)) throw corrupt();
          seen.add(entry.id);
          indexEntry(part, entry, locations);
        }
        if (!page.more) break;
      }
    } else {
      for (const id of Object.keys(part.exceptions)) {
        if (seen.has(id)) throw corrupt();
        seen.add(id);
      }
    }
    if (part.count) combined.months[month] = part.count;
    combined.count += part.count;
    Object.assign(combined.exceptions, part.exceptions);
    if (save) {
      const saved = yield {
        operation: 'index',
        args: { stamp, month, body: JSON.stringify(part) },
      };
      if (saved !== true) return null;
    }
  }
  const saved = yield {
    operation: 'index',
    args: {
      stamp: current.stamp,
      month: '',
      body: JSON.stringify(combined),
    },
  };
  if (saved !== true) return null;
  if (recovering) progress?.({ done: folders.length, total: folders.length });
  return combined;
}

export async function readFileIndex(
  current: CatalogRead,
  invalid: ReadonlySet<string>,
  run: (request: Request) => Promise<Reply>,
  progress?: (value: IndexProgress) => void,
) {
  const plan = fileIndex(current, invalid, progress);
  let step = plan.next();
  while (!step.done) step = plan.next(await run(step.value));
  return step.value;
}
