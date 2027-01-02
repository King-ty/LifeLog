import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, open, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../../lib/errors.ts';
import { parseBackup } from '../../../lib/backup-format.ts';
import { initialState, type LocalState } from '../../../lib/local-state.ts';
import { previewArchive, backupStreams } from '../../../lib/bulk-restore.ts';
import {
  applyRestore,
  type ProtectBackup,
  type RestorePreview,
} from '../../../lib/restore-workspace.ts';
import { getPlatform } from '../../../lib/platform/index.ts';
import { restoreKind } from '../../../lib/restore-review.ts';
import { writeArchive, type ArchiveRows } from '../../../lib/archive-backup.ts';
import {
  storedEntryValidator,
  type Entry,
  type Workspace,
} from '../../../lib/core.ts';
import { DAY_FEATURE, entryPath } from '../../../lib/entry-path.ts';
import type { CliContext } from './cli-platform.ts';
import { scanLegacyBackup, spoolRows, type LegacyScan } from './legacy-json.ts';

export const REVIEW_PREFIX = 'r2-';

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path))
    hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function exists(path: string) {
  return stat(path).then(
    () => true,
    () => false,
  );
}

async function publishExclusive(
  dest: string,
  produce: (temp: string) => Promise<void>,
) {
  const target = resolve(dest);
  if (!target.toLowerCase().endsWith('.zip'))
    throw new AppError('backup.destination');
  await mkdir(dirname(target), { recursive: true });
  const temp = target + '.tmp-' + randomUUID();
  try {
    await produce(temp);
    const fh = await open(temp, 'r+');
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
    try {
      await link(temp, target);
    } catch {
      throw new AppError('backup.destination');
    }
    if (process.platform !== 'win32') {
      const dir = await open(dirname(target), 'r');
      try {
        await dir.sync();
      } finally {
        await dir.close();
      }
    }
    return target;
  } finally {
    await rm(temp, { force: true });
  }
}

/** Stream a ZIP export of the full workspace (via bulk session pages when
 * supported), published exclusively (never overwriting an existing file). */
export async function exportWorkspaceZip(ctx: CliContext, dest: string) {
  if (await exists(resolve(dest))) throw new AppError('backup.destination');
  const workspace = getPlatform().workspace;
  const session = await workspace.bulk?.();
  try {
    await publishExclusive(dest, async (temp) => {
      await ctx.archives.exportTo(temp, async (stream) => {
        if (session) {
          const source = await session.current();
          await writeArchive(
            source.state,
            stream,
            undefined,
            backupStreams(source),
          );
        } else {
          const { readState } = await import('../../../lib/browser-store.ts');
          const state = await readState({
            withBaseline: true,
            withJoinBackups: true,
          });
          await writeArchive(state, stream);
        }
      });
    });
  } finally {
    await session?.dispose().catch(() => {});
  }
  return resolve(dest);
}

