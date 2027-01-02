import type { StateEdit } from '../entry-transaction.ts';
import { initialWindow, BATCH_BYTES } from '../sync-batches.ts';
import { originalMark } from './web-base-version.ts';
import { preserveBase } from './web-base.ts';
import type { Originals } from '../merge-base.ts';
import {
  clone,
  uid,
  validateEntry,
  storedEntryValidator,
  validateStoredEntry,
  validateWorkspace,
  type Entry,
  type Workspace,
} from '../core.ts';
import { entryPath } from '../entry-path.ts';
import { recentEntryRange } from '../file-entries.ts';
import { AppError } from '../errors.ts';
import type { LocalState } from '../local-state.ts';
import { sameContent } from '../content-equal.ts';

export const STORES = ['state', 'entries', 'pending'];
export function upgradeEntries(
  db: IDBDatabase,
  upgrade: IDBTransaction | null,
) {
  if (db.objectStoreNames.contains('entries')) {
    // Existing logical IndexedDB records have no physical file paths. Build
    // the new derived key in the version transaction, including tombstones.
    if (!upgrade) throw new AppError('storage.open');
    const entries = upgrade.objectStore('entries');
    entries.createIndex('byDay', 'day');
    const request = entries.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const row = cursor.value;
      cursor.update({ ...row, day: entryPath(row.entry) });
      cursor.continue();
    };
    return;
  }
  if (!db.objectStoreNames.contains('state')) db.createObjectStore('state');
  const entries = db.createObjectStore('entries', { keyPath: 'entry.id' });
  entries.createIndex('byEnd', 'end');
  entries.createIndex('byDay', 'day');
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
export function indexed(entry: Entry, position: number) {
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
  return { entry, position, end, months, day: entryPath(entry) };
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
export type StorageVersion = {
  stamp: string;
  count: number;
  index: number;
  receiptRevision?: number;
};
// Only a receipt can advance the workspace revision without changing the
// data stamp. Such an acknowledgement must not cancel an already queued
// keystroke or history page. Any content write invalidates the old stamp.
function matches(header: Header | undefined, stamp: string, revision: number) {
  return (
    header?.storage?.stamp === stamp &&
    (header.revision === revision ||
      (header.storage.receiptRevision === header.revision &&
        header.revision === revision + 1))
  );
}
export type Header = Omit<
  LocalState,
  'workspace' | 'baseline' | 'flight' | 'joinBackups'
> & {
  storage: StorageVersion;
  uploadCheckpoint?: {
    batchId: string;
    progress: import('../github-upload.ts').UploadProgress;
  };
  hasFlight: boolean;
  hasBaseline: boolean;
  sparseBase?: boolean;
  hasJoinBackups: boolean;
};
const CATALOG = 'catalog';
const INDEX_VERSION = 1;

export async function fullWorkspace(
  tx: IDBTransaction,
  version: StorageVersion,
) {
  const catalog = await request<Workspace>(
    tx.objectStore('state').get(CATALOG),
  );
  if (!catalog) throw new AppError('storage.journal');
  // Keep the single readonly snapshot while bounding individual IndexedDB
  // replies. Ordering is explicit and independent of the ID index.
  const entries: Entry[] = [];
  let after: string | undefined;
  let count = 0;
  const limit = initialWindow();
  while (true) {
    const rows: Row[] = await request<Row[]>(
      tx
        .objectStore('entries')
        .getAll(after ? IDBKeyRange.lowerBound(after, true) : undefined, limit),
    );
    for (const row of rows) {
      if (
        !Number.isSafeInteger(row.position) ||
        row.position < 0 ||
        row.position >= version.count ||
        entries[row.position]
      )
        throw new AppError('storage.journal');
      entries[row.position] = row.entry;
      count++;
    }
    if (rows.length < limit) break;
    after = rows[rows.length - 1].entry.id;
  }
  if (count !== version.count) throw new AppError('storage.journal');
  return { ...catalog, entries };
}
export function snapshotEntries(w: Workspace) {
  return new Map(
    w.entries.map((e, position) => [
      e.id,
      { position, body: JSON.stringify(e) },
    ]),
  );
}
export async function saveFullWorkspace(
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
  const limit = initialWindow();
  let outstanding = 0,
    bytes = 0;
  for (const [position, e] of entries.entries()) {
    const old = before?.get(e.id);
    const body = JSON.stringify(e);
    if (!old || old.position !== position || old.body !== body) {
      const saved = bodies.put(indexed(e, position));
      if (state.dirty && (!old || old.body !== body))
        pending.put(stamp, ['entries', e.id]);
      // Drain the queue inside this same atomic transaction.
      bytes += body.length * 3;
      if (++outstanding >= limit || bytes >= BATCH_BYTES) {
        bytes = 0;
        await request(saved);
        outstanding = 0;
      }
    }
    before?.delete(e.id);
  }
  if (before)
    for (const id of before.keys()) {
      const removed = bodies.delete(id);
      pending.delete(['entries', id]);
      if (++outstanding >= limit) {
        await request(removed);
        outstanding = 0;
      }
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
    sparseBase: _sparseBase,
    hasFlight,
    uploadCheckpoint: _checkpoint,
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
export async function readView(
  tx: IDBTransaction,
  now: number,
  todayFirst = false,
) {
  const store = tx.objectStore('state');
  const header = await request<Header | undefined>(store.get('active'));
  if (!header?.storage || header.storage.index !== INDEX_VERSION) return null;
  const from = recentEntryRange(now, todayFirst).start;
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
  if (catalog.templates === undefined) catalog.templates = [];
  // Check the advertised schema before allowing a bounded write. Older
  // catalogs have no template field, but unsupported features must fail closed.
  validateWorkspace({ ...catalog, entries: [] });
  const state = view(header, freezeCatalog(catalog), ordered(rows), from);
  const validate = storedEntryValidator(state.workspace);
  for (const entry of state.workspace.entries) validate(entry);
  return state;
}

export async function readViewRange(
  tx: IDBTransaction,
  prior: LocalState,
  range: EntryQuery,
) {
  const current = views.get(prior);
  const header = await request<Header>(tx.objectStore('state').get('active'));
  if (!current || !matches(header, current.stamp, prior.revision))
    throw new AppError('entryEdit.changed');
  const entries = await rangeRows(tx.objectStore('entries'), range);
  const validate = storedEntryValidator(prior.workspace);
  for (const e of entries) validate(e);
  return entries;
}

export async function readViewEntry(
  db: IDBDatabase,
  prior: LocalState,
  id: string,
) {
  const cached = views.get(prior);
  if (!cached) throw new AppError('entryEdit.changed');
  const tx = db.transaction(['state', 'entries'], 'readonly');
  const [header, row] = await Promise.all([
    request<Header>(tx.objectStore('state').get('active')),
    request<Row | undefined>(tx.objectStore('entries').get(id)),
  ]);
  if (!matches(header, cached.stamp, prior.revision))
    throw new AppError('entryEdit.changed');
  if (row) validateStoredEntry(row.entry, prior.workspace);
  return row?.entry;
}

// Bound every page to the header of the recent view. The same entry ID
// cannot be skipped or revived by a concurrent restore, edit or sync.
export async function* historyPages(
  db: IDBDatabase,
  prior: LocalState,
  signal: AbortSignal,
  pageSize = 768,
) {
  const current = views.get(prior);
  const window = prior.workspace.entryWindow;
  if (!current || !window) throw new AppError('entryEdit.changed');
  const seen = new Set(prior.workspace.entries.map((e) => e.id));
  if (signal.aborted || seen.size === window.total) return;
  // Every page checks the same content stamp before using this frozen catalog.
  const validate = storedEntryValidator(prior.workspace);
  const size = Math.min(2048, Math.max(1, Math.floor(pageSize) || 768));
  let after: string | undefined;
  while (!signal.aborted && seen.size < window.total) {
    const tx = db.transaction(['state', 'entries'], 'readonly');
    const [header, rows] = await Promise.all([
      request<Header>(tx.objectStore('state').get('active')),
      request<Row[]>(
        tx
          .objectStore('entries')
          .getAll(
            after ? IDBKeyRange.lowerBound(after, true) : undefined,
            size,
          ),
      ),
    ]);
    if (signal.aborted) return;
    if (!matches(header, current.stamp, prior.revision))
      throw new AppError('entryEdit.changed');
    const entries: Entry[] = [];
    for (const row of rows) {
      if (seen.has(row.entry.id)) continue;
      validate(row.entry);
      entries.push(row.entry);
      seen.add(row.entry.id);
    }
    if (entries.length) yield entries;
    if (rows.length < size) break;
    after = rows.at(-1)!.entry.id;
  }
  if (!signal.aborted && seen.size !== window.total)
    throw new AppError('storage.journal');
}

export async function writeRecording(
  tx: IDBTransaction,
  prior: LocalState,
  change: StateEdit,
  deferSync: boolean,
  scope: import('../entry-transaction.ts').EntryScope = { running: true },
  display: LocalState = prior,
  protect?: (
    catalog: Omit<Workspace, 'entries'>,
    count: number,
    before: Row[],
  ) => Promise<void>,
) {
  const cached = views.get(prior);
  if (!cached || !prior.workspace.entryWindow) return null;
  const store = tx.objectStore('state');
  const header = await request<Header>(store.get('active'));
  if (!matches(header, cached.stamp, prior.revision))
    throw new AppError('entryEdit.changed');
  const bodies = tx.objectStore('entries');
  const ids = [...new Set(scope.ids || [])];
  const [targets, running, covered, probes] = await Promise.all([
    Promise.all(ids.map((id) => request<Row | undefined>(bodies.get(id)))),
    scope.running ? request<Row[]>(bodies.index('byEnd').getAll(OPEN)) : [],
    scope.range ? intersectingRows(bodies, scope.range) : [],
    Promise.all(
      (scope.probes || []).map((id) =>
        request<Row | undefined>(bodies.get(id)),
      ),
    ),
  ]);
  if (targets.some((row) => !row)) throw new AppError('entryEdit.changed');
  const byId = new Map<string, Row>();
  for (const row of [...targets, ...running, ...covered, ...probes])
    if (row) byId.set(row.entry.id, row);
  const original = cached.catalog;
  const working: Workspace = {
    ...original,
    entries: clone([...byId.values()].map((row) => row.entry)),
    tags: [...original.tags],
    plans: [...original.plans],
    manifest: {
      ...original.manifest,
      requiredFeatures: [...original.manifest.requiredFeatures],
    },
  };
  const next: LocalState = {
    ...header,
    workspace: working,
    baseline: null,
    flight: null,
  };
  await change(next);
  const seen = new Set<string>();
  const updates = new Map<string, Entry>();
  for (const entry of working.entries) {
    if (seen.has(entry.id)) throw new AppError('entryEdit.changed');
    seen.add(entry.id);
    const old = byId.get(entry.id)?.entry;
    if (old && sameContent(old, entry)) continue;
    if (
      header.conflicts.some(
        (c) => c.collection === 'entries' && c.entityId === entry.id,
      )
    )
      throw new AppError('entryEdit.conflict');
    validateEntry(entry, working);
    updates.set(entry.id, entry);
  }
  if ([...byId.keys()].some((id) => !seen.has(id)))
    throw new AppError('entryEdit.changed');
  // Only append-only tag/plan creation is allowed on this path. A callback
  // cannot silently drop or replace a reference collection.
  for (const key of Object.keys(original) as Array<keyof typeof original>) {
    if (
      key !== 'tags' &&
      key !== 'plans' &&
      key !== 'manifest' &&
      working[key] !== original[key]
    )
      throw new AppError('entryEdit.changed');
  }
  if (
    working.tags.length < original.tags.length ||
    original.tags.some((tag, i) => working.tags[i] !== tag) ||
    working.plans.length < original.plans.length ||
    original.plans.some((plan, i) => working.plans[i] !== plan) ||
    original.manifest.requiredFeatures.some(
      (f) => !working.manifest.requiredFeatures.includes(f),
    ) ||
    working.manifest.workspaceId !== original.manifest.workspaceId
  )
    throw new AppError('entryEdit.changed');
  const manifestChanged = !sameContent(original.manifest, working.manifest);
  if (
    updates.size ||
    manifestChanged ||
    working.tags.length !== original.tags.length ||
    working.plans.length !== original.plans.length
  )
    await protect?.(
      original,
      header.storage.count,
      [...byId.values()].filter((r) => updates.has(r.entry.id)),
    );
  const stamp = uid();
  const pending = tx.objectStore('pending');
  if (header.sparseBase) {
    const originals: Originals = {};
    for (const entry of updates.values())
      originals['entries/' + entry.id] = byId.get(entry.id)?.entry ?? null;
    for (const tag of working.tags.slice(original.tags.length))
      originals['tags/' + tag.id] = null;
    for (const plan of working.plans.slice(original.plans.length))
      originals['plans/' + plan.id] = null;
    if (manifestChanged) originals.manifest = original.manifest;
    await preserveBase(store, originals);
  }
  for (const entry of updates.values()) {
    const row = byId.get(entry.id);
    if (row) bodies.put(indexed(entry, row.position));
    else bodies.add(indexed(entry, header.storage.count++));
    pending.put({ stamp, mark: originalMark('entries/' + entry.id, entry) }, [
      'entries',
      entry.id,
    ]);
  }
  let catalog = original;
  if (
    working.tags.length !== original.tags.length ||
    working.plans.length !== original.plans.length ||
    manifestChanged
  ) {
    validateWorkspace(working);
    catalog = freezeCatalog({
      ...original,
      tags: working.tags,
      plans: working.plans,
      manifest: working.manifest,
    });
    store.put(catalog, CATALOG);
    for (const tag of working.tags.slice(original.tags.length))
      pending.put(stamp, ['tags', tag.id]);
    for (const plan of working.plans.slice(original.plans.length))
      pending.put(stamp, ['plans', plan.id]);
    if (manifestChanged) pending.put(stamp, 'manifest');
  }
  if (updates.size || catalog !== original) {
    header.entryUndo = next.entryUndo;
    header.revision++;
    if (!deferSync) header.localRevision = (header.localRevision || 0) + 1;
    header.dirty = true;
    header.storage.stamp = stamp;
    header.widgetSettings = next.widgetSettings;
    store.put(header, 'active');
  } else if (!sameContent(next.widgetSettings, header.widgetSettings)) {
    // Shortcut preferences only change local metadata, never pending edits.
    header.widgetSettings = next.widgetSettings;
    header.revision++;
    header.storage.stamp = stamp;
    store.put(header, 'active');
  }
  if (
    !display.workspace.entryWindow &&
    display.workspace.entries.length ===
      header.storage.count -
        [...updates.keys()].filter((id) => !byId.has(id)).length
  ) {
    // A full-screen report already has all rows. Preserve the untouched
    // references (including cold accessors) instead of reopening the archive.
    const entries = display.workspace.entries.slice();
    for (const entry of updates.values()) {
      const row = byId.get(entry.id);
      if (!row) entries.push(entry);
      else {
        if (entries[row.position]?.id !== entry.id)
          throw new AppError('entryEdit.changed');
        entries[row.position] = entry;
      }
    }
    const result = Object.defineProperties(
      {} as LocalState,
      Object.getOwnPropertyDescriptors(display),
    );
    result.workspace = { ...catalog, entries };
    result.revision = header.revision;
    result.localRevision = header.localRevision;
    result.entryUndo = header.entryUndo;
    result.widgetSettings = header.widgetSettings;
    result.dirty = header.dirty;
    return result;
  }
  const from = prior.workspace.entryWindow.from;
  const recent = (e: Entry) =>
    !e.endedAt
      ? !e.deletedAt || Date.parse(e.startedAt) + 1 > from
      : Date.parse(e.endedAt) > from;
  const entries: Entry[] = [];
  const included = new Set<string>();
  for (const old of prior.workspace.entries) {
    const e = updates.get(old.id) ?? old;
    if (!recent(e)) continue;
    entries.push(e);
    included.add(e.id);
  }
  for (const e of updates.values())
    if (!included.has(e.id) && recent(e)) entries.push(e);
  return view(header, catalog, entries, from);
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
