import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, open, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../lib/errors.ts';
import { parseBackup } from '../../lib/backup-format.ts';
import { initialState, type LocalState } from '../../lib/local-state.ts';
import { previewArchive, backupStreams } from '../../lib/bulk-restore.ts';
import {
  applyRestore,
  type ProtectBackup,
  type RestorePreview,
} from '../../lib/restore-workspace.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import { restoreKind } from '../../lib/restore-review.ts';
import { writeArchive, type ArchiveRows } from '../../lib/archive-backup.ts';
import type { Entry } from '../../lib/core.ts';
import type { CliContext } from './cli-platform.ts';
import { scanLegacyBackup, spoolRows } from './legacy-json.ts';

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
          const { readState } = await import('../../lib/browser-store.ts');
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

/** Convert a v0.4.x (v1) JSON backup into a v2 ZIP backup, streaming entry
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
    // Validate structure, metadata, collections and recovery rules on the
    // skeleton (entries are validated row-by-row while streaming below).
    const doc = scan.skeleton as {
      format?: unknown;
      version?: unknown;
      exportedAt?: unknown;
      workspace?: { entries?: unknown[] } & Record<string, unknown>;
      recovery?: Record<string, unknown>;
    };
    const isEnvelope = doc?.format === 'timeflow-backup' && doc.version === 1;
    const bareWorkspace =
      doc != null &&
      typeof doc === 'object' &&
      doc.format === undefined &&
      doc.workspace === undefined;
    if ((!isEnvelope && !bareWorkspace) || (isEnvelope && !doc.workspace))
      throw new AppError('file.backupInvalid');
    const tableOf = (p: string): string => {
      if (p === 'workspace.entries' || p === 'entries')
        return 'workspace/entries';
      if (p === 'recovery.baseline.entries') return 'baseline/entries';
      let m = /^recovery\.flight\.(captured|sent)\.entries$/.exec(p);
      if (m) return `flight/${m[1]}/entries`;
      m =
        /^recovery\.joinBackups\[(\d+)\]\.(workspace|baseline)\.entries$/.exec(
          p,
        );
      if (m) return `joins/${m[1]}/${m[2]}/entries`;
      throw new AppError('file.backupInvalid');
    };
    const spools = Object.entries(scan.spools).map(([p, spool]) => ({
      table: tableOf(p),
      spool,
    }));
    const workspaceSpool =
      scan.spools['workspace.entries'] ?? scan.spools['entries'];
    for (const { spool } of spools)
      for await (const rows of spoolRows(spool))
        for (const [, row] of rows) validateEntryShape(row);
    const docEntries = workspaceSpool?.count ?? 0;
    // Verify the shared backup contract (manifest/recovery rules) using the
    // workspace with its entries emptied, then stream entries into the ZIP.
    const parsedSkeleton = parseBackup({
      ...(bareWorkspace
        ? {
            format: 'timeflow-backup',
            version: 1,
            workspace: { ...doc, entries: [] },
          }
        : { ...doc, workspace: { ...(doc.workspace as object), entries: [] } }),
      recovery: doc.recovery
        ? {
            ...doc.recovery,
            baseline:
              doc.recovery.baseline && typeof doc.recovery.baseline === 'object'
                ? { ...(doc.recovery.baseline as object), entries: [] }
                : doc.recovery.baseline,
          }
        : undefined,
    });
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
    const streams = new Map<string, ArchiveRows>();
    const rows = (s: Parameters<typeof spoolRows>[0]): ArchiveRows => ({
      [Symbol.asyncIterator]: async function* () {
        for await (const batch of spoolRows(s))
          yield batch.map(([i, row]) => [i, row as Entry]);
      },
    });
    for (const { table, spool } of spools) streams.set(table, rows(spool));
    // Entries are supplied through streams; the skeleton workspace stays empty.
    const written = await publishExclusive(destZipPath, async (temp) => {
      await ctx.archives.exportTo(temp, async (stream) => {
        await writeArchive(
          state,
          stream,
          undefined,
          streams,
          typeof doc.exportedAt === 'string' &&
            Number.isFinite(Date.parse(doc.exportedAt))
            ? doc.exportedAt
            : undefined,
        );
      });
    });
    return { output: written, entries: docEntries };
  } finally {
    await scan.dispose();
  }
}
function validateEntryShape(row: unknown) {
  const r = row as { id?: unknown; startedAt?: unknown } | null;
  if (
    !r ||
    typeof r !== 'object' ||
    typeof r.id !== 'string' ||
    !r.id ||
    typeof r.startedAt !== 'string' ||
    Number.isNaN(Date.parse(r.startedAt))
  )
    throw new AppError('file.backupInvalid');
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
  if (!p.paged)
    return p.changes
      .filter((c) => !filter || restoreKind(c) === filter)
      .slice(offset, offset + limit)
      .map(formatDiff);
  const rows = await p.paged.page(offset, filter);
  return rows.slice(0, limit).map(formatDiff);
}

/** Ordered diff keys (bounded batches of 50) from the preview. */
async function* diffKeys(preview: RestorePreview): AsyncGenerator<string> {
  const { changes, paged } = preview;
  if (!paged) {
    for (const c of changes)
      yield `${c.collection}\t${c.entityId}\t${restoreKind(c)}\n`;
    return;
  }
  // Pages follow a single global offset (entry diffs then the other collections).
  let offset = 0;
  while (true) {
    const rows = await paged.page(offset);
    if (!rows.length) break;
    for (const c of rows)
      yield `${c.collection}\t${c.entityId}\t${restoreKind(c)}\n`;
    offset += rows.length;
    if (rows.length < 50) break;
  }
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
  for await (const key of diffKeys(p)) hash.update(key);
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
