import { allowIncremental } from '../transfer.ts';
import { currentBase, proveDays, type IncomingDays } from '../entry-pull.ts';
import {
  type Entry,
  type Workspace,
  uid,
  storedEntryValidator,
} from '../core.ts';
import {
  entryPageSize,
  editsByDay,
  dayVersions,
  entryPlan,
  type EntryChange,
  type EntryUploadStore,
  type UploadClaim as Request,
} from '../entry-upload.ts';
import { AppError } from '../errors.ts';
import { entryPath } from '../entry-path.ts';
import { batches } from '../sync-batches.ts';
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
// a changed ref, a mixed upload, an older index takes the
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
    !(await allowIncremental({
      matchingHead: header.baselineHead === options.head,
      matchingRemote: header.linkedRemoteKey === options.key,
      conflicts: !!header.conflicts.length,
      busy: !!(header.hasFlight || header.syncOwner),
      recovering: !!header.recoveryPending,
      incomplete: !!(header.historyRemaining || header.historyProgress),
      automatic: !options.manual,
      enabled: header.autoSync !== false,
      sending: true,
      dirty: !!header.dirty,
    }))
  )
    return null;
  const current = await readView(tx, Date.now());
  if (
    !current ||
    header.linkedWorkspaceId !== current.workspace.manifest.workspaceId
  )
    return null;
  options.check(current);
  const [base, n, backups] = await Promise.all([
    request(state.get('baseline')),
    request(state.count(originalRange())),
    request(state.get('backup-index')),
  ]);
  if (
    !sparse(base) ||
    base.id !== header.linkedWorkspaceId ||
    base.order ||
    Object.keys(base.originals).length ||
    !n ||
    !canAdvanceHead(backups ?? [])
  )
    return null;
  const metrics = baseSummary(base.checksum);
  const {
    entryWindow: _window,
    entries: _entries,
    ...catalog
  } = current.workspace;
  if (!metrics || metrics.catalog !== catalogMark(catalog)) return null;
  // Queue only one page of lookups at a time. All pages still use this
  // transaction's single snapshot, including the last key and the journal.
  const edits: EntryChange[] = [];
  const stamps = new Map<string, string>();
  let range: IDBKeyRange | undefined;
  for (;;) {
    const keys: IDBValidKey[] = await request(
      pending.getAllKeys(range, entryPageSize),
    );
    if (!keys.length) break;
    const ids: string[] = [];
    for (const k of keys) {
      if (
        !Array.isArray(k) ||
        k.length !== 2 ||
        k[0] !== 'entries' ||
        typeof k[1] !== 'string'
      )
        return null;
      ids.push(k[1]);
    }
    const rows = await Promise.all(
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
    );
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
    if (keys.length < entryPageSize) break;
    range = IDBKeyRange.lowerBound(keys[keys.length - 1], true);
  }
  if (n !== edits.length) return null;
  const index = tx.objectStore('entries').index('byDay');
  const validate = storedEntryValidator(current.workspace);
  const builder = entryPlan();
  for (const page of batches(editsByDay(edits), () => 1, 16)) {
    const siblings = await Promise.all(
      page.map(([path]) => request<{ entry: Entry }[]>(index.getAll(path))),
    );
    for (const [i, [path, changed]] of page.entries()) {
      const entries = siblings[i].map(({ entry }) => {
        if (entryPath(entry) !== path) throw new AppError('sync.baseInvalid');
        validate(entry);
        return entry;
      });
      const versions = dayVersions(path, entries, changed);
      if (!versions) return null;
      if (versions.before) adjustDay(metrics, versions.before, -1);
      if (versions.after) adjustDay(metrics, versions.after, 1);
      builder.add(path, versions.before, versions.after);
    }
  }
  if (
    metrics.bytes < 0 ||
    metrics.files < 2 ||
    metrics.entries !== header.storage.count
  )
    return null;
  const plan = builder.finish(
    options,
    current.workspace,
    base,
    edits,
    baseVersion(metrics),
  );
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
  for (const page of batches(batch.stamps, () => 0, entryPageSize)) {
    const markers = await Promise.all(
      page.map(([id]) =>
        request<Marked | undefined>(pending.get(['entries', id])),
      ),
    );
    for (const [i, [id, stamp]] of page.entries()) {
      const marker = markers[i];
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
  }
  header.dirty = (await request(pending.count())) !== 0;
  header.hasFlight = false;
  delete header.uploadCheckpoint;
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
  const [snapshot, catalog] = await Promise.all([
    request<Header>(store.get('active')),
    request<Omit<Workspace, 'entries'>>(store.get('catalog')),
  ]);
  if (
    !snapshot?.storage ||
    !catalog ||
    snapshot.dirty ||
    snapshot.baselineHead !== delta.previous
  )
    return null;
  const selected: Row[] = [];
  for (const paths of batches(delta.before.keys(), () => 0, 16)) {
    const days = await Promise.all(
      paths.map((path) => request<Row[]>(index.getAll(path))),
    );
    for (const rows of days) for (const row of rows) selected.push(row);
  }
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
    if (!current || !(await currentBase(delta, current))) return null;
    const metrics = baseSummary(base.checksum);
    if (
      !metrics ||
      metrics.entries !== header.storage.count ||
      metrics.catalog !== catalogMark(catalog)
    )
      return null;
    for (const rows of proof.old.values()) adjustDay(metrics, rows, -1);
    for (const rows of delta.after.values()) adjustDay(metrics, rows, 1);
    for (const page of batches(proof.rows, () => 0, entryPageSize)) {
      const existing = await Promise.all(
        page
          .filter((row) => !row.original)
          .map(({ entry }) => request(bodies.getKey(entry.id))),
      );
      if (existing.some((key) => key !== undefined)) return null;
    }
    for (const page of batches(proof.rows, () => 0, entryPageSize)) {
      await Promise.all(
        page.map(({ entry }) => {
          const position = positions.get(entry.id) ?? header.storage.count++;
          return request(bodies.put(indexed(entry, position)));
        }),
      );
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
        async checkpoint(progress) {
          await transaction(open, async (tx) => {
            const state = tx.objectStore('state');
            const header = await request<Header>(state.get('active'));
            if (
              !header?.hasFlight ||
              header.syncOwner !== options.owner ||
              header.baselineHead !== options.head ||
              header.linkedRemoteKey !== options.key
            )
              throw new AppError('sync.uploadInvalid');
            const current = await readView(tx, Date.now(), true);
            if (!current) throw new AppError('storage.journal');
            options.check(current);
            // Persist the initial plan with the immutable flight only after
            // Git preflight. Later pages replace the small header alone.
            if (header.uploadCheckpoint?.batchId !== batch.batchId) {
              if (
                header.uploadCheckpoint ||
                (await request(state.get('flight'))) !== batch.journal
              )
                throw new AppError('sync.uploadInvalid');
              batch.journal = JSON.stringify({
                ...JSON.parse(batch.journal),
                upload: progress,
              });
              state.put(batch.journal, 'flight');
            }
            header.uploadCheckpoint = { batchId: batch.batchId, progress };
            state.put(header, 'active');
          });
        },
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
