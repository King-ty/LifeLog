import { DEVICE_KEYS } from '../device-settings.ts';
import type { TemporaryBatch } from '../temporary-timers.ts';

// Independent of the workspace transaction (a restore may hold that writer).
// A single read/write transaction also serializes edits from other windows.
async function update<T>(change: (batch: TemporaryBatch) => T): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DEVICE_KEYS.temporaryTimers, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pending');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('pending', 'readwrite');
      const store = tx.objectStore('pending');
      const request = store.get('batch');
      let result: T;
      request.onsuccess = () => {
        try {
          const batch: TemporaryBatch = request.result ?? { timers: [] };
          const before = JSON.stringify(batch);
          result = change(batch);
          if (before === JSON.stringify(batch)) return;
          if (batch.timers.length) store.put(batch, 'batch');
          else store.delete('batch');
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// A second tab must not adopt timers while this one is previewing a backup.
// Finish in-flight clicks before moving from mobile startup to the main app.
let tail = Promise.resolve();
function session(work: (available: boolean) => Promise<void>) {
  const next = tail.then(async () =>
    typeof navigator !== 'undefined' && navigator.locks
      ? await navigator.locks.request(
          DEVICE_KEYS.temporaryTimers,
          { ifAvailable: true },
          (lock) => work(!!lock),
        )
      : await work(true),
  );
  tail = next.catch(() => {});
  return next;
}
export const temporaryTimers = { update, session };
