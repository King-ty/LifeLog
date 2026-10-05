import { AppError } from '../errors.ts';
import { announceWorkspace, broadcastWorkspace } from './workspace-events.ts';
import {
  clone,
  uid,
  validateWorkspace,
  workspaceFingerprint,
} from '../core.ts';
import { initialState, type LocalState } from '../local-state.ts';
import {
  localBackup,
  shouldCreateBackup,
  expiredBackupIds,
  isBackupId,
  nextBackupTimestamp,
  type BackupInfo,
} from '../local-backup.ts';
let dbPromise: Promise<IDBDatabase> | null = null;
function database() {
  if (!dbPromise) {
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      let r: IDBOpenDBRequest;
      try {
        r = indexedDB.open('timeflow-workspaces-v1', 1);
      } catch {
        reject(new AppError('storage.open'));
        return;
      }
      r.onupgradeneeded = () => r.result.createObjectStore('state');
      r.onsuccess = () => {
        const db = r.result;
        const invalidate = () => {
          if (dbPromise === opening) dbPromise = null;
        };
        db.onclose = invalidate;
        db.onversionchange = () => {
          invalidate();
          db.close();
        };
        resolve(db);
      };
      r.onerror = () => reject(new AppError('storage.open'));
    });
    dbPromise = opening;
    // A temporary storage/permission failure must not poison this tab forever.
    // Retry only opening the connection; never replay an uncertain mutation.
    void opening.catch(() => {
      if (dbPromise === opening) dbPromise = null;
    });
  }
  return dbPromise;
}
export async function transact(
  change: (state: LocalState) => void,
  options: { forceBackup?: boolean } = {},
): Promise<LocalState> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('state', 'readwrite');
    const store = tx.objectStore('state');
    const index = store.get('backup-index');
    const r = store.get('active');
    let result: LocalState;
    let failure: unknown;
    r.onsuccess = () => {
      try {
        result = r.result || initialState();
        validateWorkspace(result.workspace);
        const items: BackupInfo[] = index.result || [];
        const oldId = result.workspace.manifest.workspaceId;
        // Clone only when a snapshot is due; ordinary draft/sync writes stay cheap.
        const due = shouldCreateBackup(items, Date.now(), options.forceBackup);
        const original = r.result && due ? clone(result) : null;
        // Imports/replacements are forced by their caller; cross-workspace joins
        // already carry their own recovery snapshot.
        change(result);
        validateWorkspace(result.workspace);
        if (
          original &&
          (options.forceBackup ||
            oldId !== result.workspace.manifest.workspaceId ||
            workspaceFingerprint(original.workspace) !==
              workspaceFingerprint(result.workspace))
        ) {
          const at = nextBackupTimestamp(items),
            id = `${String(at).padStart(13, '0')}-${uid()}.json`;
          const raw = JSON.stringify(
            localBackup(
              original.workspace,
              original,
              new Date(at).toISOString(),
            ),
            null,
            2,
          );
          const next = [
            ...items,
            {
              id,
              createdAt: new Date(at).toISOString(),
              entries: original.workspace.entries.length,
              bytes: new Blob([raw]).size,
            },
          ];
          const expired = new Set(expiredBackupIds(next));
          store.put(raw, 'backup:' + id);
          for (const key of expired) store.delete('backup:' + key);
          store.put(
            next
              .filter((v) => !expired.has(v.id))
              .sort((a, b) => b.id.localeCompare(a.id)),
            'backup-index',
          );
        }
        store.put(result, 'active');
      } catch (e) {
        failure = e;
        tx.abort();
      }
    };
    tx.oncomplete = () => {
      const saved = clone(result);
      announceWorkspace(saved);
      broadcastWorkspace();
      resolve(saved);
    };
    tx.onabort = () => reject(failure || new AppError('storage.write'));
    tx.onerror = () => reject(failure || tx.error);
  });
}
export async function listLocalBackups(): Promise<BackupInfo[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const r = db
      .transaction('state', 'readonly')
      .objectStore('state')
      .get('backup-index');
    r.onsuccess = () => resolve(r.result || []);
    r.onerror = () => reject(r.error);
  });
}
export async function readLocalBackup(id: string): Promise<string> {
  if (!isBackupId(id)) throw new AppError('backup.invalid');
  const db = await database();
  return new Promise((resolve, reject) => {
    const r = db
      .transaction('state', 'readonly')
      .objectStore('state')
      .get('backup:' + id);
    r.onsuccess = () =>
      typeof r.result === 'string'
        ? resolve(r.result)
        : reject(new AppError('backup.missing'));
    r.onerror = () => reject(r.error);
  });
}
export async function createLocalBackup(): Promise<void> {
  await readState();
  await transact(() => {}, { forceBackup: true });
}
export async function readState(): Promise<LocalState> {
  const db = await database();
  const state = await new Promise<LocalState | undefined>((resolve, reject) => {
    const tx = db.transaction('state', 'readonly');
    const r = tx.objectStore('state').get('active');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  if (state) {
    validateWorkspace(state.workspace);
    return state;
  }
  return transact(() => {});
}

export const webStore = {
  read: readState,
  transact,
  backups: {
    list: listLocalBackups,
    read: readLocalBackup,
    create: createLocalBackup,
  },
};
