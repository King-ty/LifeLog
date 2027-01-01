import {
  type LocalState,
  readState,
  restoreBackupState,
  transact,
} from './browser-store.ts';
import type { parseBackup } from './backup-format.ts';
import { guardRestore, restoreDifferences } from './restore-review.ts';

const full = { withBaseline: true, withJoinBackups: true };
export async function previewRestore(
  parsed: ReturnType<typeof parseBackup>,
  fromFile: boolean,
) {
  const original = await readState(full);
  guardRestore(original, original);
  return {
    original,
    parsed,
    fromFile,
    ...restoreDifferences(original.workspace, parsed.workspace),
  };
}
export type ProtectBackup = (
  data: LocalState,
  streams?: ReadonlyMap<string, import('./archive-backup.ts').ArchiveRows>,
) => Promise<unknown>;
export type RestorePreview = Awaited<ReturnType<typeof previewRestore>> & {
  paged?: {
    count: number;
    /** Same order as unfiltered detail pages, without loading either body. */
    summaries: () => Iterable<{
      collection: import('./core.ts').Conflict['collection'];
      entityId: string;
      kind: import('./restore-review.ts').RestoreKind;
    }>;
    page: (
      offset: number,
      filter?: import('./restore-review.ts').RestoreKind,
    ) => Promise<import('./core.ts').Conflict[]>;
    refresh: () => Promise<RestorePreview>;
    dispose: () => Promise<void>;
    apply: (protect?: ProtectBackup) => Promise<LocalState>;
  };
};

export async function applyRestore(
  preview: RestorePreview,
  protect?: ProtectBackup,
) {
  if (preview.paged) return preview.paged.apply(protect);
  const { original, parsed, fromFile } = preview;
  if (fromFile && protect) {
    guardRestore(original, await readState(full));
    await protect(original);
  }
  // Native stores verify the file version again when they write the journal.
  // IndexedDB rechecks the preview inside the replacement transaction.
  return transact((s) => {
    guardRestore(original, s);
    restoreBackupState(s, {
      format: 'timeflow-backup',
      version: 1,
      ...parsed,
    });
  }, full);
}
