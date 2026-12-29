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
export type RestorePreview = Awaited<ReturnType<typeof previewRestore>>;

export async function applyRestore(
  preview: RestorePreview,
  protect?: (data: LocalState) => Promise<unknown>,
) {
  const { original, parsed, fromFile } = preview;
  if (fromFile && protect) {
    guardRestore(original, await readState(full));
    await protect(original);
  }
  // Native stores verify the file version again when they write the journal.
  // IndexedDB rechecks the preview inside the replacement transaction.
  return transact(
    (s) => {
      guardRestore(original, s);
      restoreBackupState(s, {
        format: 'timeflow-backup',
        version: 1,
        ...parsed,
      });
    },
    { forceBackup: !fromFile, ...full },
  );
}
