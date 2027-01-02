import type { StateEdit } from '../entry-transaction.ts';
import {
  reviewWebUpgrade,
  workspaceDbName,
  workspaceDbVersion,
} from './web-upgrade.ts';
import { originalChanges, compactFlight, expandFlight } from '../merge-base.ts';
import { checkEntryBase } from './web-base-version.ts';
import { readBase, writeBase, preserveBase } from './web-base.ts';
import {
  hasCheckpoints,
  protectRecording,
  sealCheckpoints,
  materializeBackup,
} from './web-checkpoints.ts';
import { AppError } from '../errors.ts';
import { announceWorkspace, broadcastWorkspace } from './workspace-events.ts';
import { clone, uid, validateWorkspace, type Workspace } from '../core.ts';
import { initialState, type LocalState } from '../local-state.ts';
import {
  localBackup,
  expiredBackupIds,
  isBackupId,
  nextBackupTimestamp,
  type BackupInfo,
} from '../local-backup.ts';
import { sameContent, sameWorkspaceContent } from '../content-equal.ts';
import type { StoreReadOptions } from './index.ts';

import {
  STORES,
  upgradeEntries,
  request,
  fullWorkspace,
  saveFullWorkspace,
  snapshotEntries,
  readView,
  writeRecording,
  historyPages,
  readViewEntry,
  readViewRange,
  rangeRows,
  rebuildEntries,
  intersects,
  type Header,
  type StorageVersion,
  type EntryQuery,
} from './web-entries.ts';

// v2 moves entries into an indexed object store. A v1 client cannot open
// the split format. The first successful transaction converts a legacy
// record atomically, so an aborted conversion leaves the old body intact.
const ACTIVE = 'active';
const BASELINE = 'baseline';
const FLIGHT = 'flight';
const JOIN_BACKUPS = 'joinBackups';

type LoadContext = {
  state: LocalState;
  baselineLoaded: boolean;
  baselineAssigned: boolean;
  baselineValue: Workspace | null;
  joinLoaded: boolean;
  joinAssigned: boolean;
  joinValue: LocalState['joinBackups'];
  flightJson: string | null;
  storedDirty: boolean | undefined;
  storedHasBaseline: boolean;
  sparseBase?: boolean;
  storedHasJoin: boolean;
  legacy: boolean;
  split?: boolean;
};

let dbPromise: Promise<IDBDatabase> | null = null;
export function database() {
  if (!dbPromise) {
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      let r: IDBOpenDBRequest;
      try {
        r = indexedDB.open(workspaceDbName, workspaceDbVersion);
      } catch {
        reject(new AppError('storage.open'));
        return;
      }
      r.onupgradeneeded = () => upgradeEntries(r.result, r.transaction);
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

/** Attach a lazy slot: reading an unloaded cold body fails loudly (so tests
 * catch any caller that forgot `withBaseline`/`withJoinBackups`), while
 * assigning a new value marks it for writing. */
function defineSlot<K extends 'baseline' | 'joinBackups'>(
  target: LocalState,
  key: K,
  loaded: boolean,
  initial: LocalState[K],
  optionName: string,
  onAssign: (value: LocalState[K]) => void,
) {
  // Keep already-loaded slots as plain data properties so callers and
  // deepEqual see an ordinary object; guard only genuinely unloaded slots.
  if (loaded) {
    target[key] = initial;
    return;
  }
  let value = initial;
  let isLoaded = false;
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get() {
      if (!isLoaded)
        throw new Error(
          `LocalState.${key} was not loaded; pass { ${optionName}: true }`,
        );
      return value;
    },
    set(next: LocalState[K]) {
      value = next;
      isLoaded = true;
      onAssign(next);
    },
  });
}

/** Read a cold slot defensively: callers may replace the accessor with a plain
 * property (`delete s[k]; Object.assign(s, ...)`), which must still persist. */
function slotState<K extends 'baseline' | 'joinBackups'>(
  state: LocalState,
  key: K,
  loaded: boolean,
  assigned: boolean,
  value: LocalState[K],
): { loaded: boolean; assigned: boolean; value: LocalState[K] } {
  const desc = Object.getOwnPropertyDescriptor(state, key);
  if (!desc || 'value' in desc)
    return {
      loaded: true,
      assigned: true,
      value: (desc
        ? state[key]
        : key === 'baseline'
          ? null
          : undefined) as LocalState[K],
    };
  return { loaded, assigned, value };
}

