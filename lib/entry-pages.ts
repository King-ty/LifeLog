import { storedEntryValidator, type Entry, type Workspace } from './core.ts';
import { entryPath } from './entry-path.ts';
import { AppError } from './errors.ts';
import { batches, initialWindow, adjustedWindow } from './sync-batches.ts';
import type { Positioned } from './archive-backup.ts';

// The caller owns the lifetime of this temporary store. Its transaction-bound
// reader lets an installer drain pages without an await outside the transaction.
export type PageIO = {
  put(index: number, text: string): Promise<void>;
  get(index: number): Promise<string>;
};
export type PageReader = Pick<PageIO, 'get'>;
const invalid = () => new AppError('file.backupInvalid');

// Same local consistency check as the Web merge base. The archive digest or
// provider object ID is verified before staging. Do not trust a missing page.
function mark(text: string) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++)
    value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value >>> 0;
}

export class EntryPages {
  readonly io: PageIO;
  readonly ids = new Map<string, number>();
  private positions = new Set<number>();
  private lastPosition = -1;
  private marks: number[] = [];
  private limit = initialWindow();
  private sealed = false;
  constructor(io: PageIO) {
    this.io = io;
  }
  get count() {
    return this.ids.size;
  }
  get length() {
    return this.marks.length;
  }
  async append(rows: Positioned[]) {
    if (this.sealed) throw invalid();
    for (const page of batches(
      rows,
      (row) => JSON.stringify(row).length * 3,
      this.limit,
    )) {
      const started = performance.now();
      const index = this.length;
      for (const [position, entry] of page) {
        if (
          !entry ||
          typeof entry.id !== 'string' ||
          this.ids.has(entry.id) ||
          !Number.isSafeInteger(position) ||
          position < 0 ||
          this.positions.has(position)
        )
          throw invalid();
        this.positions.add(position);
        this.lastPosition = Math.max(position, this.lastPosition);
        this.ids.set(entry.id, index);
      }
      const text = JSON.stringify(page);
      this.marks.push(mark(text));
      this.limit = adjustedWindow(
        this.limit,
        page.length,
        performance.now() - started,
      );
      await this.io.put(index, text);
    }
  }
  async load(
    index: number,
    reader: PageReader = this.io,
  ): Promise<Positioned[]> {
    const text = await reader.get(index);
    if (typeof text !== 'string' || this.marks[index] !== mark(text))
      throw new AppError('storage.journal');
    return JSON.parse(text);
  }
  async *pages(reader: PageReader = this.io) {
    for (let i = 0; i < this.length; i++) yield await this.load(i, reader);
  }
  async validate(catalog: Workspace, signal?: AbortSignal) {
    if (this.lastPosition + 1 !== this.count || catalog.entries.length)
      throw invalid();
    this.sealed = true;
    this.positions.clear();
    const validate = storedEntryValidator(catalog);
    const features = catalog.manifest.requiredFeatures;
    for await (const page of this.pages()) {
      signal?.throwIfAborted();
      for (const [, e] of page) {
        if (
          (e.habitId && !features.includes('habits-v1')) ||
          (e.projectId && !features.includes('projects-v1'))
        )
          throw invalid();
        validate(e);
      }
    }
  }
  // Fetch only the rows that can affect the current review or merge page.
  async select(ids: Iterable<string>, reader: PageReader = this.io) {
    const wanted = new Set(ids);
    const indexes = new Set<number>();
    for (const id of wanted) {
      const index = this.ids.get(id);
      if (index !== undefined) indexes.add(index);
    }
    const result = new Map<string, Entry>();
    for (const i of indexes) {
      for (const [, e] of await this.load(i, reader))
        if (wanted.has(e.id)) result.set(e.id, e);
    }
    return result;
  }
  // A single UTC day is the atomic JSON unit. Keep page numbers, never a
  // second serialized copy of the history, while deriving the base checksum.
  async *days() {
    const days = new Map<string, number[]>();
    for (let i = 0; i < this.length; i++) {
      for (const [, e] of await this.load(i)) {
        const key = entryPath(e);
        const indexes = days.get(key);
        if (!indexes) days.set(key, [i]);
        else if (indexes.at(-1) !== i) indexes.push(i);
      }
    }
    let last = -1;
    const buckets = new Map<string, Entry[]>();
    for (const key of [...days.keys()].sort()) {
      const indexes = days.get(key)!;
      const entries: Entry[] = [];
      for (const i of indexes) {
        if (i !== last) {
          buckets.clear();
          for (const [, e] of await this.load(i)) {
            const day = entryPath(e);
            const list = buckets.get(day);
            if (list) list.push(e);
            else buckets.set(day, [e]);
          }
          last = i;
        }
        for (const e of buckets.get(key) ?? []) entries.push(e);
      }
      entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      yield entries;
    }
  }
}
