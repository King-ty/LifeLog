import { uid, type Entry, type Workspace } from '../core.ts';
import type { LocalState } from '../local-state.ts';
import { AppError } from '../errors.ts';
import {
  localBackup,
  expiredBackupIds,
  nextBackupTimestamp,
  type BackupInfo,
} from '../local-backup.ts';
import { request } from './web-entries.ts';

type PartialSnapshot = BackupInfo & { originals?: number };
type Original = { position: number; entry: Entry };
type Catalog = Omit<Workspace, 'entries'>;
type Checkpoint = {
  kind: 'entry-checkpoint-v1';
  catalog: Catalog;
  workspaceId: string;
  at: string;
  count: number;
};
const rowKey = (id: string, pos: number) => ['original', id, pos];
function originals(id: string) {
  return IDBKeyRange.bound(rowKey(id, 0), rowKey(id, Number.MAX_SAFE_INTEGER));
}
const sizeOf = (v: unknown) => new Blob([JSON.stringify(v)]).size;

// Recording transactions only append or replace entries in place, and never
// change the recovery slots. Capture the catalog and each original once.
// Full transactions must seal all open snapshots before changing those slots,
// replacing rows, or reordering the workspace.
export async function protectRecording(
  store: IDBObjectStore,
  items: PartialSnapshot[],
  due: boolean,
  catalog: Catalog,
  count: number,
  previous: Original[],
) {
  let changed = false;
  if (due) {
    const at = nextBackupTimestamp(items),
      id = String(at).padStart(13, '0') + '-' + uid() + '.json';
    const checkpoint: Checkpoint = {
      kind: 'entry-checkpoint-v1',
      catalog,
      workspaceId: catalog.manifest.workspaceId,
      at: new Date(at).toISOString(),
      count,
    };
    store.add(checkpoint, 'backup:' + id);
    items.unshift({
      id,
      createdAt: checkpoint.at,
      entries: count,
      bytes: sizeOf(checkpoint),
      originals: 0,
    });
    const expired = new Set(expiredBackupIds(items));
    for (const id of expired) {
      store.delete('backup:' + id);
      store.delete(originals(id));
    }
    items = items.filter((b) => !expired.has(b.id));
    changed = true;
  }
  await Promise.all(
    items.map(async (info) => {
      if (info.originals === undefined) return;
      await Promise.all(
        previous
          .filter((row) => row.position < info.entries)
          .map(async (row) => {
            const k = rowKey(info.id, row.position);
            if ((await request(store.getKey(k))) !== undefined) return;
            const original = { position: row.position, entry: row.entry };
            store.add(original, k);
            info.originals = (info.originals || 0) + 1;
            info.bytes += sizeOf(original);
            changed = true;
          }),
      );
    }),
  );
  if (changed) store.put(items, 'backup-index');
}
export async function materializeBackup(
  store: IDBObjectStore,
  info: PartialSnapshot,
  active: LocalState,
) {
  const [snapshot, rows] = await Promise.all([
    request<Checkpoint | undefined>(store.get('backup:' + info.id)),
    request<Original[]>(store.getAll(originals(info.id))),
  ]);
  if (
    !snapshot ||
    snapshot.kind !== 'entry-checkpoint-v1' ||
    snapshot.workspaceId !== active.workspace.manifest.workspaceId ||
    snapshot.count !== info.entries ||
    active.workspace.entries.length < snapshot.count ||
    snapshot.at !== info.createdAt ||
    rows.length !== info.originals
  )
    throw new AppError('backup.invalid');
  const entries = active.workspace.entries.slice(0, snapshot.count);
  for (const row of rows) {
    if (entries[row.position]?.id !== row.entry.id)
      throw new AppError('backup.invalid');
    entries[row.position] = row.entry;
  }
  return JSON.stringify(
    localBackup({ ...snapshot.catalog, entries }, active, snapshot.at),
    null,
    2,
  );
}
export function hasCheckpoints(items: PartialSnapshot[]) {
  return items.some((b) => b.originals !== undefined);
}
export async function sealCheckpoints(
  store: IDBObjectStore,
  items: PartialSnapshot[],
  state: LocalState,
) {
  for (const info of items) {
    if (info.originals === undefined) continue;
    const text = await materializeBackup(store, info, state);
    store.put(text, 'backup:' + info.id);
    store.delete(originals(info.id));
    delete info.originals;
    info.bytes = new Blob([text]).size;
  }
  store.put(items, 'backup-index');
}
