import { currentBase, proveDays, type IncomingDays } from '../entry-pull.ts';
import {
  type Entry,
  type Workspace,
  uid,
  storedEntryValidator,
} from '../core.ts';
import {
  entryUploadLimit,
  planEntries,
  affectedDays,
  uploadDays,
  type EntryChange,
  type EntryUploadStore,
  type UploadClaim as Request,
} from '../entry-upload.ts';
import { AppError } from '../errors.ts';
import { entryPath } from '../entry-path.ts';
import type { Change } from '../github-upload.ts';
import { sparse, type SparseBase } from '../merge-base.ts';
import { originalKey, originalRange } from './web-base.ts';
import {
  adjustDay,
  baseSummary,
  baseVersion,
  catalogMark,
  originalMark,
} from './web-base-version.ts';
import { canAdvanceHead } from './web-checkpoints.ts';
import {
  readView,
  request,
  indexed,
  STORES,
  type Header,
} from './web-entries.ts';
import { announceWorkspace, broadcastWorkspace } from './workspace-events.ts';

const limit = entryUploadLimit;
type Batch = {
  existing: Set<string>;
  changes: Change[];
  batchId: string;
  journal: string;
  confirmed: SparseBase;
  stamps: Map<string, string>;
  previous: string;
};
type Before = { name: string; original: Entry | null; mark?: number };
type Marked = { stamp: string; mark: number };

async function transaction<T>(
  open: () => Promise<IDBDatabase>,
  run: (tx: IDBTransaction) => Promise<T>,
) {
  const tx = (await open()).transaction(STORES, 'readwrite');
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new AppError('storage.write'));
  });
  try {
    const result = await run(tx);
    await done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* already aborted */
    }
    await done.catch(() => {});
    throw error;
  }
}

// Only a known base and entry-only pending set qualify. Joining a repository,
// a changed ref, a mixed upload, a staged batch or an older index takes the
// normal full verification path before any publication.
async function prepare(
  tx: IDBTransaction,
  options: Request,
): Promise<Batch | null> {
  const state = tx.objectStore('state'),
    pending = tx.objectStore('pending');
  const header = await request<Header>(state.get('active'));
  if (
    !header?.sparseBase ||
    !header.hasBaseline ||
    header.recoveryPending ||
    header.historyRemaining ||
    header.historyProgress ||
    header.hasFlight ||
    header.syncOwner ||
    !header.dirty ||
    header.conflicts.length ||
    header.baselineHead !== options.head ||
    header.linkedRemoteKey !== options.key ||
    (!options.manual && header.autoSync === false)
  )
    return null;
  const current = await readView(tx, Date.now());
  if (
    !current ||
    header.linkedWorkspaceId !== current.workspace.manifest.workspaceId
  )
    return null;
  options.check(current);
  const [base, keys, backups] = await Promise.all([
    request(state.get('baseline')),
    request(pending.getAllKeys(undefined, limit + 1)),
    request(state.get('backup-index')),
  ]);
  if (
    !sparse(base) ||
    base.id !== header.linkedWorkspaceId ||
    base.order ||
    Object.keys(base.originals).length ||
    !keys.length ||
    keys.length > limit ||
    !canAdvanceHead(backups ?? []) ||
    !keys.every(
      (k) =>
        Array.isArray(k) &&
        k.length === 2 &&
        k[0] === 'entries' &&
        typeof k[1] === 'string',
    )
  )
    return null;
  const metrics = baseSummary(base.checksum);
  const {
    entryWindow: _window,
    entries: _entries,
    ...catalog
  } = current.workspace;
  if (!metrics || metrics.catalog !== catalogMark(catalog)) return null;
  const ids = (keys as string[][]).map((k) => k[1]);
  // Validate both the preimages and the specific local versions offered to Git.
  const [n, rows] = await Promise.all([
    request(state.count(originalRange())),
    Promise.all(
      ids.map(async (id) => {
        const name = 'entries/' + id;
        const [prior, row, pointer] = await Promise.all([
          request<Before | undefined>(state.get(originalKey(name))),
          request<{ entry: Entry } | undefined>(
            tx.objectStore('entries').get(id),
          ),
          request<Marked | undefined>(pending.get(['entries', id])),
        ]);
        return { id, name, prior, entry: row?.entry, pointer };
      }),
    ),
  ]);
  if (n !== ids.length) return null;
  const edits: EntryChange[] = [];
  const stamps = new Map<string, string>();
  for (const { id, name, prior, entry, pointer } of rows) {
    if (!entry || !prior || !pointer?.stamp || prior.mark === undefined)
      return null;
    if (
      entry.id !== id ||
      prior.name !== name ||
      (prior.original !== null && prior.original?.id !== id) ||
      originalMark(name, prior.original) !== prior.mark ||
      originalMark(name, entry) !== pointer.mark
    )
      throw new AppError('sync.baseInvalid');
    edits.push({ entry, original: prior.original });
    stamps.set(id, pointer.stamp);
  }
  // A pending ID is a change marker, never the whole replacement blob.
  // Read both ends of every move in the same IndexedDB transaction.
  const index = tx.objectStore('entries').index('byDay');
  const validate = storedEntryValidator(current.workspace);
  const siblings = await Promise.all(
    [...affectedDays(edits)].map(async (path) => {
      const rows = await request<{ entry: Entry }[]>(index.getAll(path));
      return rows.map(({ entry }) => {
        if (entryPath(entry) !== path) throw new AppError('sync.baseInvalid');
        validate(entry);
        return entry;
      });
    }),
  );
  const days = uploadDays(siblings.flat(), edits);
  if (!days) return null;
  for (const rows of days.before.values()) adjustDay(metrics, rows, -1);
  for (const rows of days.after.values()) adjustDay(metrics, rows, 1);
  if (
    metrics.bytes < 0 ||
    metrics.files < 2 ||
    metrics.entries !== header.storage.count
  )
    return null;
  const plan = planEntries(options, current.workspace, base, edits, days, {
    ...metrics,
    checksum: baseVersion(metrics),
  });
  if (!plan) return null;
  const { batchId, confirmed, changes, flight } = plan;
  const journal = JSON.stringify(flight);
  header.syncOwner = options.owner;
  header.hasFlight = true;
  options.check(current);
  state.add(journal, 'flight');
  state.put(header, 'active');
  return {
    batchId,
    changes,
    existing: plan.existing,
    journal,
    confirmed,
    stamps,
    previous: base.checksum,
  };
}

