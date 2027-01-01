import { uid, encodeDataFile, type Entry } from '../core.ts';
import { persistedRemote } from '../remote-target.ts';
import { entryPath, readEntryDay } from '../entry-path.ts';
import { initialState, type LocalState } from '../local-state.ts';
import {
  type DesktopSnapshot,
  decodeDesktopState,
  encodeDesktopState,
} from '../desktop-state.ts';
import { emptyCatalog, indexEntryAt, monthCatalogs } from '../file-entries.ts';
import { fileVersion, pagedFileVersion } from '../file-base-version.ts';
import {
  compactBase,
  expandBase,
  sparse,
  type Originals,
} from '../merge-base.ts';
import { sameContent } from '../content-equal.ts';
import { AppError } from '../errors.ts';
import { EntryPages } from '../entry-pages.ts';
import { batches, BATCH_BYTES } from '../sync-batches.ts';
import type { Positioned } from '../archive-backup.ts';
import type {
  BulkSession,
  BulkSource,
  BulkWorkspace,
} from '../bulk-workspace.ts';
import type { NativeInvoke } from './native-store.ts';
import { announceWorkspace } from './workspace-events.ts';

type Inventory = DesktopSnapshot & {
  days: Record<string, string>;
  legacy?: boolean;
};
type Recent = () => Promise<LocalState>;
const stale = () => new AppError('backup.staleReview');
const invalid = () => new AppError('sync.baseInvalid');

function channel(invoke: NativeInvoke) {
  const id = uid();
  return <T>(op: string, args: Record<string, unknown> = {}) =>
    invoke<T>('workspace_transfer', { step: { id, op, ...args } });
}

export async function fileStatus(
  invoke: NativeInvoke,
  recent: Recent,
  change: (s: LocalState) => void,
  mode?: 'connect',
) {
  const call = channel(invoke);
  for (let i = 0; i < 3; i++) {
    const { version, meta } = await call<Inventory>('header');
    if (
      mode &&
      (!meta ||
        meta.baseline ||
        meta.flight ||
        meta.remote ||
        meta.initialUpload ||
        meta.historyProgress ||
        meta.syncOwner)
    )
      throw new AppError('sync.connectionChanged');
    const state = await recent();
    change(state);
    const {
      syncOwner,
      autoBlocked,
      autoBlockedError,
      autoFailures,
      nextAutoAttemptAt,
      approvedTarget,
    } = state;
    const status = {
      ...(mode &&
        state.remote && {
          remote: persistedRemote(state.remote),
          connectionRevision: state.connectionRevision,
          revision: state.revision,
          baselineHead: state.baselineHead,
          lastSyncedAt: state.lastSyncedAt,
        }),
      syncOwner,
      autoBlocked,
      autoBlockedError,
      autoFailures,
      nextAutoAttemptAt,
      approvedTarget,
    };
    if (await call(mode ?? 'status', { expected: version, status })) {
      announceWorkspace(state);
      return state;
    }
  }
  throw stale();
}

// The catalog can be checked first. Defer the monthly checksum until all
// sparse preimages have been applied to the corresponding stable IDs.
async function readBase(
  source: BulkSource,
  packed: unknown,
  table: () => EntryPages,
) {
  if (!packed) return;
  if (!sparse(packed) || !fileVersion(packed.checksum)) throw invalid();
  const delta: Originals = {},
    edits = new Map<string, Entry | null>();
  for (const [name, original] of Object.entries(packed.originals)) {
    if (!name.startsWith('entries/')) delta[name] = original;
    else {
      const id = name.slice(8),
        row = original as Entry | null;
      if (row !== null && row?.id !== id) throw invalid();
      edits.set(id, row);
    }
  }
  const order = { ...packed.order };
  delete order.entries;
  const catalog = expandBase(
    source.state.workspace,
    { ...packed, originals: delta, order, checksum: 'pending' },
    () => 'pending',
  );
  let baseline = source.entries;
  if (edits.size) {
    baseline = table();
    for await (const page of source.entries.pages()) {
      const rows: Positioned[] = [];
      for (const [, entry] of page) {
        const old = edits.has(entry.id) ? edits.get(entry.id) : entry;
        if (old) rows.push([baseline.count + rows.length, old]);
        edits.delete(entry.id);
      }
      await baseline.append(rows);
    }
    for (const page of batches(
      edits.values(),
      (e) => JSON.stringify(e).length * 3,
    )) {
      await baseline.append(
        page.map((e, i) => {
          if (!e) throw invalid();
          return [baseline.count + i, e];
        }),
      );
    }
  }
  await baseline.validate(catalog);
  if ((await pagedFileVersion(catalog, baseline.days())) !== packed.checksum)
    throw invalid();
  source.state.baseline = catalog;
  source.base = baseline;
}

async function writeBase({ state, entries, base }: BulkWorkspace) {
  if (!state.baseline || !base) return null;
  const checksum = await pagedFileVersion(state.baseline, base.days());
  const delta = compactBase(
    state.workspace,
    state.baseline,
    () => checksum,
    'by-id',
  );
  if (base !== entries) {
    for (const id of entries.ids.keys())
      if (!base.ids.has(id)) delta.originals['entries/' + id] = null;
    for await (const page of base.pages()) {
      const current = await entries.select(page.map(([, e]) => e.id));
      for (const [, e] of page) {
        const value = current.get(e.id);
        if (!value || value.updatedAt !== e.updatedAt || !sameContent(value, e))
          delta.originals['entries/' + e.id] = e;
      }
    }
  }
  return delta;
}