// The scanner owns this skeleton. A v1 export contains complete workspaces
// (including recovery snapshots), with each entries array staged separately.
// Only this explicit conversion may promote an old manifest before validation.
function legacyTables(scan: LegacyScan) {
  const doc = scan.skeleton as {
    format?: unknown;
    version?: unknown;
    exportedAt?: unknown;
    workspace?: Workspace;
    recovery?: Partial<LocalState>;
  };
  const bare = doc?.format === undefined && doc?.workspace === undefined;
  if (!bare && (doc.format !== 'timeflow-backup' || doc.version !== 1))
    throw new AppError('file.backupInvalid');
  const workspace = bare ? (scan.skeleton as Workspace) : doc.workspace;
  const recovery = bare ? undefined : doc.recovery;
  const streams = new Map<string, ArchiveRows>();
  function register(w: Workspace | undefined, path: string, table: string) {
    const spool = scan.spools[path];
    const features = w?.manifest?.requiredFeatures;
    if (!w || !Array.isArray(w.entries) || !spool || !Array.isArray(features))
      throw new AppError('file.backupInvalid');
    if (!features.includes(DAY_FEATURE)) features.push(DAY_FEATURE);
    streams.set(table + '/entries', {
      async *[Symbol.asyncIterator]() {
        const validate = storedEntryValidator(w);
        const seen = new Set<string>();
        for await (const batch of spoolRows(spool)) {
          yield batch.map(([index, value]): [number, Entry] => {
            const entry = value as Entry;
            entryPath(entry);
            validate(entry);
            if (seen.has(entry.id)) throw new AppError('file.backupInvalid');
            seen.add(entry.id);
            return [index, entry];
          });
        }
        if (seen.size !== spool.count) throw new AppError('file.backupInvalid');
      },
    });
  }
  const current = bare ? 'entries' : 'workspace.entries';
  register(workspace, current, 'workspace');
  if (recovery?.baseline)
    register(recovery.baseline, 'recovery.baseline.entries', 'baseline');
  if (recovery?.flight) {
    for (const key of ['captured', 'sent'] as const)
      register(
        recovery.flight[key],
        'recovery.flight.' + key + '.entries',
        'flight/' + key,
      );
  }
  if (Array.isArray(recovery?.joinBackups)) {
    for (const [i, snapshot] of recovery.joinBackups.entries()) {
      const prefix = 'recovery.joinBackups[' + i + '].';
      register(
        snapshot?.workspace,
        prefix + 'workspace.entries',
        'joins/' + i + '/workspace',
      );
      if (snapshot.baseline)
        register(
          snapshot.baseline,
          prefix + 'baseline.entries',
          'joins/' + i + '/baseline',
        );
    }
  }
  if (Object.keys(scan.spools).length !== streams.size)
    throw new AppError('file.backupInvalid');
  const parsed = parseBackup({
    format: 'timeflow-backup',
    version: 1,
    workspace,
    recovery,
  });
  return {
    parsed,
    streams,
    entries: scan.spools[current].count,
    exportedAt: doc.exportedAt,
  };
}

/** Convert a legacy v1 JSON backup into a v2 ZIP backup, streaming entry
 * arrays through disk spools so entries are never held in memory at once. */
export async function convertLegacyJsonToZip(
  ctx: CliContext,
  sourcePath: string,
  destZipPath: string,
) {
  if (await exists(resolve(destZipPath)))
    throw new AppError('backup.destination');
  const scan = await scanLegacyBackup(resolve(sourcePath));
  try {
    const {
      parsed: parsedSkeleton,
      streams,
      entries,
      exportedAt,
    } = legacyTables(scan);
    const state: LocalState = {
      ...initialState(),
      workspace: parsedSkeleton.workspace,
      baseline: parsedSkeleton.recovery?.baseline ?? null,
      baselineHead: parsedSkeleton.recovery?.baselineHead ?? null,
      conflicts: parsedSkeleton.recovery?.conflicts ?? [],
      flight: parsedSkeleton.recovery?.flight ?? null,
      joinBackups: parsedSkeleton.recovery?.joinBackups,
      linkedWorkspaceId:
        parsedSkeleton.recovery?.linkedWorkspaceId ?? undefined,
      linkedRemoteKey: parsedSkeleton.recovery?.linkedRemoteKey,
    };
    const written = await publishExclusive(destZipPath, async (temp) => {
      await ctx.archives.exportTo(temp, async (stream) => {
        await writeArchive(
          state,
          stream,
          undefined,
          streams,
          typeof exportedAt === 'string' &&
            Number.isFinite(Date.parse(exportedAt))
            ? exportedAt
            : undefined,
        );
      });
    });
    return { output: written, entries };
  } finally {
    await scan.dispose();
  }
}
/** Direct legacy-JSON import is intentionally unsupported (see convert-backup). */
export function assertBackupImportSupported(path: string) {
  if (!path.toLowerCase().endsWith('.zip'))
    throw new AppError('backup.legacyJsonImport');
}

export type CliRestorePreview = {
  ctx: CliContext;
  source: string;
  sourceSha256: string;
  preview: RestorePreview;
  dispose: () => Promise<void>;
};

export async function previewRestoreFromZip(
  ctx: CliContext,
  zipPath: string,
): Promise<CliRestorePreview> {
  assertBackupImportSupported(zipPath);
  const target = resolve(zipPath);
  const sourceSha256 = await sha256File(target);
  const opened = await ctx.archives.open(target);
  let handedOff = false;
  try {
    const preview = await previewArchive(opened.input);
    handedOff = true;
    return {
      ctx,
      source: target,
      sourceSha256,
      preview,
      dispose: async () => {
        await preview.paged?.dispose().catch(() => {});
        await opened.dispose();
      },
    };
  } finally {
    if (!handedOff) await opened.dispose().catch(() => {});
  }
}

