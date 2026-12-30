import { storedEntryValidator } from './core.ts';
import { readEntryDay } from './entry-path.ts';
import type { IndexProgress } from './entry-transaction.ts';
import { AppError } from './errors.ts';
import {
  emptyCatalog,
  indexEntry,
  monthCatalogs,
  parseFileCatalog,
  parseMonth,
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
  const combined = emptyCatalog(false);
  const seen = new Set<string>();
  let validate = current.fresh
    ? storedEntryValidator(selectedWorkspace(files))
    : undefined;
  let recovering = false;
  for (const [done, month] of folders.entries()) {
    if (!validFolder(month)) throw corrupt();
    const { stamp, body } = months[month];
    const cachedPart =
      body && !invalid.has(month) ? parseMonth(body, month) : null;
    const part = cachedPart ?? emptyCatalog();
    if (!cachedPart) {
      recovering = true;
      progress?.({ done, total: folders.length });
      validate ??= storedEntryValidator(selectedWorkspace(files));
      let offset = 0;
      for (;;) {
        const page = yield {
          operation: 'indexPage',
          args: { stamp, month, offset },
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
        // Offsets count physical files. One day can contain any number of rows.
        offset += batch.length;
        for (const [path, text] of batch) {
          if (path.slice(8, 15) !== month) throw corrupt();
          for (const entry of readEntryDay(path, text)) {
            validate(entry);
            if (seen.has(entry.id)) throw corrupt();
            seen.add(entry.id);
            indexEntry(part, entry);
          }
        }
        if (!page.more) break;
      }
    } else {
      for (const rows of Object.values(cachedPart.members))
        for (const id of rows) {
          if (seen.has(id)) throw corrupt();
          seen.add(id);
        }
    }
    if (part.count) {
      combined.months[month] = part.count;
      combined.counts[month] = part.counts[month];
    }
    combined.count += part.count;
    Object.assign(combined.exceptions, part.exceptions);
    if (!cachedPart) {
      const saved = yield {
        operation: 'index',
        args: { stamp, month, body: monthCatalogs(part, [month])[month] },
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
