import { uid, validateWorkspace, type Entry, type Workspace } from '../core.ts';
import { AppError } from '../errors.ts';
import { EntryPages } from '../entry-pages.ts';
import type {
  BulkSession,
  BulkSource,
  BulkWorkspace,
} from '../bulk-workspace.ts';
import type { LocalState } from '../local-state.ts';
import { database } from './web-store.ts';
import {
  indexed,
  readView,
  request,
  STORES,
  type Header,
} from './web-entries.ts';
import { originalKey, originalRange, writeBase } from './web-base.ts';
import {
  baseSummary,
  entryBaseVersion,
  baseVersion,
  adjustDay,
  originalMark,
} from './web-base-version.ts';
import {
  compactFlight,
  expandBase,
  sparse,
  type Originals,
} from '../merge-base.ts';
import { sameContent } from '../content-equal.ts';
import { hasCheckpoints } from './web-checkpoints.ts';
import { announceWorkspace, broadcastWorkspace } from './workspace-events.ts';
import {
  initialWindow,
  adjustedWindow,
  BATCH_BYTES,
  batches,
} from '../sync-batches.ts';
import type { Positioned } from '../archive-backup.ts';

function stale() {
  return new AppError('backup.staleReview');
}
function damaged() {
  return new AppError('storage.journal');
}

// Resolve only on complete, including an abort after the final request.
async function atomic<T>(tx: IDBTransaction, work: () => Promise<T>) {
  const done = new Promise<boolean>((resolve) => {
    tx.oncomplete = () => resolve(true);
    tx.onabort = () => resolve(false);
  });
  try {
    const value = await work();
    if (!(await done)) throw new AppError('storage.write');
    return value;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* already terminated */
    }
    await done;
    if (error instanceof DOMException) throw new AppError('storage.write');
    throw error;
  }
}
function version(h: Header) {
  return JSON.stringify([
    h.storage.stamp,
    h.revision,
    h.connectionRevision,
    h.localRevision,
    h.syncOwner,
    h.historyRemaining,
    h.baselineHead,
    h.initialUpload,
  ]);
}
async function readHeader(store: IDBObjectStore, expected?: string) {
  const h = await request<Header | undefined>(store.get('active'));
  if (!h?.storage || (expected !== undefined && version(h) !== expected))
    throw stale();
  return h;
}

async function measure(catalog: Workspace, entries: EntryPages) {
  const summary = baseSummary(entryBaseVersion(catalog))!;
  for await (const rows of entries.days()) adjustDay(summary, rows, 1);
  return baseVersion(summary);
}
type Row = ReturnType<typeof indexed>;
type Prior = { name: string; original: Originals[string]; mark?: number };

async function lookupRows(store: IDBObjectStore, ids: string[]) {
  const found = new Map<string, Entry>();
  await Promise.all(
    ids.map(async (id) => {
      const row = await request<Row | undefined>(store.get(id));
      if (row) found.set(id, row.entry);
    }),
  );
  return found;
}

// Old checkpoints reference positions in the live table, and legacy
// pending uploads can contain two nested sparse bases. Their existing
// readers must seal or reconcile those slots before replacing the table.
export async function webTransfer() {
  const db = await database();
  const store = db.transaction('state').objectStore('state');
  const h = await request<Header | undefined>(store.get('active'));
  if (
    !h?.storage ||
    h.hasFlight ||
    hasCheckpoints((await request(store.get('backup-index'))) ?? [])
  )
    return;
  if (h.hasBaseline) {
    const base = await request(store.get('baseline'));
    if (!sparse(base) || !baseSummary(base.checksum)) return;
  }
  return webBulk();
}

