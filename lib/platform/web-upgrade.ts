import { validateWorkspace, type Workspace } from '../core.ts';
import { DAY_FEATURE } from '../entry-path.ts';
import { AppError } from '../errors.ts';
import { sameWorkspaceContent } from '../content-equal.ts';
import type { LocalState } from '../local-state.ts';
import { writeBase } from './web-base.ts';
import {
  STORES,
  request,
  upgradeEntries,
  saveFullWorkspace,
  fullWorkspace,
  type StorageVersion,
} from './web-entries.ts';

export const workspaceDbName = 'timeflow-workspaces-v1';
export const workspaceDbVersion = 3;

type Previous = LocalState & {
  hasBaseline?: boolean;
  hasJoinBackups?: boolean;
  hasFlight?: boolean;
  storage?: StorageVersion;
  sparseBase?: boolean;
};

function dayWorkspace(original: Workspace) {
  const manifest = original.manifest;
  return validateWorkspace({
    ...original,
    manifest: {
      ...manifest,
      requiredFeatures: Array.from(
        new Set([...manifest.requiredFeatures, DAY_FEATURE]),
      ),
    },
  });
}

// The v0.4.1 store has an inline workspace and a separate, full baseline.
// Some clients have already advanced the DB version without converting the
// workspace. The manifest, not the DB version, decides whether consent is due.
async function previous(store: IDBObjectStore) {
  const header = await request<Previous | undefined>(store.get('active'));
  if (!header) return null;
  const catalog = header.storage
    ? await request<Workspace>(store.get('catalog'))
    : header.workspace;
  const manifest = catalog?.manifest;
  if (!manifest || !Array.isArray(manifest.requiredFeatures))
    throw new AppError('migration.invalid');
  if (manifest.requiredFeatures.includes(DAY_FEATURE)) return null;
  const key = JSON.stringify([
    manifest.workspaceId,
    header.deviceId,
    header.revision,
    header.connectionRevision,
    header.storage?.stamp,
  ]);
  return { header, key };
}

async function convert(tx: IDBTransaction, expected: string) {
  const store = tx.objectStore('state');
  const prior = await previous(store);
  if (!prior || prior.key !== expected) throw new AppError('migration.changed');
  const { header } = prior;
  if (
    header.flight ||
    header.hasFlight ||
    header.historyRemaining ||
    header.syncOwner ||
    header.conflicts?.length ||
    header.recoveryPending
  )
    throw new AppError('migration.pending');
  const original = header.storage
    ? await fullWorkspace(tx, header.storage)
    : header.workspace;
  const oldBase = header.hasBaseline
    ? await request<Workspace>(store.get('baseline'))
    : header.baseline;
  if (header.hasBaseline && !oldBase) throw new AppError('sync.baseInvalid');
  // Preserve the original state in this same transaction, before validation
  // fills optional fields. Never silently replace an earlier recovery copy.
  store.add(
    {
      header,
      workspace: header.storage ? original : undefined,
      baseline: oldBase,
    },
    'before-entry-days-v1',
  );
  const workspace = dayWorkspace(original);
  const base = oldBase ? dayWorkspace(oldBase) : null;
  if (base && base.manifest.workspaceId !== workspace.manifest.workspaceId)
    throw new AppError('sync.baseInvalid');
  const {
    workspace: _body,
    baseline: _baseline,
    flight: _flight,
    joinBackups,
    ...hot
  } = header;
  if (joinBackups?.length)
    store.put(JSON.stringify(joinBackups), 'joinBackups');
  hot.baselineHead = null;
  hot.revision++;
  hot.localRevision = (header.localRevision ?? header.revision) + 1;
  hot.hasBaseline = !!base;
  hot.sparseBase = !!base;
  hot.dirty = !base || !sameWorkspaceContent(workspace, base);
  delete hot.approvedTarget;
  if (hot.remote) hot.autoSync = false;
  const storage = await saveFullWorkspace(tx, {
    ...header,
    ...hot,
    workspace,
    baseline: base,
  });
  writeBase(store, workspace, base, storage.stamp);
  store.put(
    {
      ...hot,
      storage,
      hasFlight: false,
      hasJoinBackups: !!(joinBackups?.length || header.hasJoinBackups),
    },
    'active',
  );
}

function apply(expected: string) {
  return new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open(workspaceDbName, workspaceDbVersion);
    let upgrading = false,
      cancelled = false;
    const fail = (error: unknown) => {
      cancelled = true;
      reject(error);
    };
    const run = (tx: IDBTransaction) => {
      tx.onabort = () => fail(new AppError('storage.write'));
      tx.oncomplete = () => {
        if (!upgrading) resolve();
      };
      void convert(tx, expected).catch((error: unknown) => {
        fail(error);
        // An IndexedDB request error may already have aborted the transaction.
        try {
          tx.abort();
        } catch (reason) {
          if (
            !(
              reason instanceof DOMException &&
              reason.name === 'InvalidStateError'
            )
          )
            fail(reason);
        }
      });
    };
    opening.onblocked = () => fail(new AppError('storage.busy'));
    opening.onerror = () => fail(new AppError('storage.open'));
    opening.onupgradeneeded = () => {
      const tx = opening.transaction!;
      if (cancelled) {
        tx.abort();
        return;
      }
      upgrading = true;
      upgradeEntries(opening.result, tx);
      run(tx);
    };
    opening.onsuccess = () => {
      const db = opening.result;
      try {
        if (cancelled) return;
        if (upgrading) resolve();
        else run(db.transaction(STORES, 'readwrite'));
      } catch (error) {
        fail(error);
      } finally {
        db.close();
      }
    };
  });
}

export function reviewWebUpgrade() {
  return new Promise<{ remote: boolean; apply: () => Promise<void> } | null>(
    (resolve, reject) => {
      // Never ask IndexedDB to change an existing version just to inspect it.
      const opening = indexedDB.open(workspaceDbName);
      let empty = false;
      opening.onupgradeneeded = () => {
        empty = true;
        opening.transaction!.abort();
      };
      opening.onerror = () =>
        empty ? resolve(null) : reject(new AppError('storage.open'));
      opening.onsuccess = () => {
        const db = opening.result;
        try {
          void previous(
            db.transaction('state', 'readonly').objectStore('state'),
          )
            .then((result) => {
              if (!result) {
                resolve(null);
                return;
              }
              const { key, header } = result;
              resolve({ remote: !!header.remote, apply: () => apply(key) });
            })
            .catch(reject);
        } catch (error) {
          reject(error);
        } finally {
          db.close();
        }
      };
    },
  );
}
