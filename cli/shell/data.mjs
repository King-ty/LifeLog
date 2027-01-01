import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  combineConflicts,
  effectiveZone,
  mergeWorkspaces,
  validateWorkspace,
} from '../../lib/core.ts';
import { workspaceDirty } from '../../lib/browser-store.ts';
import { sameContent } from '../../lib/content-equal.ts';
import { AppError } from '../../lib/errors.ts';
import { readArchive } from '../../lib/archive-backup.ts';
import { isBackupId } from '../../lib/local-backup.ts';
import { conflictDifferences } from '../../lib/conflict-list.ts';
import { restoreKind } from '../../lib/restore-review.ts';
import { searchSnippet } from '../../lib/workspace-search.ts';
import { clearSyncCaches, syncCacheBytes } from '../../lib/github-snapshot.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import {
  applyRestorePreview,
  computeRestoreSummaryCode,
  convertLegacyJsonToZip,
  exportWorkspaceZip,
  previewDiffPage,
  previewRestoreFromZip,
} from '../shared/backup-ops.ts';
import {
  initWorkspace,
  requireWorkspace,
  streamCsv,
  streamEntries,
  streamSearch,
} from './ops.mjs';

async function liveCount(session) {
  let count = 0;
  for await (const e of streamEntries(session)) if (!e.deletedAt) count++;
  return count;
}

/** Snapshot file path under the shared store, checked against host listing. */
export async function snapshotFile(session, dir, id) {
  if (!isBackupId(id)) throw new Error('备份 ID 无效');
  const listed = await session.backups.list();
  if (!listed.some((b) => b.id === id))
    throw new AppError('file.backupInvalid');
  return join(dir, '.timeflow-local', 'backups', id);
}

/** Convert a v1 snapshot JSON (outside memory) into a temporary ZIP for paged preview. */
async function snapshotAsZip(session, dir, id, tempRoot) {
  const source = await snapshotFile(session, dir, id);
  const dest = join(tempRoot, id.replace(/\.json$/, '.zip'));
  await convertLegacyJsonToZip(session.context, source, dest);
  return { source, dest };
}

export async function fileSha256(path) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest('hex');
}
async function* readLines(path) {
  let pending = '';
  for await (const chunk of createReadStream(path, { encoding: 'utf8' })) {
    const lines = (pending + chunk).split('\n');
    pending = lines.pop();
    for (const line of lines) if (line) yield line;
  }
  if (pending.trim()) yield pending;
}

