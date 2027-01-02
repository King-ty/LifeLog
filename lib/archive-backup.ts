import { execute } from './application.ts';
import {
  BlobReader,
  Reader,
  Uint8ArrayReader,
  ZipReader,
  ZipWriter,
  type FileEntry,
} from '@zip.js/zip.js/index-native.js';
import { parseBackup } from './backup-format.ts';
import { portableDocument } from './local-backup.ts';
import { collections } from './merge-base.ts';
import { AppError } from './errors.ts';
import { portableIdentityKey } from './remote-target.ts';
import { portableKey } from './remote-identity.ts';
import type { LocalState } from './local-state.ts';
import type { Entry, Workspace } from './core.ts';
import { entryPath } from './entry-path.ts';

export type ArchiveInput =
  | Blob
  | {
      size: number;
      read: (offset: number, length: number) => Promise<Uint8Array>;
    };
export type ArchiveStage = {
  put: (key: number, data: Uint8Array) => Promise<void>;
  get: (key: number) => Promise<Uint8Array>;
  dispose: () => Promise<void>;
};
export type Positioned = [position: number, entry: Entry];
export type ArchiveRows = AsyncIterable<Positioned[]>;
export type ArchiveSink = (table: string, rows: Positioned[]) => Promise<void>;

type Document = ReturnType<typeof portableDocument>;
type Part = { path: string; bytes: number; sha256: string; count: number };
type Manifest = {
  format: 'timeflow-backup';
  version: 2;
  exportedAt: string;
  parts: Part[];
};
const manifestName = 'manifest.json';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
// Per-member safety limits, independent of record count and overall file size.
const maxPart = 16 * 1024 * 1024;
const pageBytes = 512 * 1024;
const invalid = () => new AppError('file.backupInvalid');
async function checksum(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    bytes as Uint8Array<ArrayBuffer>,
  );
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
function group(table: string, value: unknown) {
  return table.endsWith('/entries')
    ? table +
        '/' +
        entryPath(value as Workspace['entries'][number]).slice(8, 15)
    : table;
}

// Register only the collections that actually belong to this document.
// Restoring never uses filenames as filesystem paths or arbitrary object keys.
function tables(document: Document) {
  const lists = new Map<string, unknown[]>();
  function register(prefix: string, workspace: Workspace | null) {
    if (!workspace) return null;
    const head = {
      manifest: workspace.manifest,
      preferences: workspace.preferences,
    } as Workspace;
    for (const name of collections) {
      if (!Array.isArray(workspace[name])) throw invalid();
      lists.set(prefix + '/' + name, workspace[name]);
      head[name] = [];
    }
    return head;
  }
  const { baseline, flight, joinBackups, conflicts, ...link } =
    document.recovery;
  if (!Array.isArray(conflicts) || !Array.isArray(joinBackups)) throw invalid();
  lists.set('recovery/conflicts', conflicts);
  const catalog = {
    format: document.format,
    version: document.version,
    exportedAt: document.exportedAt,
    workspace: register('workspace', document.workspace),
    recovery: {
      ...link,
      conflicts: [],
      baseline: register('baseline', baseline),
      flight: flight && {
        batchId: flight.batchId,
        expectedHead: flight.expectedHead,
        captured: register('flight/captured', flight.captured),
        sent: register('flight/sent', flight.sent),
      },
      joinBackups: joinBackups.map(
        ({ id, createdAt, targetWorkspaceId, workspace, baseline }, i) => ({
          id,
          createdAt,
          targetWorkspaceId,
          workspace: register('joins/' + i + '/workspace', workspace),
          baseline: register('joins/' + i + '/baseline', baseline),
        }),
      ),
    },
  };
  return { catalog, lists };
}

// Keep original array positions even if entries are out of timestamp order.
// The host owns UTF-8 encoding and streaming. Send a bounded vector of
// lengths to Rust, never the archive, row data or one request per item.
export async function* archivePages(
  folder: string,
  positions: number[],
  items: unknown[],
  positionsInFile?: number[],
) {
  let rows: string[] = [];
  let size = 1;
  let cursor = 0;
  while (cursor < positions.length) {
    const batch: string[] = [];
    const sizes: number[] = [];
    let pending = 0;
    while (
      cursor < positions.length &&
      batch.length < 512 &&
      pending < pageBytes
    ) {
      const index = positions[cursor++];
      const text = JSON.stringify([
        positionsInFile?.[index] ?? index,
        items[index],
      ]);
      const bytes = encoder.encode(text).length + 1;
      if (bytes > maxPart) throw invalid();
      pending += bytes;
      batch.push(text);
      sizes.push(bytes);
    }
    const breaks = await execute('archiveBatch', {
      rows: rows.length,
      used: size,
      sizes,
    });
    if (breaks === null) throw invalid();
    if (
      !Array.isArray(breaks) ||
      breaks.some(
        (n, i) =>
          !Number.isInteger(n) ||
          n < 0 ||
          n >= batch.length ||
          (i > 0 && n <= breaks[i - 1]),
      )
    )
      throw new AppError('core.command');
    let next = 0;
    for (let i = 0; i < batch.length; i++) {
      if (i === breaks[next]) {
        if (!rows.length) throw new AppError('core.command');
        yield { folder, count: rows.length, text: '[' + rows.join(',') + ']' };
        rows = [];
        size = 1;
        next++;
      }
      rows.push(batch[i]);
      size += sizes[i];
    }
  }
  if (rows.length)
    yield { folder, count: rows.length, text: '[' + rows.join(',') + ']' };
}