function cloneWithSlots(ctx: LoadContext): LocalState {
  const { state } = ctx;
  const baseline = slotState(
    state,
    'baseline',
    ctx.baselineLoaded,
    ctx.baselineAssigned,
    ctx.baselineValue,
  );
  const join = slotState(
    state,
    'joinBackups',
    ctx.joinLoaded,
    ctx.joinAssigned,
    ctx.joinValue,
  );
  const plain: Record<string, unknown> = {};
  for (const key of Object.keys(state)) {
    if (key === 'baseline' || key === 'joinBackups') continue;
    plain[key] = (state as unknown as Record<string, unknown>)[key];
  }
  delete plain.hasBaseline;
  delete plain.hasFlight;
  delete plain.hasJoinBackups;
  const copy = clone(plain) as LocalState;
  if (baseline.loaded) copy.baseline = clone(baseline.value);
  else defineSlot(copy, 'baseline', false, null, 'withBaseline', () => {});
  if (join.loaded) {
    if (join.value !== undefined) copy.joinBackups = clone(join.value);
  } else {
    defineSlot(
      copy,
      'joinBackups',
      false,
      undefined,
      'withJoinBackups',
      () => {},
    );
  }
  return copy;
}

async function loadState(
  store: IDBObjectStore,
  options: StoreReadOptions & { forceBackup?: boolean },
): Promise<LoadContext | null> {
  const raw = await request<Record<string, unknown> | undefined>(
    store.get(ACTIVE),
  );
  if (!raw) return null;
  const split = !!raw.storage;
  if (raw.storage) {
    raw.workspace = await fullWorkspace(
      store.transaction,
      raw.storage as StorageVersion,
    );
    delete raw.storage;
  }
  // Legacy records carried the cold bodies inline inside 'active'.
  const legacy = 'baseline' in raw || 'flight' in raw || 'joinBackups' in raw;
  const due = options.forceBackup === true;
  const wantBaseline =
    legacy || !!options.withBaseline || due || !!raw.hasFlight;
  // Earlier versions stored full pre-join copies. Keep them cold except
  // when explicitly opening recovery data or an old checkpoint.
  const wantJoin = legacy || !!options.withJoinBackups || due;
  const hasBaseline = legacy ? raw.baseline != null : !!raw.hasBaseline;
  const hasFlight = legacy ? raw.flight != null : !!raw.hasFlight;
  const hasJoin = legacy
    ? Array.isArray(raw.joinBackups) && raw.joinBackups.length > 0
    : !!raw.hasJoinBackups;

  const [baseline, flight, joinBackups] = await Promise.all([
    !legacy && wantBaseline && hasBaseline
      ? request<Workspace | undefined>(store.get(BASELINE))
      : undefined,
    !legacy && hasFlight
      ? request<string | undefined>(store.get(FLIGHT))
      : undefined,
    !legacy && wantJoin && hasJoin
      ? request<string | undefined>(store.get(JOIN_BACKUPS))
      : undefined,
  ]);

  if (
    !legacy &&
    ((wantBaseline && hasBaseline && !baseline) ||
      (hasFlight && !flight) ||
      (wantJoin && hasJoin && !joinBackups))
  )
    throw new AppError('storage.journal');
  const hot = { ...raw } as Record<string, unknown>;
  delete hot.baseline;
  delete hot.flight;
  delete hot.joinBackups;
  delete hot.hasBaseline;
  delete hot.sparseBase;
  delete hot.hasFlight;
  delete hot.uploadCheckpoint;
  delete hot.hasJoinBackups;
  const state = hot as unknown as LocalState;
  if (state.workspace.templates === undefined) state.workspace.templates = [];
  state.flight = legacy
    ? ((raw.flight as LocalState['flight']) ?? null)
    : flight
      ? (JSON.parse(flight) as LocalState['flight'])
      : null;

  const baselineLoaded =
    legacy || !hasBaseline || (wantBaseline && hasBaseline);
  const baselineValue: Workspace | null = legacy
    ? ((raw.baseline as Workspace | null) ?? null)
    : baseline
      ? await readBase(store, state.workspace, baseline)
      : null;
  if (baselineValue && baselineValue.templates === undefined)
    baselineValue.templates = [];
  if (state.flight)
    state.flight = expandFlight(state.flight, baselineValue, checkEntryBase);
  const checkpoint = raw.uploadCheckpoint as Header['uploadCheckpoint'];
  if (
    checkpoint &&
    state.flight?.batchId === checkpoint.batchId &&
    state.flight.upload
  )
    state.flight.upload = checkpoint.progress;
  const joinLoaded = legacy || !hasJoin || (wantJoin && hasJoin);
  const joinValue: LocalState['joinBackups'] = legacy
    ? (raw.joinBackups as LocalState['joinBackups'])
    : joinBackups
      ? (JSON.parse(joinBackups) as LocalState['joinBackups'])
      : undefined;

  const ctx: LoadContext = {
    state,
    baselineLoaded,
    baselineAssigned: false,
    baselineValue,
    joinLoaded,
    joinAssigned: false,
    joinValue,
    flightJson: state.flight ? JSON.stringify(state.flight) : null,
    storedDirty: typeof raw.dirty === 'boolean' ? raw.dirty : undefined,
    storedHasBaseline: hasBaseline,
    sparseBase: !!raw.sparseBase,
    storedHasJoin: hasJoin,
    legacy,
    split,
  };
  defineSlot(
    state,
    'baseline',
    baselineLoaded,
    baselineValue,
    'withBaseline',
    (value) => {
      ctx.baselineLoaded = true;
      ctx.baselineAssigned = true;
      ctx.baselineValue = value;
    },
  );
  if (joinLoaded) {
    if (joinValue !== undefined) state.joinBackups = joinValue;
  } else {
    defineSlot(
      state,
      'joinBackups',
      false,
      undefined,
      'withJoinBackups',
      (value) => {
        ctx.joinLoaded = true;
        ctx.joinAssigned = true;
        ctx.joinValue = value;
      },
    );
  }
  return ctx;
}