export function createDataCommands({ session, dir, zone, flags, locale, tr }) {
  return {
    async init() {
      await initWorkspace(session, dir);
      return { status: 'initialized', path: dir };
    },
    async status() {
      await requireWorkspace(session);
      const view = await session.readView();
      const running = view.workspace.entries.filter(
        (e) => !e.endedAt && !e.deletedAt,
      );
      return {
        path: dir,
        timeZone: zone,
        running,
        entryCount: await liveCount(session),
        conflicts: view.conflicts?.length || 0,
        lastSyncedAt: view.lastSyncedAt ?? null,
        dirty: workspaceDirty(view),
      };
    },
    async search(query, options) {
      await requireWorkspace(session);
      const view = await session.readView();
      return streamSearch(session, query, options, view.conflicts);
    },
    formatSearch(result, query) {
      const labels = {
        entry: tr('时间记录'),
        task: tr('待办任务'),
        plan: tr('日程'),
        note: tr('每日随手记'),
        project: tr('长期任务'),
        habit: tr('习惯'),
      };
      return [
        tr('找到 {{count}} 项结果', { count: result.total }),
        ...result.items.map(
          (item) =>
            `${labels[item.kind]} · ${item.id}${item.deleted ? ' · ' + tr('回收站') : ''}${item.conflict ? ' · ' + tr('存在同步冲突') : ''}\n  ${searchSnippet(item.title || item.text, query, 100).replace(/\s+/g, ' ')}`,
        ),
      ].join('\n');
    },
    async export() {
      await requireWorkspace(session);
      const view = await session.readView();
      if (view.historyRemaining) throw new AppError('storage.incomplete');
      const format = String(
        flags.format || (flags.output?.endsWith('.csv') ? 'csv' : 'zip'),
      );
      if (format === 'zip') {
        if (!flags.output) throw new AppError('backup.destination');
        await exportWorkspaceZip(
          session.context,
          resolve(String(flags.output)),
        );
        return { exported: String(flags.output), format: 'zip' };
      }
      if (format === 'csv') {
        await streamCsv(
          session,
          flags.output ? resolve(String(flags.output)) : undefined,
          zone,
        );
        return flags.output
          ? { exported: String(flags.output), format: 'csv' }
          : undefined;
      }
      throw new AppError('backup.legacyJsonImport');
    },
    async convertBackup(source, output) {
      if (!output) throw new AppError('backup.destination');
      const result = await convertLegacyJsonToZip(
        session.context,
        resolve(source),
        resolve(String(output)),
      );
      return { converted: result.output, entries: result.entries };
    },
    async backups(sub, arg) {
      await requireWorkspace(session);
      if (sub === 'list') return session.backups.list();
      if (sub === 'create') {
        const view = await session.readView();
        if (view.historyRemaining) throw new AppError('storage.incomplete');
        await session.backups.create();
        const list = await session.backups.list();
        return list[0] ?? { status: 'created' };
      }
      if (sub === 'export') {
        if (!arg || !flags.output)
          throw new Error('请指定备份 ID 和 --output FILE.zip');
        const file = await snapshotFile(session, dir, arg);
        const info = await convertLegacyJsonToZip(
          session.context,
          file,
          resolve(String(flags.output)),
        );
        return { exported: info.output, entries: info.entries };
      }
      throw new Error(
        '用法：backup list / create / export ID --output FILE.zip / restore ID',
      );
    },
    /** Restore (replace) with batched r2- review code, from ZIP or a local snapshot. */
    async replaceRestore({ snapshotId, zipPath }) {
      await requireWorkspace(session);
      const preview = !!flags.preview;
      const expect = flags['expect-review'];
      const tempRoot = await mkdtemp(join(tmpdir(), 'lifelog-restore-'));
      let item;
      try {
        let sourceKey = zipPath;
        if (snapshotId) {
          const file = await snapshotFile(session, dir, snapshotId);
          const digest = await fileSha256(file);
          const { dest } = await snapshotAsZip(
            session,
            dir,
            snapshotId,
            tempRoot,
          );
          const openedItem = await previewRestoreFromZip(session.context, dest);
          // Snapshot restore previews against file contents; drop file-specific
          // exportedAt/temp-path noise from confirmation binding by keying on id+sha.
          item = {
            ...openedItem,
            source: `${dir}#snapshot:${snapshotId}:${digest}`,
            // Bind confirmation to the snapshot bytes (deterministic across
            // processes), not to the transient conversion output.
            sourceSha256: digest,
          };
          sourceKey = snapshotId;
        } else {
          item = await previewRestoreFromZip(session.context, resolve(zipPath));
        }
        const code = await computeRestoreSummaryCode(item);
        if (preview) {
          const detailRows = flags.details
            ? item.preview.paged
              ? await item.preview.paged.page(0)
              : item.preview.changes
            : [];
          const summaryRows = flags.details
            ? detailRows.map((c) => ({
                collection: c.collection,
                id: c.entityId,
                action: restoreKind(c),
                fields: conflictDifferences(c),
                current: c.local,
                backup: c.remote,
              }))
            : await previewDiffPage(item, 0);
          const counts = item.preview.counts;
          return {
            preview: true,
            version: code,
            source: sourceKey,
            counts,
            total: counts.added + counts.changed + counts.removed,
            pagedEntries: item.preview.paged?.count,
            otherWorkspace: item.preview.otherWorkspace,
            changes: summaryRows,
            page: { offset: 0, limit: 50, returned: summaryRows.length },
          };
        }
        const state = await applyRestorePreview(
          item,
          expect,
          flags.backup ? String(flags.backup) : undefined,
        );
        const total = item.preview.counts;
        await item.dispose();
        item = undefined;
        return {
          status: snapshotId ? 'restored' : 'restored',
          version: code,
          counts: total,
          revision: state.revision,
        };
      } finally {
        await item?.dispose().catch(() => {});
        await rm(tempRoot, { recursive: true, force: true });
      }
    },
    /** Bounded memory merge-import (non-replace) from a ZIP archive. */
    async mergeImport(zipPath) {
      await requireWorkspace(session);
      const target = resolve(zipPath);
      if (!target.toLowerCase().endsWith('.zip'))
        throw new AppError('backup.legacyJsonImport');
      if (flags.backup !== undefined)
        await exportWorkspaceZip(
          session.context,
          resolve(String(flags.backup)),
        );
      const view = await session.readView();
      if (view.historyRemaining) throw new AppError('storage.incomplete');
      const opened = await session.context.archives.open(target);
      const conflictSpoolDir = await mkdtemp(
        join(tmpdir(), 'lifelog-merge-conflicts-'),
      );
      const conflictSpool = join(conflictSpoolDir, 'conflicts.ndjson');
      let count = 0;
      const localId = view.workspace.manifest.workspaceId;
      let archiveHeader = null;
      try {
        // Flush each batch before the reader can open the conflict file.
        await writeFile(conflictSpool, '', { mode: 0o600, flag: 'wx' });
        const parsed = await readArchive(
          opened.input,
          undefined,
          undefined,
          async (table, rows) => {
            if (table !== 'workspace/entries') return;
            const incomingRows = rows.map(([, r]) => r);
            const header = archiveHeader.workspace;
            // Wrap batch rows in the archive's own identity/metadata; collection
            // lists keep local shape (unused for entry-scoped merging).
            const archiveShell = {
              ...view.workspace,
              manifest: header.manifest,
              preferences: header.preferences,
              entries: incomingRows,
              entryWindow: undefined,
            };
            const scoped = await session.readScope({
              ids: incomingRows.map((r) => r.id),
              running: true,
            });
            const merged = mergeWorkspaces(
              null,
              { ...scoped.workspace, entryWindow: undefined },
              archiveShell,
            );
            const incomingIds = new Set(incomingRows.map((r) => r.id));
            const localIds = new Set(scoped.workspace.entries.map((e) => e.id));
            const entryConflicts = merged.conflicts.filter(
              (c) => c.collection === 'entries' && incomingIds.has(c.entityId),
            );
            if (entryConflicts.length)
              await appendFile(
                conflictSpool,
                entryConflicts.map((c) => JSON.stringify(c) + '\n').join(''),
              );
            const before = new Map(
              scoped.workspace.entries.map((e) => [e.id, e]),
            );
            const changedRows = merged.workspace.entries.filter(
              (e) =>
                incomingIds.has(e.id) &&
                (!before.has(e.id) || !sameContent(before.get(e.id), e)),
            );
            if (changedRows.length)
              await session.write(
                {
                  ids: [...incomingIds].filter((id) => localIds.has(id)),
                  running: true,
                },
                (s) => {
                  const changedById = new Map(
                    changedRows.map((e) => [e.id, e]),
                  );
                  const present = new Set(s.workspace.entries.map((e) => e.id));
                  s.workspace.entries = s.workspace.entries.map(
                    (e) => changedById.get(e.id) ?? e,
                  );
                  for (const e of changedRows)
                    if (!present.has(e.id)) s.workspace.entries.push(e);
                  s.localRevision = (s.localRevision || 0) + 1;
                },
              );
            count += rows.length;
          },
          (header) => {
            // Runs after verified catalog.json and before any streamed part/write.
            if (header.workspace.manifest.workspaceId !== localId)
              throw new Error(
                '仓库属于另一个工作区，请先导出本地备份，再载入仓库',
              );
            archiveHeader = header;
          },
        );
        // Persist collected conflicts in bounded chunks (each committed under
        // a shared transaction), then merge non-entry collections once.
        let batch = [];
        const flush = async () => {
          if (!batch.length) return;
          const chunk = batch;
          batch = [];
          await session.transact((s) => {
            s.conflicts = combineConflicts(s.conflicts || [], chunk);
            s.revision++;
            s.dirty = true;
          });
        };
        for await (const line of readLines(conflictSpool)) {
          batch.push(JSON.parse(line));
          if (batch.length >= 200) await flush();
        }
        await flush();
        const mergeCollections = (s) => {
          const local = { ...s.workspace, entries: [], entryWindow: undefined };
          const incoming = {
            ...parsed.workspace,
            entries: [],
            entryWindow: undefined,
          };
          const merged = mergeWorkspaces(null, local, incoming);
          for (const key of Object.keys(merged.workspace))
            if (key !== 'entries') s.workspace[key] = merged.workspace[key];
          s.conflicts = combineConflicts(s.conflicts || [], merged.conflicts);
          s.localRevision = (s.localRevision || 0) + 1;
        };
        const latest = await session.readView();
        if (latest.workspace.entryWindow)
          await session.write({ running: true }, mergeCollections);
        else await session.transact(mergeCollections);
        return { status: 'imported', entries: count };
      } finally {
        await opened.dispose();
        await rm(conflictSpoolDir, { recursive: true, force: true });
      }
    },
    async doctor() {
      await requireWorkspace(session);
      const view = await session.readView();
      const workspace = view.workspace.entryWindow
        ? (await session.readAll()).workspace
        : view.workspace;
      validateWorkspace(workspace);
      const git = getPlatform().git;
      const bytes = await git?.bytes().catch(() => null);
      return {
        valid: true,
        workspaceId: workspace.manifest.workspaceId,
        entries: workspace.entries.length,
        totalEntries:
          view.workspace.entryWindow?.total ?? workspace.entries.length,
        conflicts: view.conflicts?.length || 0,
        backend: 'shared-host',
        gitCacheBytes: typeof bytes === 'number' ? bytes : null,
        remoteConfigured: !!view.remote,
        transactionRecovery: 'ok',
        language: locale,
      };
    },
    async cache(sub) {
      if (sub === 'clear') {
        const cleared = await clearSyncCaches();
        return { status: 'cleared', bytes: cleared };
      }
      if (sub === 'info' || sub === undefined || sub === 'status') {
        const bytes = await syncCacheBytes();
        const git = getPlatform().git;
        return {
          sharedCacheBytes: bytes,
          gitCacheBytes: git ? await git.bytes() : null,
          backend: 'shared-host',
        };
      }
      throw new Error('用法：cache info / clear');
    },
    effectiveZoneText: (w) => effectiveZone(w),
  };
}