async function* pages(
  table: string,
  items: unknown[],
  positionsInFile?: number[],
) {
  const groups = new Map<string, number[]>();
  for (let i = 0; i < items.length; i++) {
    const folder = group(table, items[i]);
    const previous = groups.get(folder);
    if (previous) previous.push(i);
    else groups.set(folder, [i]);
  }
  for (const [folder, positions] of groups) {
    yield* archivePages(folder, positions, items, positionsInFile);
  }
}

export async function writeArchive(
  state: LocalState,
  stream: WritableStream<Uint8Array>,
  signal?: AbortSignal,
  streams?: ReadonlyMap<string, ArchiveRows>,
  /** Optional archive timestamp (e.g. preserving a converted backup's own time). */
  exportedAt?: string,
) {
  if (state.historyRemaining) throw new AppError('storage.incomplete');
  const config = state.remote;
  const candidateKey =
    (state.linkedRemoteKey && portableKey(state.linkedRemoteKey)
      ? state.linkedRemoteKey
      : null) ||
    (state.remote && (state.baseline || state.flight || state.linkedRemoteKey)
      ? await portableIdentityKey(state.remote)
      : null) ||
    (config && (state.baseline || state.flight)
      ? await portableIdentityKey(config)
      : null);
  const document = portableDocument(
    state.workspace,
    { ...state, linkedRemoteKey: candidateKey },
    exportedAt,
  );
  const { catalog, lists } = tables(document);
  const manifest: Manifest = {
    format: 'timeflow-backup',
    version: 2,
    exportedAt: document.exportedAt,
    parts: [],
  };
  const zip = new ZipWriter(stream, {
    useWebWorkers: false,
    level: 3,
    keepOrder: true,
  });
  async function append(path: string, text: string, count: number) {
    signal?.throwIfAborted();
    const data = encoder.encode(text);
    if (data.length > maxPart) throw invalid();
    const sha256 = await checksum(data);
    await zip.add(path, new Uint8ArrayReader(data), { signal });
    if (path !== manifestName)
      manifest.parts.push({ path, bytes: data.length, sha256, count });
  }
  await append('catalog.json', JSON.stringify(catalog), 0);
  async function writePages(
    table: string,
    items: unknown[],
    positions?: number[],
  ) {
    for await (const page of pages(table, items, positions)) {
      const name =
        page.folder +
        '/' +
        String(manifest.parts.length).padStart(6, '0') +
        '.json';
      await append(name, page.text, page.count);
    }
  }
  for (const [table, items] of lists) {
    const source = streams?.get(table);
    if (!source) await writePages(table, items);
    else {
      if (items.length || !table.endsWith('/entries')) throw invalid();
      for await (const rows of source) {
        signal?.throwIfAborted();
        await writePages(
          table,
          rows.map((r) => r[1]),
          rows.map((r) => r[0]),
        );
      }
    }
  }
  await append(manifestName, JSON.stringify(manifest), 0);
  signal?.throwIfAborted();
  await zip.close();
  return manifest;
}

export async function archiveBlob(state: LocalState, signal?: AbortSignal) {
  const chunks: BlobPart[] = [];
  await writeArchive(
    state,
    new WritableStream<Uint8Array>({
      write(bytes) {
        chunks.push(bytes.slice());
      },
    }),
    signal,
  );
  return new Blob(chunks, { type: 'application/zip' });
}

class ArchiveReader extends Reader<Exclude<ArchiveInput, Blob>> {
  private input: Exclude<ArchiveInput, Blob>;
  constructor(input: Exclude<ArchiveInput, Blob>) {
    super(input);
    this.input = input;
    this.size = input.size;
  }
  async readUint8Array(start: number, length: number) {
    return this.input.read(start, length);
  }
}

async function readMember(entry: FileEntry, signal?: AbortSignal) {
  if (
    entry.encrypted ||
    !Number.isSafeInteger(entry.uncompressedSize) ||
    entry.uncompressedSize <= 0 ||
    entry.uncompressedSize > maxPart
  )
    throw invalid();
  const result = new Uint8Array(entry.uncompressedSize);
  let used = 0;
  await entry.getData(
    new WritableStream<Uint8Array>({
      write(chunk) {
        if (chunk.length > result.length - used) throw invalid();
        result.set(chunk, used);
        used += chunk.length;
      },
    }),
    { signal, checkCrc32: true, checkOverlappingEntry: true },
  );
  if (used !== result.length) throw invalid();
  return result;
}

