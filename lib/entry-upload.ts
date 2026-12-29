import {
  encodeDataFile,
  uid,
  validateStoredEntry,
  type Entry,
  type Workspace,
} from './core.ts';
import { entryPath, type EntryLocations } from './entry-path.ts';
import type { Change } from './github-upload.ts';
import type { LocalState } from './local-state.ts';
import type { SparseBase } from './merge-base.ts';

export const entryUploadLimit = 100;
export type UploadClaim = {
  owner: string;
  key: string;
  head: string;
  check: (state: LocalState) => void;
  fits: (changes: Change[], files: number, bytes: number) => boolean;
};
export type EntryUploadStore = {
  begin: (
    claim: UploadClaim,
    view: LocalState,
  ) => Promise<{
    batchId: string;
    changes: Change[];
    confirm: (head: string) => Promise<LocalState | null>;
  } | null>;
};
export type EntryChange = { entry: Entry; original: Entry | null };

// Storage verifies preimages and supplies exact totals. Both implementations
// use the same paths, bytes and recovery format as a complete GitHub commit.
export function planEntries(
  claim: UploadClaim,
  workspace: Workspace,
  base: SparseBase,
  previous: EntryLocations,
  rows: EntryChange[],
  version: { files: number; bytes: number; checksum: string },
) {
  const locations = { ...previous };
  const changes: Change[] = [];
  const confirmed: SparseBase = {
    ...base,
    checksum: version.checksum,
    originals: {},
  };
  const sent: SparseBase = { ...confirmed, originals: {} };
  for (const { entry, original } of rows) {
    validateStoredEntry(entry, workspace);
    const path = entryPath(entry, locations);
    const content = encodeDataFile(entry);
    let unchanged = false;
    if (original) {
      validateStoredEntry(original, workspace);
      const oldPath = entryPath(original, locations);
      // Moving into a legacy folder can leave the physical path unchanged.
      // Retire the override when the folder is now canonical.
      if (Object.hasOwn(locations, entry.id) && path === entryPath(entry))
        delete locations[entry.id];
      if (oldPath !== path)
        changes.push({
          path: oldPath,
          mode: '100644',
          type: 'blob',
          sha: null,
        });
      else unchanged = encodeDataFile(original) === content;
    }
    if (!unchanged)
      changes.push({ path, mode: '100644', type: 'blob', content });
    sent.originals['entries/' + entry.id] = entry;
  }
  if (!changes.length || !claim.fits(changes, version.files, version.bytes))
    return null;
  // The remote was verified at the stored base. In this case the immutable
  // sent candidate is also the captured local version.
  const batchId = uid();
  const flight = {
    batchId,
    expectedHead: claim.head,
    remoteKey: claim.key,
    sentLocations: locations,
    sent,
    captured: confirmed,
  };
  return { batchId, changes, flight, confirmed, locations };
}
