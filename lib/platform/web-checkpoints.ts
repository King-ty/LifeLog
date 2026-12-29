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

type PartialSnapshot = BackupInfo & { originals?: number; anchored?: boolean };
type Original = { position: number; entry: Entry };
type Catalog = Omit<Workspace, 'entries'>;
type Checkpoint = {
  kind: 'entry-checkpoint-v1';
  confirmed?: Pick<
    LocalState,
    'baselineHead' | 'linkedWorkspaceId' | 'linkedRemoteKey'
  >;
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
  prior?: LocalState,
) {
  let changed = false;
  if (due) {
    const at = nextBackupTimestamp(items),
      id = String(at).padStart(13, '0') + '-' + uid() + '.json';
    // With a clean verified base, the pre-edit snapshot is itself that
    // base. Pin its identity before a later incremental upload advances HEAD.
    const confirmed =
      prior &&
      prior.dirty === false &&
      !prior.conflicts.length &&
      prior.baselineHead &&
      prior.linkedWorkspaceId === catalog.manifest.workspaceId &&
      prior.linkedRemoteKey
        ? {
            baselineHead: prior.baselineHead,
            linkedWorkspaceId: prior.linkedWorkspaceId,
            linkedRemoteKey: prior.linkedRemoteKey,
          }
        : undefined;
    const checkpoint: Checkpoint = {
      ...(confirmed ? { confirmed } : {}),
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
      ...(confirmed ? { anchored: true } : {}),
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
    !!info.anchored !== !!snapshot.confirmed ||
    rows.length !== info.originals
  )
    throw new AppError('backup.invalid');
  const entries = active.workspace.entries.slice(0, snapshot.count);
  for (const row of rows) {
    if (entries[row.position]?.id !== row.entry.id)
      throw new AppError('backup.invalid');
    entries[row.position] = row.entry;
  }
  const workspace = { ...snapshot.catalog, entries };
  const recovery = snapshot.confirmed
    ? {
        ...snapshot.confirmed,
        baseline: workspace,
        flight: null,
        conflicts: [],
        joinBackups: active.joinBackups,
      }
    : active;
  return JSON.stringify(localBackup(workspace, recovery, snapshot.at), null, 2);
}
export function canAdvanceHead(items: PartialSnapshot[]) {
  return items.every(
    (info) => info.originals === undefined || info.anchored === true,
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
    delete info.anchored;
    info.bytes = new Blob([text]).size;
  }
  store.put(items, 'backup-index');
}
