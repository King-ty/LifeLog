import { DEVICE_KEYS } from '../device-settings.ts';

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

export const syncCache = {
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
      await access('readwrite', (store) => store.put(value, 'snapshot'));
    } catch {
      /* A missing/full/evicted cache must never fail a sync. */
    }
  },
};