// Stored blobs are already JSON strings.
async function saveState(
  store: IDBObjectStore,
  ctx: LoadContext,
  previous?: ReturnType<typeof snapshotEntries>,
) {
  const { state } = ctx;
  const baselineSlot = slotState(
    state,
    'baseline',
    ctx.baselineLoaded,
    ctx.baselineAssigned,
    ctx.baselineValue,
  );
  const joinSlot = slotState(
    state,
    'joinBackups',
    ctx.joinLoaded,
    ctx.joinAssigned,
    ctx.joinValue,
  );
  const baseline = baselineSlot.loaded ? baselineSlot.value : null;
  const joinBackups = joinSlot.loaded ? joinSlot.value : undefined;
  const hot: Record<string, unknown> = {};
  for (const key of Object.keys(state)) {
    if (key === 'baseline' || key === 'joinBackups') continue;
    hot[key] = (state as unknown as Record<string, unknown>)[key];
  }
  delete hot.flight;
  // `dirty` lets workspaceDirty() answer without loading the baseline copy.
  // Whenever the baseline is in memory we recompute it exactly; otherwise we
  // keep the caller's flag or the previously stored one.
  if (baselineSlot.loaded)
    hot.dirty = !baseline || !sameWorkspaceContent(state.workspace, baseline);
  else if (typeof state.dirty === 'boolean') hot.dirty = state.dirty;
  else if (ctx.storedDirty !== undefined) hot.dirty = ctx.storedDirty;
  if (typeof hot.dirty === 'boolean') state.dirty = hot.dirty as boolean;
  hot.hasBaseline = baselineSlot.loaded
    ? baseline != null
    : ctx.storedHasBaseline;
  hot.sparseBase = baselineSlot.loaded ? !!baseline : !!ctx.sparseBase;
  hot.hasFlight = !!state.flight;
  if (state.flight?.upload)
    hot.uploadCheckpoint = {
      batchId: state.flight.batchId,
      progress: state.flight.upload,
    };
  hot.hasJoinBackups = joinSlot.loaded
    ? !!joinBackups?.length
    : ctx.storedHasJoin;
  delete hot.workspace;
  const storage = await saveFullWorkspace(store.transaction, state, previous);
  hot.storage = storage;
  store.put(hot, ACTIVE);

  if (ctx.legacy || baselineSlot.loaded || baselineSlot.assigned) {
    writeBase(store, state.workspace, baseline, storage.stamp);
  }
  const flightJson = state.flight ? JSON.stringify(state.flight) : null;
  if (
    ctx.legacy ||
    flightJson !== ctx.flightJson ||
    (!!state.flight && baselineSlot.loaded)
  ) {
    if (state.flight)
      store.put(JSON.stringify(compactFlight(state.flight, baseline)), FLIGHT);
    else store.delete(FLIGHT);
  }
  if (ctx.legacy || joinSlot.loaded || joinSlot.assigned) {
    if (joinBackups?.length)
      store.put(JSON.stringify(joinBackups), JOIN_BACKUPS);
    else store.delete(JOIN_BACKUPS);
  }
}