export async function fileTransfer(
  invoke: NativeInvoke,
  recent: Recent,
): Promise<BulkSession | undefined> {
  const call = channel(invoke);
  const header = await call<Inventory>('header');
  if (header.legacy) return;
  const previous = header.meta?.baseline;
  // Preserve legacy recovery and pending publication receipts. Those use
  // their own fingerprint and cannot be treated as a checked monthly base.
  if (
    header.meta?.flight ||
    (previous && (!sparse(previous) || !fileVersion(previous.checksum)))
  )
    return;
  let serial = 0,
    closed = false;
  const originals = new WeakMap<BulkSource, Inventory['meta']>();
  function table() {
    const slots: number[] = [];
    return new EntryPages({
      async put(i, body) {
        if (closed || i !== slots.length) throw stale();
        const slot = serial++;
        await call('put', { slot, body });
        slots.push(slot);
      },
      get(i) {
        if (closed || slots[i] === undefined) throw stale();
        return call<string>('get', { slot: slots[i] });
      },
    });
  }
  async function check(source: BulkSource) {
    if (
      closed ||
      !originals.has(source) ||
      !(await call('check', { expected: source.version }))
    )
      throw stale();
  }
  async function current(signal?: AbortSignal): Promise<BulkSource> {
    signal?.throwIfAborted();
    const snapshot = await call<Inventory>('inspect');
    const meta = snapshot.meta;
    if (meta?.flight) throw new AppError('sync.busy');
    const state = decodeDesktopState(
      { ...snapshot, meta: meta && { ...meta, baseline: null } },
      initialState,
    );
    const entries = table();
    for (const page of batches(
      Object.entries(snapshot.days),
      ([, hash]) => Number.parseInt(hash, 10) || BATCH_BYTES,
    )) {
      signal?.throwIfAborted();
      const files = await call<Record<string, string> | null>('read', {
        days: Object.fromEntries(page),
      });
      if (!files) throw stale();
      const rows: Positioned[] = [];
      for (const [path] of page) {
        for (const entry of readEntryDay(path, files[path]))
          rows.push([entries.count + rows.length, entry]);
      }
      await entries.append(rows);
    }
    await entries.validate(state.workspace, signal);
    const source = { state, entries, version: snapshot.version };
    originals.set(source, meta);
    await readBase(source, meta?.baseline, table);
    await check(source);
    return source;
  }
  async function checkpoint(
    source: BulkSource,
    marker: LocalState['initialUpload'],
  ) {
    if (closed || !originals.has(source) || source.base) throw stale();
    const version = await call<string | null>('firstUpload', {
      expected: source.version,
      status: { initialUpload: marker },
    });
    if (!version || typeof version !== 'string') throw stale();
    source.version = version;
    if (marker) source.state.initialUpload = marker;
    else delete source.state.initialUpload;
  }
  async function commit(source: BulkSource, next: BulkWorkspace) {
    if (closed || !originals.has(source)) throw stale();
    const { state, entries, base } = next;
    if (!!base !== !!state.baseline) throw invalid();
    // A successful first upload whose source did not change installs only
    // its confirmed base. The validated files and their index already exist.
    const receipt = source.state.initialUpload;
    const confirm =
      receipt?.publishing &&
      !state.initialUpload &&
      !source.base &&
      state.workspace === source.state.workspace &&
      base === entries &&
      entries === source.entries &&
      state.baseline === state.workspace &&
      !state.dirty;
    if (!confirm) {
      await entries.validate(state.workspace);
      if (base && state.baseline) await base.validate(state.baseline);
    }
    const { files, meta } = encodeDesktopState(
      { ...state, baseline: null },
      originals.get(source) ?? null,
    );
    const packed = confirm
      ? compactBase(
          state.workspace,
          state.workspace,
          () => receipt.checksum,
          'by-id',
        )
      : await writeBase(next);
    meta.baseline = packed;
    meta.dirty = !packed || state.dirty !== false;
    delete meta.pendingEntries;
    if (packed) {
      const pending = Object.keys(packed.originals).filter((key) =>
        key.startsWith('entries/'),
      );
      if (pending.length)
        meta.pendingEntries = Object.fromEntries(
          pending.map((key) => [key.slice(8), state.revision]),
        );
    }
    if (confirm) {
      if (!(await call('confirmFirst', { expected: source.version, meta })))
        throw stale();
      const saved = await recent();
      announceWorkspace(saved);
      return saved;
    }
    delete meta.entryMonths;
    const catalog = emptyCatalog();
    const parts: Record<number, string> = {};
    let buffer: Record<string, string> = {},
      size = 0;
    async function flush() {
      if (!size) return;
      const slot = serial++;
      parts[slot] = await call<string>('put', {
        slot,
        body: JSON.stringify(buffer),
        durable: true,
      });
      buffer = {};
      size = 0;
    }
    for await (const rows of entries.days()) {
      const path = entryPath(rows[0]),
        body = encodeDataFile(rows);
      if (size + body.length * 3 > BATCH_BYTES) await flush();
      for (const e of rows) indexEntryAt(catalog, e, path.slice(8, 18));
      buffer[path] = body;
      size += body.length * 3;
    }
    await flush();
    const entryIndex = {
      catalog: JSON.stringify(catalog),
      monthCatalogs: monthCatalogs(catalog, Object.keys(catalog.months)),
    };
    if (
      !(await call('commit', {
        expected: source.version,
        files,
        meta,
        parts,
        entryIndex,
      }))
    )
      throw stale();
    const saved = await recent();
    announceWorkspace(saved);
    return saved;
  }
  return {
    table,
    current,
    checkpoint,
    check,
    commit,
    async dispose() {
      if (closed) return;
      await call('dispose');
      closed = true;
    },
  };
}