function restorePage(
  lists: Map<string, unknown[]>,
  part: Part,
  bytes: Uint8Array,
  sink?: ArchiveSink,
) {
  const rows = JSON.parse(decoder.decode(bytes)) as [number, unknown][];
  const folder = part.path.replace(/\/\d{6,}\.json$/, '');
  const table = folder.replace(/(\/entries)\/\d{4}\/\d{2}$/, '$1');
  const destination = lists.get(table);
  if (
    !destination ||
    !Array.isArray(rows) ||
    rows.length !== part.count ||
    !rows.length
  )
    throw invalid();
  const streamed =
    sink && (table === 'workspace/entries' || table === 'baseline/entries');
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 2) throw invalid();
    const [index, item] = row;
    if (
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= 0xffffffff ||
      Object.hasOwn(destination, index) ||
      group(table, item) !== folder
    )
      throw invalid();
    if (!streamed) destination[index] = item;
  }
  if (streamed)
    return sink(table, rows as Positioned[]).then(() => rows.length);
}

export async function readArchive(
  input: ArchiveInput,
  stage?: ArchiveStage,
  signal?: AbortSignal,
  sink?: ArchiveSink,
  /** Optional validated-header hook (v1 document with emptied lists), invoked
   * after `catalog.json` verification and before any streamed part. */
  onCatalog?: (catalogHeader: Document) => void | Promise<void>,
) {
  const reader = new ZipReader(
    'read' in input ? new ArchiveReader(input) : new BlobReader(input),
    { useWebWorkers: false, checkCrc32: true },
  );
  let headerHookFailure: unknown;
  let fromHeaderHook = false;
  try {
    const files = new Map<string, FileEntry>();
    for await (const e of reader.getEntriesGenerator()) {
      signal?.throwIfAborted();
      if (
        e.directory ||
        files.has(e.filename) ||
        e.encrypted ||
        e.filename.length > 180
      )
        throw invalid();
      files.set(e.filename, e);
    }
    const index = files.get(manifestName);
    if (!index) throw invalid();
    const manifest = JSON.parse(
      decoder.decode(await readMember(index, signal)),
    ) as Manifest;
    if (
      manifest.format !== 'timeflow-backup' ||
      manifest.version !== 2 ||
      !Array.isArray(manifest.parts) ||
      manifest.parts.length + 1 !== files.size ||
      manifest.parts[0]?.path !== 'catalog.json' ||
      !Number.isFinite(Date.parse(manifest.exportedAt))
    )
      throw invalid();
    files.delete(manifestName);
    let catalog: Document | undefined;
    let lists: Map<string, unknown[]> | undefined;
    let count = 0;
    for (const [i, part] of manifest.parts.entries()) {
      signal?.throwIfAborted();
      const entry = files.get(part.path);
      if (
        !entry ||
        part.bytes !== entry.uncompressedSize ||
        !Number.isSafeInteger(part.count) ||
        part.count < 0 ||
        (i > 0 &&
          !part.path.endsWith('/' + String(i).padStart(6, '0') + '.json'))
      )
        throw invalid();
      const data = await readMember(entry, signal);
      if ((await checksum(data)) !== part.sha256) throw invalid();
      files.delete(part.path);
      if (i === 0) {
        catalog = JSON.parse(decoder.decode(data)) as Document;
        if (
          catalog.format !== 'timeflow-backup' ||
          catalog.version !== 1 ||
          catalog.exportedAt !== manifest.exportedAt ||
          !catalog.workspace
        )
          throw invalid();
        lists = tables(catalog).lists;
        for (const rows of lists.values()) if (rows.length) throw invalid();
        if (onCatalog) {
          try {
            await onCatalog(catalog);
          } catch (error) {
            headerHookFailure = error;
            fromHeaderHook = true;
            throw error;
          }
        }
      } else {
        count += part.count;
        if (stage) await stage.put(i, data);
        else count -= (await restorePage(lists!, part, data, sink)) ?? 0;
      }
    }
    if (!catalog || !lists || files.size) throw invalid();
    if (stage)
      for (let i = 1; i < manifest.parts.length; i++) {
        signal?.throwIfAborted();
        const data = await stage.get(i);
        const part = manifest.parts[i];
        if ((await checksum(data)) !== part.sha256) throw invalid();
        count -= (await restorePage(lists, part, data, sink)) ?? 0;
      }
    // Equal total length plus unique positions guarantees dense collections
    // and catches sparse or missing rows before workspace validation.
    for (const rows of lists.values()) count -= rows.length;
    if (count !== 0) throw invalid();
    return parseBackup(catalog);
  } catch (error) {
    if (fromHeaderHook) throw headerHookFailure;
    if (signal?.aborted || error instanceof AppError) throw error;
    if (error instanceof DOMException && error.name === 'QuotaExceededError')
      throw new AppError('storage.write');
    throw invalid();
  } finally {
    try {
      await reader.close();
    } finally {
      await stage?.dispose();
    }
  }
}
