import { DEVICE_KEYS } from '../device-settings.ts';

export const SYNC_CACHE_BYTES = 32 * 1024 * 1024;
export type SyncCache = { key: string; blobs: [string, string][] };

// Disposable acceleration only. No workspace, credential or transaction state.
// One slot bounds disk use and prevents reuse across repositories/branches.
async function access<T>(
  mode: IDBTransactionMode,
  work: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DEVICE_KEYS.syncCacheDatabase, 1);
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('cache unavailable'));
    }, 1500);
    request.onupgradeneeded = () => request.result.createObjectStore('cache');
    request.onblocked = request.onerror = () => {
      clearTimeout(timer);
      expired = true;
      reject(new Error('cache unavailable'));
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      if (expired) request.result.close();
      else resolve(request.result);
    };
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('cache', mode);
      const r = work(tx.objectStore('cache'));
      tx.oncomplete = () => {
        resolve(r.result);
      };
      tx.onabort = tx.onerror = () => {
        reject(tx.error);
      };
    });
  } finally {
    db.close();
  }
}

type StagedBlob = [sha: string, text: string];
const downloadRange = (scope: string) =>
  IDBKeyRange.bound(['download', scope], ['download', scope, []]);

const byteLength = (text: string) => new TextEncoder().encode(text).length;
export function budgetedBodies(
  blobs: [string, string][],
  limit = SYNC_CACHE_BYTES,
) {
  const result: [string, string][] = [];
  let bytes = 0;
  for (const pair of blobs) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      pair.some((value) => typeof value !== 'string')
    )
      continue;
    const [oid, text] = pair;
    const cost = Math.max(text.length * 2, byteLength(text)) + byteLength(oid);
    if (bytes + cost > limit) continue;
    result.push(pair);
    bytes += cost;
  }
  return result;
}

export const syncCache = {
  async bodyBytes(): Promise<number | null> {
    try {
      const value: SyncCache | undefined = await access('readonly', (store) =>
        store.get('snapshot'),
      );
      if (!value) return 0;
      return byteLength(JSON.stringify(value.blobs));
    } catch {
      return null;
    }
  },
  // First-download checkpoints are kept apart from the disposable body
  // cache. They are never consulted without re-reading the authenticated
  // branch and checking each object id against the new tree.
  async download(scope: string): Promise<StagedBlob[]> {
    try {
      return await access('readonly', (store) =>
        store.getAll(downloadRange(scope)),
      );
    } catch {
      return [];
    }
  },
  async stage(scope: string, rows: StagedBlob[]): Promise<void> {
    if (!rows.length) return;
    try {
      await access('readwrite', (store) => {
        let last: IDBRequest<IDBValidKey> | undefined;
        for (const row of rows)
          last = store.put(row, ['download', scope, row[0]]);
        return last!;
      });
    } catch {
      // Private browsing and storage pressure can disable durable resume.
      // Only already verified rows may be re-fetched. Never skip a body.
    }
  },
  async finishDownload(scope: string): Promise<void> {
    try {
      await access('readwrite', (store) => store.delete(downloadRange(scope)));
    } catch {
      // A later completed sync can evict the remaining checkpoint rows.
    }
  },
  // Version metadata is separate from the disposable content cache.
  async versions(): Promise<{ body: string; checksum: string } | null> {
    try {
      return (await access('readonly', (s) => s.get('tree-versions'))) || null;
    } catch {
      return null;
    }
  },
  async saveVersions(value: { body: string; checksum: string }) {
    try {
      await access('readwrite', (s) => s.put(value, 'tree-versions'));
    } catch {
      /* A complete tree walk is always safe on the next sync. */
    }
  },
  async read(): Promise<SyncCache | null> {
    try {
      return (
        (await access('readonly', (store) => store.get('snapshot'))) || null
      );
    } catch {
      return null;
    }
  },
  async clearBodies(): Promise<void> {
    try {
      await access('readwrite', (store) => store.delete('snapshot'));
    } catch {
      // As with eviction, the optional cache cannot fail a completed sync.
    }
  },
  async write(value: SyncCache): Promise<void> {
    try {
      const blobs = budgetedBodies(value.blobs);
      if (!blobs.length) return await this.clearBodies();
      await access('readwrite', (store) =>
        store.put({ key: value.key, blobs }, 'snapshot'),
      );
    } catch {
      /* A missing/full/evicted cache must never fail a sync. */
    }
  },
};
