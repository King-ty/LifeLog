import { BATCH_BYTES, initialWindow } from '../sync-batches.ts';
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
function selectBodies(blobs: StagedBlob[], limit = SYNC_CACHE_BYTES) {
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
  return { blobs: result, bytes };
}

export function budgetedBodies(blobs: StagedBlob[], limit = SYNC_CACHE_BYTES) {
  return selectBodies(blobs, limit).blobs;
}

// Keep the estimate next to the disposable payload, never inside it.
// The settings page must not clone megabytes just to display a number.
const usageKey = 'snapshot-bytes';

export const syncCache = {
  async bodyBytes(): Promise<number | null> {
    try {
      const bytes: unknown = await access('readonly', (store) =>
        store.get(usageKey),
      );
      if (
        typeof bytes === 'number' &&
        Number.isSafeInteger(bytes) &&
        bytes >= 0 &&
        bytes <= SYNC_CACHE_BYTES
      )
        return bytes;
      // Older installs have no summary. Read and account for the current
      // version under one transaction so a concurrent replacement wins.
      let estimate = 0;
      await access('readwrite', (store) => {
        const request: IDBRequest<SyncCache | undefined> =
          store.get('snapshot');
        request.onsuccess = () => {
          const value = request.result;
          if (!value || !Array.isArray(value.blobs)) return;
          const result = selectBodies(value.blobs);
          estimate = result.bytes;
          if (result.blobs.length !== value.blobs.length) {
            store.put({ key: value.key, blobs: result.blobs }, 'snapshot');
          }
          store.put(estimate, usageKey);
        };
        return request;
      });
      return estimate;
    } catch {
      return null;
    }
  },
  // First-download checkpoints are kept apart from the disposable body
  // cache. They are never consulted without re-reading the authenticated
  // branch and checking each object id against the new tree.
  async *downloadPages(scope: string): AsyncGenerator<StagedBlob[]> {
    // Follow the primary key, not the value, even if a stored row is corrupt.
    const limit = Math.min(initialWindow(), 64);
    let after: IDBValidKey | undefined;
    while (true) {
      const page: StagedBlob[] = [];
      let bytes = 0,
        complete = false;
      try {
        await access('readonly', (store) => {
          const range = after
            ? IDBKeyRange.bound(after, ['download', scope, []], true)
            : downloadRange(scope);
          const req = store.openCursor(range);
          req.onsuccess = () => {
            const c = req.result;
            if (!c) {
              complete = true;
              return;
            }
            const row = c.value;
            const size = typeof row?.[1] === 'string' ? byteLength(row[1]) : 0;
            if (page.length && bytes + size > BATCH_BYTES) return;
            bytes += size;
            page.push(row);
            after = c.primaryKey;
            if (page.length < limit) c.continue();
          };
          return req;
        });
      } catch {
        return;
      }
      if (page.length) yield page;
      if (complete || !page.length) return;
    }
  },
  async download(scope: string): Promise<StagedBlob[]> {
    const rows: StagedBlob[] = [];
    for await (const page of this.downloadPages(scope)) rows.push(...page);
    return rows;
  },
  async stage(scope: string, rows: StagedBlob[]): Promise<boolean> {
    if (!rows.length) return true;
    try {
      await access('readwrite', (store) => {
        let last: IDBRequest<IDBValidKey> | undefined;
        for (const row of rows)
          last = store.put(row, ['download', scope, row[0]]);
        return last!;
      });
      return true;
    } catch {
      return false;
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
      await access('readwrite', (store) => {
        store.delete(usageKey);
        return store.delete('snapshot');
      });
    } catch {
      // As with eviction, the optional cache cannot fail a completed sync.
    }
  },
  async write(value: SyncCache): Promise<StagedBlob[]> {
    const { blobs, bytes } = selectBodies(value.blobs);
    if (!blobs.length) {
      await this.clearBodies();
      return [];
    }
    try {
      await access('readwrite', (store) => {
        store.put(bytes, usageKey);
        return store.put({ key: value.key, blobs }, 'snapshot');
      });
    } catch {
      /* A missing/full/evicted cache must never fail a sync. */
    }
    // Memory and persisted content share a single budget decision, even
    // when persistent storage is unavailable.
    return blobs;
  },
};
