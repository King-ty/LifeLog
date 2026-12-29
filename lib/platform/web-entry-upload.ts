import {
  encodeDataFile,
  uid,
  validateStoredEntry,
  type Entry,
} from '../core.ts';
import { AppError } from '../errors.ts';
import { entryPath, type EntryLocations } from '../entry-path.ts';
import type { Change } from '../github-upload.ts';
import type { LocalState } from '../local-state.ts';
import { sparse, type SparseBase } from '../merge-base.ts';
import { originalKey, originalRange } from './web-base.ts';
import {
  adjustEntry,
  baseSummary,
  baseVersion,
  catalogMark,
  originalMark,
} from './web-base-version.ts';
import { canAdvanceHead } from './web-checkpoints.ts';
import { readView, request, STORES, type Header } from './web-entries.ts';
import { announceWorkspace, broadcastWorkspace } from './workspace-events.ts';

const limit = 100;
type Request = {
  owner: string;
  key: string;
  head: string;
  check: (current: LocalState) => void;
  fits: (changes: Change[], files: number, bytes: number) => boolean;
};
type Batch = {
  changes: Change[];
  batchId: string;
  journal: string;
  confirmed: SparseBase;
  locations: EntryLocations;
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
    header.hasFlight ||
    header.syncOwner ||
    !header.dirty ||
    header.conflicts.length ||
    header.baselineHead !== options.head ||
    !header.baselineLocations ||
    header.linkedRemoteKey !== options.key ||
    header.autoSync === false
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
  const changes: Change[] = [];
  const locations = { ...header.baselineLocations };
  const stamps = new Map<string, string>();
  const sent: SparseBase = { ...base, originals: {} };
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
    validateStoredEntry(entry, current.workspace);
    const path = entryPath(entry, locations);
    const content = encodeDataFile(entry);
    let unchanged = false;
    if (prior.original) {
      validateStoredEntry(prior.original, current.workspace);
      const before = encodeDataFile(prior.original);
      adjustEntry(metrics, before, -1);
      const oldPath = entryPath(prior.original, locations);
      // Moving to the legacy folder can make the physical path stay
      // unchanged. Drop its override once the new path is canonical.
      if (Object.hasOwn(locations, id) && path === entryPath(entry))
        delete locations[id];
      if (oldPath !== path) {
        changes.push({
          path: oldPath,
          mode: '100644',
          type: 'blob',
          sha: null,
        });
      } else unchanged = before === content;
    }
    if (!unchanged)
      changes.push({ path, mode: '100644', type: 'blob', content });
    adjustEntry(metrics, content, 1);
    stamps.set(id, pointer.stamp);
    sent.originals[name] = entry;
  }
  if (
    metrics.bytes < 0 ||
    metrics.files < metrics.entries ||
    metrics.entries !== header.storage.count ||
    !changes.length ||
    !options.fits(changes, metrics.files, metrics.bytes)
  )
    return null;
  sent.checksum = baseVersion(metrics);
  // The remote and the confirmed baseline are identical here. Captured and
  // sent are therefore identical too. Use the existing recoverable journal.
  const batchId = uid();
  const confirmed: SparseBase = { ...sent, originals: {} };
  const journal = JSON.stringify({
    batchId,
    expectedHead: options.head,
    remoteKey: options.key,
    sentLocations: locations,
    sent,
    captured: confirmed,
  });
  header.syncOwner = options.owner;
  header.hasFlight = true;
  options.check(current);
  state.add(journal, 'flight');
  state.put(header, 'active');
  return {
    batchId,
    changes,
    journal,
    confirmed,
    locations,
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
  header.baselineLocations = batch.locations;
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

export function entryUploads(open: () => Promise<IDBDatabase>) {
  return {
    begin: (options: Request) =>
      transaction(open, (tx) => prepare(tx, options)),
    async confirm(options: Request, batch: Batch, head: string) {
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
}
