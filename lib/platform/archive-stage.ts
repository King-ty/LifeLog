import type { ArchiveStage } from '../archive-backup.ts';
import { AppError } from '../errors.ts';

// The staging database is separate from both the workspace and sync cache.
// Each page is durable before decompression moves to the next ZIP member.
export async function createArchiveStage(): Promise<ArchiveStage> {
  const key = crypto.randomUUID();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('lifelog-restore-stage-v1', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('pages');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new AppError('storage.write'));
  });
  function access<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
  ) {
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('pages', mode);
      const req = operation(tx.objectStore('pages'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(new AppError('storage.write'));
    });
  }
  const start = Date.now();
  const prefix = [start, key];
  try {
    // Reclaim abandoned imports after an interrupted browser or app session.
    await access('readwrite', (store) =>
      store.delete(IDBKeyRange.upperBound([start - 86400000])),
    );
  } catch (e) {
    db.close();
    throw e;
  }
  return {
    async put(i, data) {
      await access('readwrite', (store) => store.put(data, [...prefix, i]));
    },
    async get(i) {
      return access<Uint8Array>('readonly', (store) =>
        store.get([...prefix, i]),
      );
    },
    async dispose() {
      try {
        await access('readwrite', (store) =>
          store.delete(IDBKeyRange.bound(prefix, [...prefix, []])),
        );
      } finally {
        db.close();
      }
    },
  };
}
