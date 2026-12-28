import {
  uid,
  validateEntry,
  validateWorkspace,
  type Entry,
  type Workspace,
} from '../core.ts';
import { AppError } from '../errors.ts';
import type { LocalState } from '../local-state.ts';

export const STORES = ['state', 'entries', 'pending'];
export function upgradeEntries(db: IDBDatabase) {
  if (!db.objectStoreNames.contains('state')) db.createObjectStore('state');
  const entries = db.createObjectStore('entries', { keyPath: 'entry.id' });
  entries.createIndex('byEnd', 'end');
  entries.createIndex('byMonth', 'months', { multiEntry: true });
  db.createObjectStore('pending');
}

export function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

const OPEN = Number.MAX_SAFE_INTEGER;
function month(ms: number) {
  const d = new Date(ms);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}
function indexed(entry: Entry, position: number) {
  const end = entry.endedAt
    ? Date.parse(entry.endedAt)
    : entry.deletedAt
      ? Date.parse(entry.startedAt) + 1
      : OPEN;
  const first = month(Date.parse(entry.startedAt));
  const last = end === OPEN ? Infinity : month(end - 1);
  // Very long spans use a single overflow key, even for untrusted imports.
  const months =
    last - first > 120
      ? ['long']
      : Array.from({ length: last - first + 1 }, (_, i) => first + i);
  return { entry, position, end, months };
}
type Row = ReturnType<typeof indexed>;
export type EntryQuery = { start: number; end: number };
export function intersects(e: Entry, { start, end }: EntryQuery) {
  return (
    !e.deletedAt &&
    Date.parse(e.startedAt) < end &&
    (!e.endedAt || Date.parse(e.endedAt) > start)
  );
}
async function intersectingRows(
  store: IDBObjectStore,
  range: EntryQuery,
): Promise<Row[]> {
  const { start, end } = range;
  if (
    !Number.isFinite(new Date(start).getTime()) ||
    !Number.isFinite(new Date(end).getTime()) ||
    end <= start
  )
    return [];
  const index = store.index('byMonth');
  const groups = await Promise.all([
    request<Row[]>(
      index.getAll(IDBKeyRange.bound(month(start), month(end - 1))),
    ),
    request<Row[]>(index.getAll('long')),
  ]);
  const result = new Map<string, Row>();
  for (const rows of groups)
    for (const row of rows)
      if (intersects(row.entry, range)) result.set(row.entry.id, row);
  return [...result.values()];
}
export async function rangeRows(store: IDBObjectStore, range: EntryQuery) {
  return ordered(await intersectingRows(store, range));
}
const ordered = (rows: Row[]) =>
  rows.sort((a, b) => a.position - b.position).map((r) => r.entry);
export type StorageVersion = { stamp: string; count: number; index: number };
type Header = Omit<
  LocalState,
  'workspace' | 'baseline' | 'flight' | 'joinBackups'
> & {
  storage: StorageVersion;
  hasFlight: boolean;
  hasBaseline: boolean;
  hasJoinBackups: boolean;
};
const CATALOG = 'catalog';
const INDEX_VERSION = 1;

export async function fullWorkspace(
  tx: IDBTransaction,
  version: StorageVersion,
) {
  const [catalog, rows] = await Promise.all([
    request<Workspace>(tx.objectStore('state').get(CATALOG)),
    request<Row[]>(tx.objectStore('entries').getAll()),
  ]);
  if (!catalog || rows.length !== version.count)
    throw new AppError('storage.journal');
  return { ...catalog, entries: ordered(rows) };
}
export function snapshotEntries(w: Workspace) {
  return new Map(
    w.entries.map((e, position) => [
      e.id,
      { position, body: JSON.stringify(e) },
    ]),
  );
}
export function saveFullWorkspace(
  tx: IDBTransaction,
  state: LocalState,
  before?: ReturnType<typeof snapshotEntries>,
) {
  const { entries, ...catalog } = state.workspace;
  tx.objectStore('state').put(catalog, CATALOG);
  const bodies = tx.objectStore('entries'),
    pending = tx.objectStore('pending');
  const stamp = uid();
  if (!before) {
    bodies.clear();
    pending.clear();
  }
  for (const [position, e] of entries.entries()) {
    const old = before?.get(e.id);
    if (!old || old.position !== position || old.body !== JSON.stringify(e)) {
      bodies.put(indexed(e, position));
      if (state.dirty && (!old || old.body !== JSON.stringify(e)))
        pending.put(stamp, ['entries', e.id]);
    }
    before?.delete(e.id);
  }
  if (before)
    for (const id of before.keys()) {
      bodies.delete(id);
      pending.delete(['entries', id]);
    }
  if (!state.dirty && !state.flight) pending.clear();
  return { stamp, count: entries.length, index: INDEX_VERSION };
}

// A view is usable only with the matching committed header. No entry payloads
// are entrusted to a caller for a subsequent write.
const views = new WeakMap<
  LocalState,
  { stamp: string; catalog: Omit<Workspace, 'entries'> }
>();
function freezeCatalog<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeCatalog(child);
    Object.freeze(value);
  }
  return value;
}
function view(
  header: Header,
  catalog: Omit<Workspace, 'entries'>,
  entries: Entry[],
  from: number,
) {
  const {
    storage,
    hasBaseline,
    hasFlight,
    hasJoinBackups: _hasJoinBackups,
    ...state
  } = header;
  const result: LocalState = {
    ...state,
    dirty: hasFlight || state.dirty || !hasBaseline,
    baseline: null,
    flight: null,
    workspace: {
      ...catalog,
      entries,
      entryWindow: { from, total: storage.count },
    },
  };
  views.set(result, { stamp: storage.stamp, catalog });
  return result;
}
export async function readView(tx: IDBTransaction, now: number) {
  const store = tx.objectStore('state');
  const header = await request<Header | undefined>(store.get('active'));
  if (!header?.storage || header.storage.index !== INDEX_VERSION) return null;
  const d = new Date(now);
  // Include time-zone offsets at the start of the preceding civil month.
  const from =
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) - 36 * 3600000;
  const bodies = tx.objectStore('entries');
  const [catalog, rows, count] = await Promise.all([
    request<Workspace>(store.get(CATALOG)),
    request<Row[]>(
      bodies.index('byEnd').getAll(IDBKeyRange.lowerBound(from, true)),
    ),
    request(bodies.count()),
  ]);
  if (!catalog || count !== header.storage.count)
    throw new AppError('storage.journal');
  const state = view(header, freezeCatalog(catalog), ordered(rows), from);
  for (const e of state.workspace.entries) validateEntry(e, state.workspace);
  return state;
}

// Rebuild derived keys from authoritative bodies. Abort leaves both the old
// rows and the outbox untouched, including when a quota limit is hit.
export async function rebuildEntries(tx: IDBTransaction) {
  const store = tx.objectStore('state');
  const header = await request<Header>(store.get('active'));
  if (!header?.storage) throw new AppError('storage.journal');
  const workspace = await fullWorkspace(tx, header.storage);
  validateWorkspace(workspace);
  const bodies = tx.objectStore('entries');
  for (const [position, entry] of workspace.entries.entries())
    bodies.put(indexed(entry, position));
  header.storage.index = INDEX_VERSION;
  header.storage.stamp = uid();
  store.put(header, 'active');
}