const formatDiff = (c: RestorePreview['changes'][number]) => ({
  collection: c.collection,
  id: c.entityId,
  action: restoreKind(c),
});

export async function previewDiffPage(
  item: CliRestorePreview,
  offset: number,
  filter?: 'added' | 'changed' | 'removed',
  limit = 50,
) {
  const p = item.preview;
  if (!p.paged || (offset === 0 && !filter && limit <= 50))
    return p.changes
      .filter((c) => !filter || restoreKind(c) === filter)
      .slice(offset, offset + limit)
      .map(formatDiff);
  const rows = await p.paged.page(offset, filter);
  return rows.slice(0, limit).map(formatDiff);
}

/** Stream the exact r2 key sequence without fetching a page of bodies per 50 keys. */
function* diffKeys(preview: RestorePreview) {
  const { changes, paged } = preview;
  if (!paged) {
    for (const c of changes)
      yield `${c.collection}\t${c.entityId}\t${restoreKind(c)}\n`;
    return;
  }
  for (const { collection, entityId, kind } of paged.summaries())
    yield `${collection}\t${entityId}\t${kind}\n`;
}

/** Batched restore confirmation code (r2-…): binds source bytes, workspace
 * identity/revisions, conflict identities, incoming manifest and the ordered
 * diff summary iterated in bounded batches. Legacy full-document SHA-256 codes
 * are not accepted. */
export async function computeRestoreSummaryCode(
  item: CliRestorePreview,
): Promise<string> {
  const p = item.preview;
  const o = p.original;
  const hash = createHash('sha256');
  hash.update('lifelog-restore-summary-v2\n');
  hash.update(
    JSON.stringify({
      source: item.source,
      sourceSha256: item.sourceSha256,
      fromFile: p.fromFile,
      workspaceId: o.workspace.manifest.workspaceId,
      revision: o.revision,
      localRevision: o.localRevision || 0,
      connectionRevision: o.connectionRevision || 0,
      conflicts: (o.conflicts || [])
        .map((c) => `${c.id}:${c.groupId ?? ''}`)
        .sort(),
      counts: p.counts,
      otherWorkspace: p.otherWorkspace,
      incomingWorkspaceId: p.parsed.workspace.manifest.workspaceId,
      incomingExportedAt:
        (p.parsed as { exportedAt?: string | null }).exportedAt ?? null,
    }) + '\n',
  );
  // Bound each native call and keep UTF-16 pairs together at key boundaries.
  let batch = '';
  for (const key of diffKeys(p)) {
    batch += key;
    if (batch.length >= 16 * 1024) {
      hash.update(batch);
      batch = '';
    }
  }
  if (batch) hash.update(batch);
  return REVIEW_PREFIX + hash.digest('hex').slice(0, 40);
}

export function verifyRestoreCode(expected: unknown, actual: string) {
  if (typeof expected !== 'string' || !expected.startsWith(REVIEW_PREFIX))
    throw new AppError('backup.confirmRequired');
  if (expected !== actual) throw new AppError('backup.staleReview');
}

export async function applyRestorePreview(
  item: CliRestorePreview,
  expectedCode: unknown,
  protectDest?: string,
): Promise<LocalState> {
  const actual = await computeRestoreSummaryCode(item);
  verifyRestoreCode(expectedCode, actual);
  let preview = item.preview;
  if (preview.paged) {
    preview = await preview.paged.refresh();
    verifyRestoreCode(
      expectedCode,
      await computeRestoreSummaryCode({ ...item, preview }),
    );
  }
  const protect: ProtectBackup | undefined = protectDest
    ? async (data, streams) => {
        await publishExclusive(protectDest, async (temp) => {
          await item.ctx.archives.exportTo(temp, (stream) =>
            writeArchive(data, stream, undefined, streams),
          );
        });
      }
    : undefined;
  const saved = await applyRestore(preview, protect);
  await preview.paged?.dispose().catch(() => {});
  return saved;
}