export async function webBulk(): Promise<BulkSession> {
  const db = await database();
  const now = Date.now(),
    prefix = ['transfer-v1', now, uid()];
  // Expired sessions are disjoint from uploaded candidates, recovery and
  // the active workspace. A reader that loses a page must fail closed.
  const clean = db.transaction('state', 'readwrite');
  await atomic(clean, () =>
    request(
      clean
        .objectStore('state')
        .delete(
          IDBKeyRange.bound(
            ['transfer-v1'],
            ['transfer-v1', now - 86400000, []],
          ),
        ),
    ),
  );
  let serial = 0,
    disposed = false;
  const keys = new WeakMap<EntryPages, (index: number) => IDBValidKey>();
  function table() {
    const number = serial++;
    function key(index: number) {
      if (disposed) throw stale();
      return [...prefix, number, index];
    }
    const result = new EntryPages({
      async put(i, text) {
        const tx = db.transaction('state', 'readwrite');
        await atomic(tx, () =>
          request(tx.objectStore('state').add(text, key(i))),
        );
      },
      get: (i) =>
        request<string>(
          db.transaction('state').objectStore('state').get(key(i)),
        ),
    });
    keys.set(result, key);
    return result;
  }
  const check = async (source: BulkSource) => {
    await readHeader(
      db.transaction('state').objectStore('state'),
      source.version,
    );
  };
  async function current(signal?: AbortSignal): Promise<BulkSource> {
    signal?.throwIfAborted();
    const tx = db.transaction(STORES);
    const store = tx.objectStore('state');
    const raw = await readHeader(store);
    const expected = version(raw);
    const {
      storage,
      hasBaseline,
      hasJoinBackups,
      hasFlight,
      sparseBase: _sparse,
      uploadCheckpoint: _upload,
      ...meta
    } = raw;
    const catalog = await request<Workspace>(store.get('catalog'));
    const state: LocalState = {
      ...meta,
      workspace: validateWorkspace({ ...catalog, entries: [] }),
      flight: null,
      baseline: null,
    };
    if (hasJoinBackups) {
      const joins = await request<string>(store.get('joinBackups'));
      if (!joins) throw damaged();
      state.joinBackups = JSON.parse(joins);
    }
    if (hasFlight) throw new AppError('sync.busy');
    const packed = hasBaseline
      ? await request<unknown>(store.get('baseline'))
      : null;
    if (hasBaseline && (!sparse(packed) || !baseSummary(packed.checksum)))
      throw new AppError('sync.baseInvalid');
    const entries = table();
    let after: string | undefined;
    let window = initialWindow();
    while (entries.count < storage.count) {
      signal?.throwIfAborted();
      const read = db.transaction(STORES);
      await readHeader(read.objectStore('state'), expected);
      // Real IDs are random. Keep adjacent days together even when ID order
      // would scatter one day's entries across hundreds of temporary pages.
      const index = read.objectStore('entries').index('byDay');
      let rows: Row[] = await request(
        index.getAll(
          after ? IDBKeyRange.lowerBound(after, true) : undefined,
          window + 1,
        ),
      );
      if (!rows.length) throw damaged();
      const filled = rows.length > window;
      if (filled) {
        const tail = rows.at(-1)!.day;
        if (rows[0].day === tail) rows = await request(index.getAll(tail));
        else while (rows.at(-1)?.day === tail) rows.pop();
      }
      const begin = performance.now();
      const page: Positioned[] = rows.map((r) => [r.position, r.entry]);
      const size = JSON.stringify(page).length * 3;
      after = rows[rows.length - 1].day;
      window = Math.min(
        await adjustedWindow(
          window,
          filled ? window : rows.length,
          performance.now() - begin,
        ),
        Math.max(1, Math.floor((rows.length * BATCH_BYTES) / size)),
      );
      await entries.append(page);
    }
    if (
      entries.count !== storage.count ||
      (await request(
        db.transaction('entries').objectStore('entries').count(),
      )) !== entries.count
    )
      throw damaged();
    await entries.validate(state.workspace, signal);
    const source: BulkSource = {
      state,
      version: expected,
      entries,
      async lookup(ids) {
        const read = db.transaction(STORES);
        await readHeader(read.objectStore('state'), expected);
        return lookupRows(read.objectStore('entries'), ids);
      },
    };
    if (sparse(packed)) {
      // Persisted originals can be as numerous as active records. Keep the
      // identifiers only; fetch preimages for the page being reconstructed.
      const edits = new Set<string>();
      const invalid = () => new AppError('sync.baseInvalid');
      async function originals(names: string[]) {
        const saved = db.transaction('state').objectStore('state');
        await readHeader(saved, expected);
        return Promise.all(
          names.map(async (name) => {
            const row = await request<Prior | undefined>(
              saved.get(originalKey(name)),
            );
            if (
              !row ||
              row.name !== name ||
              (row.mark !== undefined &&
                row.mark !== originalMark(name, row.original))
            )
              throw invalid();
            return row;
          }),
        );
      }
      let cursor: IDBValidKey | undefined;
      const range = originalRange();
      for (;;) {
        const saved = db.transaction('state').objectStore('state');
        await readHeader(saved, expected);
        const keys = await request(
          saved.getAllKeys(
            cursor ? IDBKeyRange.bound(cursor, range.upper, true) : range,
            512,
          ),
        );
        if (!keys.length) break;
        const meta: string[] = [];
        for (const key of keys) {
          if (
            !Array.isArray(key) ||
            key.length !== 2 ||
            typeof key[1] !== 'string'
          )
            throw invalid();
          const name = key[1];
          if (Object.hasOwn(packed.originals, name)) throw invalid();
          if (name.startsWith('entries/')) edits.add(name.slice(8));
          else meta.push(name);
        }
        if (meta.length)
          for (const { name, original } of await originals(meta))
            packed.originals[name] = original;
        cursor = keys.at(-1);
      }
      async function prior(ids: string[]) {
        const result = new Map<string, Entry | null>();
        if (ids.length)
          for (const { name, original } of await originals(
            ids.map((id) => 'entries/' + id),
          )) {
            const id = name.slice(8),
              row = original as Entry | null;
            if (row !== null && row?.id !== id) throw invalid();
            result.set(id, row);
            edits.delete(id);
          }
        return result;
      }
      // Validate the sparse catalog against its own mark, then check the
      // entire reconstructed baseline one day at a time, including edits.
      const summary = baseSummary(packed.checksum)!;
      const order = packed.order?.entries;
      if (
        order !== undefined &&
        (!Array.isArray(order) || new Set(order).size !== order.length)
      )
        throw invalid();
      if (packed.order) delete packed.order.entries;
      const positions = order
        ? new Map(order.map((id, i) => [id, i]))
        : undefined;
      state.baseline = expandBase(state.workspace, packed, (catalog) => {
        const part = baseSummary(entryBaseVersion(catalog))!;
        return baseVersion({ ...summary, catalog: part.catalog });
      });
      if (!edits.size && !positions) source.base = entries;
      else {
        const base = table();
        function add(rows: Positioned[], e: Entry) {
          const pos = positions
            ? positions.get(e.id)
            : base.count + rows.length;
          if (pos === undefined) throw invalid();
          rows.push([pos, e]);
        }
        for await (const page of entries.pages()) {
          signal?.throwIfAborted();
          const rows: Positioned[] = [];
          const changed = await prior(
            page.map(([, e]) => e.id).filter((id) => edits.has(id)),
          );
          for (const [, e] of page) {
            const was = changed.has(e.id) ? changed.get(e.id) : e;
            if (was) add(rows, was);
          }
          await base.append(rows);
        }
        for (const ids of batches(edits, (id) => id.length * 3)) {
          const rows: Positioned[] = [];
          for (const e of (await prior(ids)).values()) {
            if (!e) throw invalid();
            add(rows, e);
          }
          await base.append(rows);
        }
        if (positions && positions.size !== base.count) throw invalid();
        source.base = base;
      }
      await source.base.validate(state.baseline, signal);
      if ((await measure(state.baseline, source.base)) !== packed.checksum)
        throw new AppError('sync.baseInvalid');
    }
    await check(source);
    return source;
  }

  async function checkpoint(
    source: BulkSource,
    marker: LocalState['initialUpload'],
  ) {
    const tx = db.transaction('state', 'readwrite');
    const store = tx.objectStore('state');
    const updated = await atomic(tx, async () => {
      const header = await readHeader(store, source.version);
      if (header.hasBaseline || header.hasFlight || !header.syncOwner)
        throw stale();
      if (marker) header.initialUpload = marker;
      else delete header.initialUpload;
      store.put(header, 'active');
      return version(header);
    });
    source.version = updated;
    if (marker) source.state.initialUpload = marker;
    else delete source.state.initialUpload;
  }

  async function commit(source: BulkSource, next: BulkWorkspace) {
    const { state, entries, base } = next;
    if (!!state.baseline !== !!base) throw damaged();
    const confirm =
      source.state.initialUpload?.publishing &&
      !state.initialUpload &&
      !source.base &&
      state.workspace === source.state.workspace &&
      base === entries &&
      entries === source.entries &&
      state.baseline === state.workspace &&
      !state.dirty;
    if (!confirm) await entries.validate(validateWorkspace(state.workspace));
    if (!confirm && state.baseline && base)
      await base.validate(validateWorkspace(state.baseline));
    const checksum =
      state.baseline && base ? await measure(state.baseline, base) : undefined;
    const tx = db.transaction(STORES, 'readwrite');
    const store = tx.objectStore('state'),
      bodies = tx.objectStore('entries'),
      pending = tx.objectStore('pending');
    const reader = (pages: EntryPages) => ({
      get: (i: number) => request<string>(store.get(keys.get(pages)!(i))),
    });
    const result = await atomic(tx, async () => {
      const original = await readHeader(store, source.version);
      if (hasCheckpoints((await request(store.get('backup-index'))) ?? []))
        throw new AppError('storage.busy');
      const stamp = confirm ? original.storage.stamp : uid();
      if (!confirm) bodies.clear();
      pending.clear();
      const { workspace, baseline, joinBackups, flight, ...hot } = state;
      const { entries: _entries, ...catalog } = workspace;
      store.put(catalog, 'catalog');
      writeBase(store, workspace, baseline, stamp);
      const remember = (
        id: string,
        original: Entry | null,
        pendingEntry?: Entry,
      ) => {
        const name = 'entries/' + id;
        store.add(
          { name, original, mark: originalMark(name, original) },
          originalKey(name),
        );
        pending.put(
          pendingEntry
            ? { stamp, mark: originalMark(name, pendingEntry) }
            : stamp,
          ['entries', id],
        );
      };
      if (!confirm)
        for await (const page of entries.pages(reader(entries))) {
          let last: IDBRequest | undefined;
          for (const [position, e] of page) {
            last = bodies.add(indexed(e, position));
            if (base && !base.ids.has(e.id)) remember(e.id, null, e);
            else if (!base && state.dirty)
              pending.put(stamp, ['entries', e.id]);
          }
          if (last) await request(last);
        }
      if (base && checksum) {
        if (base !== entries) {
          for await (const page of base.pages(reader(base))) {
            const selected = await lookupRows(
              bodies,
              page.map(([, e]) => e.id),
            );
            for (const [, e] of page) {
              const current = selected.get(e.id);
              if (
                !current ||
                current.updatedAt !== e.updatedAt ||
                !sameContent(current, e)
              )
                remember(e.id, e, current);
            }
          }
        }
        const packed = await request(store.get('baseline'));
        store.put({ ...packed, checksum }, 'baseline');
      }
      if (flight)
        store.put(JSON.stringify(compactFlight(flight, null)), 'flight');
      else store.delete('flight');
      if (joinBackups?.length)
        store.put(JSON.stringify(joinBackups), 'joinBackups');
      else store.delete('joinBackups');
      const h: Header = {
        ...hot,
        storage: { stamp, count: entries.count, index: 1 },
        hasBaseline: !!baseline,
        sparseBase: !!baseline,
        hasFlight: !!flight,
        hasJoinBackups: !!joinBackups?.length,
      };
      store.put(h, 'active');
      const saved = await readView(tx, Date.now(), true);
      if (!saved) throw damaged();
      return saved;
    });
    announceWorkspace(result);
    broadcastWorkspace();
    return result;
  }
  return {
    table,
    current,
    checkpoint,
    check,
    commit,
    async dispose() {
      if (disposed) return;
      const tx = db.transaction('state', 'readwrite');
      await atomic(tx, () =>
        request(
          tx
            .objectStore('state')
            .delete(IDBKeyRange.bound(prefix, [...prefix, []])),
        ),
      );
      disposed = true;
    },
  };
}

