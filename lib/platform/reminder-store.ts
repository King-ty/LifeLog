import { DEVICE_KEYS } from '../device-settings.ts';
import type { ReminderLedger } from '../reminders.ts';
// A separate device-local store keeps delivery state out of portable Git data.
// IndexedDB write transactions serialize notification claims across tabs.
export async function reminderTransaction<T>(
  key: string,
  fn: (ledger: ReminderLedger) => T,
): Promise<{ ledger: ReminderLedger; result: T }> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DEVICE_KEYS.reminderDatabase, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('devices');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return new Promise((resolve, reject) => {
    const tx = db.transaction('devices', 'readwrite'),
      store = tx.objectStore('devices');
    let ledger: ReminderLedger, result: T;
    const request = store.get(key);
    request.onsuccess = () => {
      try {
        ledger = request.result || { enabled: false, receipts: {} };
        result = fn(ledger);
        store.put(ledger, key);
      } catch (e) {
        tx.abort();
        reject(e);
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve({ ledger, result });
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('无法保存提醒状态'));
    };
  });
}
