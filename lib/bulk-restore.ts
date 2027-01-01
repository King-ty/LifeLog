import type { ArchiveInput, ArchiveRows } from './archive-backup.ts';
import type {
  BulkSession,
  BulkSource,
  BulkWorkspace,
} from './bulk-workspace.ts';
import type { Conflict, Entry } from './core.ts';
import type { RestorePreview } from './restore-workspace.ts';
import { previewRestore } from './restore-workspace.ts';
import { getPlatform } from './platform/index.ts';
import { readBackupImport, saveBackupArchive } from './backup-import.ts';
import { readState, restoreBackupState } from './browser-store.ts';
import {
  restoreDifferences,
  restoreKind,
  guardRestore,
  type RestoreKind,
} from './restore-review.ts';
import { sameContent } from './content-equal.ts';

export function backupStreams(source: BulkWorkspace) {
  const streams = new Map<string, ArchiveRows>();
  streams.set('workspace/entries', source.entries.pages());
  if (source.base) streams.set('baseline/entries', source.base.pages());
  return streams;
}

export async function exportWorkspace(name: string) {
  const session = await getPlatform().workspace.bulk?.();
  if (!session)
    return saveBackupArchive(
      name,
      await readState({ withBaseline: true, withJoinBackups: true }),
    );
  try {
    const source = await session.current();
    await saveBackupArchive(name, source.state, backupStreams(source));
  } finally {
    await session.dispose().catch(() => {});
  }
}

const entryChange = (
  entityId: string,
  local?: Entry,
  remote?: Entry,
): Conflict => ({
  collection: 'entries',
  entityId,
  id: 'entries/' + entityId,
  local: local ?? null,
  remote: remote ?? null,
  base: null,
});

type Diff = { id: string; kind: RestoreKind };
async function review(
  session: BulkSession,
  source: BulkSource,
  parsed: RestorePreview['parsed'],
  entries: BulkWorkspace['entries'],
  base: BulkWorkspace['base'],
  signal?: AbortSignal,
): Promise<RestorePreview> {
  const original = source.state;
  guardRestore(original, original);
  const {
    counts,
    changes: other,
    otherWorkspace,
  } = restoreDifferences(original.workspace, parsed.workspace);
  const refs: Diff[] = [];
  const add = (id: string, before?: Entry, after?: Entry) => {
    // A local-only ID proves removal. Neither body is loaded for this case.
    const kind = after
      ? restoreKind(entryChange(id, before, after))
      : 'removed';
    counts[kind]++;
    refs.push({ id, kind });
  };
  for await (const rows of entries.pages()) {
    signal?.throwIfAborted();
    const ids = rows
      .map(([, e]) => e.id)
      .filter((id) => source.entries.ids.has(id));
    const before = !ids.length
      ? new Map<string, Entry>()
      : await (source.lookup?.(ids) ?? source.entries.select(ids));
    for (const [, row] of rows) {
      const old = before.get(row.id);
      if (!sameContent(row, old)) add(row.id, old, row);
    }
  }
  for (const id of source.entries.ids.keys()) if (!entries.ids.has(id)) add(id);
  signal?.throwIfAborted();
  await session.check(source);
  // Retain only identities and kinds. Even an entirely different workspace
  // needs at most one screen of before/after bodies for rendering.
  async function page(offset: number, filter?: RestoreKind) {
    const ids: string[] = [];
    const start = filter ? 0 : Math.max(0, Math.min(offset, refs.length));
    offset -= start;
    for (let i = start; i < refs.length; i++) {
      const ref = refs[i];
      if (filter && filter !== ref.kind) continue;
      if (offset > 0) {
        offset--;
        continue;
      }
      ids.push(ref.id);
      if (ids.length === 50) break;
    }
    const local = await source.entries.select(ids);
    const remote = await entries.select(ids);
    const changes = ids.map((id) =>
      entryChange(id, local.get(id), remote.get(id)),
    );
    if (changes.length < 50)
      changes.push(
        ...other
          .filter((c) => !filter || restoreKind(c) === filter)
          .slice(offset, offset + 50 - changes.length),
      );
    return changes;
  }
  return {
    fromFile: true,
    original,
    parsed,
    otherWorkspace,
    counts,
    changes: await page(0),
    paged: {
      count: entries.count,
      *summaries() {
        for (const { id, kind } of refs)
          yield { collection: 'entries' as const, entityId: id, kind };
        for (const change of other)
          yield {
            collection: change.collection,
            entityId: change.entityId,
            kind: restoreKind(change),
          };
      },
      page,
      dispose: () => session.dispose(),
      refresh: async () =>
        review(session, await session.current(), parsed, entries, base),
      async apply(protect) {
        await session.check(source);
        if (protect) await protect(original, backupStreams(source));
        const next = { ...original };
        restoreBackupState(next, {
          format: 'timeflow-backup',
          version: 1,
          ...parsed,
        });
        const saved = await session.commit(source, {
          state: next,
          entries,
          base: next.baseline ? base : undefined,
        });
        await session.dispose().catch(() => {});
        return saved;
      },
    },
  };
}

export async function previewArchive(
  file: ArchiveInput,
  signal?: AbortSignal,
): Promise<RestorePreview> {
  const session = await getPlatform().workspace.bulk?.();
  if (!session)
    return previewRestore(await readBackupImport(file, signal), true);
  try {
    const { readArchive } = await import('./archive-backup.ts');
    const entries = session.table(),
      base = session.table();
    const parsed = await readArchive(file, undefined, signal, (name, rows) =>
      (name === 'workspace/entries' ? entries : base).append(rows),
    );
    await entries.validate(parsed.workspace, signal);
    if (parsed.recovery?.baseline)
      await base.validate(parsed.recovery.baseline, signal);
    signal?.throwIfAborted();
    return await review(
      session,
      await session.current(signal),
      parsed,
      entries,
      base,
      signal,
    );
  } catch (error) {
    await session.dispose().catch(() => {});
    throw error;
  }
}