// Lock ownership and backoff never mutate rows. Running the normal full
// transaction just to release a first-download lock would reopen all pages.
export async function webSyncStatus(
  change: (s: LocalState) => void,
  mode?: 'connect',
) {
  const db = await database();
  const tx = db.transaction(STORES, 'readwrite');
  const saved = await atomic(tx, async () => {
    const store = tx.objectStore('state');
    const h = await readHeader(store);
    const view = await readView(tx, Date.now(), true);
    if (!view) throw damaged();
    if (
      mode &&
      (h.hasBaseline ||
        h.hasFlight ||
        h.remote ||
        h.initialUpload ||
        h.historyProgress ||
        h.syncOwner)
    )
      throw new AppError('sync.connectionChanged');
    change(view);
    if (mode)
      Object.assign(h, {
        remote: view.remote,
        connectionRevision: view.connectionRevision,
        revision: view.revision,
        baselineHead: view.baselineHead,
        lastSyncedAt: view.lastSyncedAt,
      });
    for (const key of [
      'syncOwner',
      'autoBlocked',
      'autoBlockedError',
      'autoFailures',
      'nextAutoAttemptAt',
      'approvedTarget',
    ] as const) {
      if (view[key] === undefined) delete h[key];
      else Object.assign(h, { [key]: view[key] });
    }
    store.put(h, 'active');
    return view;
  });
  announceWorkspace(saved);
  broadcastWorkspace();
  return saved;
}