async function confirm(
  tx: IDBTransaction,
  options: Request,
  batch: Batch,
  head: string,
) {
  const state = tx.objectStore('state'),
    pending = tx.objectStore('pending');
  const [header, journal, base, backups] = await Promise.all([
    request<Header>(state.get('active')),
    request(state.get('flight')),
    request(state.get('baseline')),
    request(state.get('backup-index')),
  ]);
  if (
    !header?.hasFlight ||
    header.syncOwner !== options.owner ||
    header.baselineHead !== options.head
  )
    throw new AppError('sync.uploadInvalid');
  // A full concurrent edit may have repacked the same journal. Let the
  // existing three-way integration verify it, without publishing again.
  if (journal !== batch.journal || !canAdvanceHead(backups ?? [])) return null;
  if (!sparse(base) || base.checksum !== batch.previous)
    throw new AppError('sync.baseInvalid');
  const sent = JSON.parse(batch.journal).sent as SparseBase;
  for (const [id, stamp] of batch.stamps) {
    const marker = await request<Marked | undefined>(
      pending.get(['entries', id]),
    );
    if (!marker?.stamp) throw new AppError('sync.baseInvalid');
    const name = 'entries/' + id;
    if (marker.stamp === stamp) {
      state.delete(originalKey(name));
      pending.delete(['entries', id]);
    } else {
      // A second local edit during upload must use the accepted version as
      // its common ancestor, keeping its own pending stamp untouched.
      const original = sent.originals[name];
      state.put(
        { name, original, mark: originalMark(name, original) },
        originalKey(name),
      );
    }
  }
  header.dirty = (await request(pending.count())) !== 0;
  header.hasFlight = false;
  header.syncOwner = null;
  header.baselineHead = head;
  header.lastSyncedAt = new Date().toISOString();
  header.autoBlocked = null;
  header.autoBlockedError = null;
  header.autoFailures = header.nextAutoAttemptAt = 0;
  header.revision++;
  header.storage.receiptRevision = header.revision;
  state.put(batch.confirmed, 'baseline');
  state.delete('flight');
  state.put(header, 'active');
  const after = await readView(tx, Date.now());
  if (!after) throw new AppError('storage.journal');
  options.check(after);
  return after;
}