type Recording = {
  prior: LocalState;
  deferSync: boolean;
  scope?: import('../entry-transaction.ts').EntryScope;
};
export async function transact(
  change: StateEdit,
  options: { forceBackup?: boolean } & StoreReadOptions = {},
  recording?: Recording,
): Promise<LocalState> {
  const db = await database();
  const tx = db.transaction(STORES, 'readwrite');
  const store = tx.objectStore('state');
  // Request errors bubble before rollback, when tx.error can still be null.
  // Wait for a terminal event even if an outstanding read fails during abort.
  const committed = new Promise<boolean>((resolve) => {
    tx.oncomplete = () => resolve(true);
    tx.onabort = () => resolve(false);
  });
  let ctx: LoadContext;
  let projection: LocalState | null = null;
  try {
    const items: BackupInfo[] =
      (await request<BackupInfo[] | undefined>(store.get('backup-index'))) ||
      [];
    const due = options.forceBackup === true;
    if (recording) {
      const prior = recording.prior.workspace.entryWindow
        ? recording.prior
        : await readView(tx, Date.now());
      if (
        prior &&
        (prior.revision !== recording.prior.revision ||
          prior.workspace.manifest.workspaceId !==
            recording.prior.workspace.manifest.workspaceId)
      )
        throw new AppError('entryEdit.changed');
      if (prior)
        projection = await writeRecording(
          tx,
          prior,
          change,
          recording.deferSync,
          recording.scope,
          recording.prior,
          (catalog, count, previous) =>
            protectRecording(
              store,
              items,
              due,
              catalog,
              count,
              previous,
              prior,
            ),
        );
    }
    if (!projection) {
      const loaded = await loadState(store, {
        ...options,
        forceBackup: due,
        withBaseline: options.withBaseline || hasCheckpoints(items),
      });
      if (loaded) {
        ctx = loaded;
      } else {
        const fresh = initialState();
        ctx = {
          state: fresh,
          baselineLoaded: true,
          baselineAssigned: false,
          baselineValue: null,
          joinLoaded: true,
          joinAssigned: false,
          joinValue: undefined,
          flightJson: null,
          storedDirty: undefined,
          storedHasBaseline: false,
          storedHasJoin: false,
          legacy: true,
        };
      }
      const { state } = ctx;
      if (hasCheckpoints(items)) await sealCheckpoints(store, items, state);
      const oldId = state.workspace.manifest.workspaceId;
      const preserve =
        ctx.sparseBase && !ctx.baselineLoaded ? clone(state.workspace) : null;
      const previous = loaded?.split
        ? snapshotEntries(state.workspace)
        : undefined;
      // Only the explicit local snapshot API writes a legacy checkpoint.
      const original = due ? cloneWithSlots(ctx) : null;
      if (recording) {
        if (
          state.revision !== recording.prior.revision ||
          oldId !== recording.prior.workspace.manifest.workspaceId
        )
          throw new AppError('entryEdit.changed');
        const guarded = state.conflicts
          .filter((c) => c.collection === 'entries')
          .map(
            (c) =>
              [
                c.entityId,
                clone(state.workspace.entries.find((e) => e.id === c.entityId)),
              ] as const,
          );
        await change(state);
        for (const [id, e] of guarded)
          if (
            !sameContent(
              e,
              state.workspace.entries.find((item) => item.id === id),
            )
          )
            throw new AppError('entryEdit.conflict');
        state.revision++;
        state.dirty = true;
        if (!recording.deferSync)
          state.localRevision = (state.localRevision || 0) + 1;
      } else await change(state);
      validateWorkspace(state.workspace);
      if (original) {
        const at = nextBackupTimestamp(items),
          id = `${String(at).padStart(13, '0')}-${uid()}.json`;
        const raw = JSON.stringify(
          localBackup(original.workspace, original, new Date(at).toISOString()),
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
      // The very first in-flight write can arrive through an ordinary
      // transaction. Anchor it to the pre-transaction base before persisting
      // the candidate, even if the caller had no reason to open that slot.
      if (
        state.flight &&
        ctx.storedHasBaseline &&
        !ctx.baselineLoaded &&
        !ctx.baselineAssigned
      ) {
        const header = await request(store.get(BASELINE));
        if (!header) throw new AppError('storage.journal');
        state.baseline = await readBase(
          store,
          preserve ?? state.workspace,
          header,
        );
      }
      if (
        preserve &&
        !slotState(
          state,
          'baseline',
          ctx.baselineLoaded,
          ctx.baselineAssigned,
          ctx.baselineValue,
        ).loaded
      ) {
        if (oldId !== state.workspace.manifest.workspaceId)
          throw new AppError('sync.baseInvalid');
        const changes = originalChanges(state.workspace, preserve);
        // A full restore or resolution can edit records without going through
        // the incremental timer path. Never skip that work on a clean ref.
        if (Object.keys(changes).length) state.dirty = true;
        await preserveBase(store, changes);
      }
      await saveState(
        store,
        ctx,
        oldId === state.workspace.manifest.workspaceId ? previous : undefined,
      );
      if (recording) projection = await readView(tx, Date.now());
    }
  } catch (e) {
    try {
      tx.abort();
    } catch {
      // Transaction already aborted.
    }
    await committed;
    if (e instanceof DOMException) throw new AppError('storage.write');
    throw e;
  }
  if (!(await committed)) throw new AppError('storage.write');
  const saved = projection ?? cloneWithSlots(ctx!);
  announceWorkspace(saved);
  broadcastWorkspace();
  return saved;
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
  const tx = db.transaction(STORES, 'readonly'),
    store = tx.objectStore('state');
  const value = await request(store.get('backup:' + id));
  if (typeof value === 'string') return value;
  if (!value) throw new AppError('backup.missing');
  const items = await request<BackupInfo[]>(store.get('backup-index'));
  const info = items?.find((b) => b.id === id);
  const context = await loadState(store, {
    withBaseline: true,
    withJoinBackups: true,
  });
  if (!info || !context) throw new AppError('backup.invalid');
  return materializeBackup(store, info, context.state);
}

export async function createLocalBackup(): Promise<void> {
  await readState();
  await transact(() => {}, { forceBackup: true });
}

export async function readState(
  options: StoreReadOptions = { withBaseline: true, withJoinBackups: true },
): Promise<LocalState> {
  const db = await database();
  const tx = db.transaction(STORES, 'readonly');
  const loaded = await loadState(tx.objectStore('state'), options);
  if (loaded) {
    validateWorkspace(loaded.state.workspace);
    return loaded.state;
  }
  return transact(() => {});
}

export async function readRecordingView(todayFirst = false) {
  const db = await database();
  return (
    (await readView(db.transaction(STORES), Date.now(), todayFirst)) ??
    readState()
  );
}
export async function entriesInRange(range: EntryQuery, prior?: LocalState) {
  const db = await database();
  const tx = db.transaction(STORES);
  if (prior) return readViewRange(tx, prior, range);
  const header = await request(tx.objectStore('state').get(ACTIVE));
  if (header?.storage?.index === 1)
    return rangeRows(tx.objectStore('entries'), range);
  return (await readState()).workspace.entries.filter((e) =>
    intersects(e, range),
  );
}
export async function rebuildEntryIndex() {
  const db = await database();
  const tx = db.transaction(STORES, 'readwrite');
  const finished = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new AppError('storage.write'));
  });
  try {
    await rebuildEntries(tx);
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* Already aborted. */
    }
    await finished.catch(() => {});
    throw error;
  }
  await finished;
  broadcastWorkspace();
}
export const webStore = {
  syncStatus: async (change: (s: LocalState) => void, mode?: 'connect') =>
    (await import('./web-bulk.ts')).webSyncStatus(change, mode),
  bulk: async () => (await import('./web-bulk.ts')).webTransfer(),
  reviewUpgrade: reviewWebUpgrade,
  async saveUploadProgress(
    batchId: string,
    progress: import('../github-upload.ts').UploadProgress,
    guard: (s: LocalState) => void,
  ) {
    const db = await database();
    const tx = db.transaction(STORES, 'readwrite');
    const store = tx.objectStore('state');
    const header = await request<Header | undefined>(store.get(ACTIVE));
    if (!header?.hasFlight || header.uploadCheckpoint?.batchId !== batchId)
      return false;
    const current = await readView(tx, Date.now(), true);
    if (!current) return false;
    guard(current);
    // The immutable flight and entry bodies never change during staging.
    // Only acknowledge this checkpoint after the entire transaction commits.
    header.uploadCheckpoint = { batchId, progress };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new AppError('storage.journal'));
      store.put(header, ACTIVE);
    });
    return true;
  },
  async entryUploads() {
    const { entryUploads } = await import('./web-entry-upload.ts');
    return entryUploads(database);
  },
  readView: readRecordingView,
  async entry(prior: LocalState, id: string) {
    return readViewEntry(await database(), prior, id);
  },
  async *history(prior: LocalState, signal: AbortSignal) {
    yield* historyPages(await database(), prior, signal);
  },
  range: entriesInRange,
  record: (
    prior: LocalState,
    change: StateEdit,
    deferSync: boolean,
    scope?: Recording['scope'],
  ) =>
    transact(
      change,
      { forceBackup: scope?.protect },
      { prior, deferSync, scope },
    ),
  read: readState,
  transact,
  backups: {
    list: listLocalBackups,
    read: readLocalBackup,
    create: createLocalBackup,
  },
};