// Check the old byte representation outside IndexedDB. The second
// transaction rechecks the exact header before installing any new body.
async function receiveDays(
  open: () => Promise<IDBDatabase>,
  delta: IncomingDays,
) {
  const db = await open();
  const tx = db.transaction(STORES);
  const store = tx.objectStore('state');
  const index = tx.objectStore('entries').index('byDay');
  type Row = ReturnType<typeof indexed>;
  const [snapshot, catalog, days] = await Promise.all([
    request<Header>(store.get('active')),
    request<Omit<Workspace, 'entries'>>(store.get('catalog')),
    Promise.all(
      [...delta.before.keys()].map((path) =>
        request<Row[]>(index.getAll(path)),
      ),
    ),
  ]);
  if (
    !snapshot?.storage ||
    !catalog ||
    snapshot.dirty ||
    snapshot.baselineHead !== delta.previous
  )
    return null;
  const selected = days.flat();
  const proof = await proveDays(delta, {
    ...catalog,
    entries: selected.map((row) => row.entry),
  });
  if (!proof) return null;
  const positions = new Map(
    selected.map((row) => [row.entry.id, row.position]),
  );
  return transaction(open, async (tx) => {
    const state = tx.objectStore('state'),
      bodies = tx.objectStore('entries');
    const [header, base, backups, pending, originals] = await Promise.all([
      request<Header>(state.get('active')),
      request(state.get('baseline')),
      request(state.get('backup-index')),
      request(tx.objectStore('pending').count()),
      request(state.count(originalRange())),
    ]);
    if (
      !header?.sparseBase ||
      !header.hasBaseline ||
      header.hasFlight ||
      header.dirty ||
      header.storage.stamp !== snapshot.storage.stamp ||
      header.revision !== snapshot.revision ||
      pending ||
      originals ||
      !canAdvanceHead(backups ?? []) ||
      !sparse(base) ||
      base.order ||
      base.id !== header.linkedWorkspaceId ||
      Object.keys(base.originals).length
    )
      return null;
    const current = await readView(tx, Date.now(), true);
    if (!current || !currentBase(delta, current)) return null;
    const metrics = baseSummary(base.checksum);
    if (
      !metrics ||
      metrics.entries !== header.storage.count ||
      metrics.catalog !== catalogMark(catalog)
    )
      return null;
    for (const rows of proof.old.values()) adjustDay(metrics, rows, -1);
    for (const rows of delta.after.values()) adjustDay(metrics, rows, 1);
    for (const { entry, original } of proof.rows) {
      if (!original && (await request(bodies.get(entry.id)))) return null;
    }
    for (const { entry } of proof.rows) {
      const position = positions.get(entry.id) ?? header.storage.count++;
      bodies.put(indexed(entry, position));
    }
    if (metrics.entries !== header.storage.count)
      throw new AppError('sync.baseInvalid');
    header.revision++;
    header.storage.stamp = uid();
    header.baselineHead = delta.head;
    header.lastSyncedAt = new Date().toISOString();
    delete header.entryUndo;
    state.put({ ...base, checksum: baseVersion(metrics) }, 'baseline');
    state.put(header, 'active');
    const saved = await readView(tx, Date.now(), true);
    if (!saved) throw new AppError('storage.journal');
    delta.check(saved);
    return saved;
  });
}

export function entryUploads(
  open: () => Promise<IDBDatabase>,
): EntryUploadStore {
  return {
    async receive(delta) {
      const result = await receiveDays(open, delta);
      if (result) {
        announceWorkspace(result);
        broadcastWorkspace();
      }
      return result;
    },
    async begin(options) {
      const batch = await transaction(open, (tx) => prepare(tx, options));
      if (!batch) return null;
      return {
        batchId: batch.batchId,
        changes: batch.changes,
        existing: batch.existing,
        async confirm(head) {
          const result = await transaction(open, (tx) =>
            confirm(tx, options, batch, head),
          );
          if (result) {
            announceWorkspace(result);
            broadcastWorkspace();
          }
          return result;
        },
      };
    },
  };
}
