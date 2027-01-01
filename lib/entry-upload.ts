import {
  encodeDataFile,
  uid,
  validateStoredEntry,
  type Entry,
  type Workspace,
} from './core.ts';
import { entryDays, entryPath } from './entry-path.ts';
import { sameContent } from './content-equal.ts';
import type { Change } from './github-upload.ts';
import type { LocalState } from './local-state.ts';
import type { SparseBase } from './merge-base.ts';

export const entryUploadLimit = 100;
export type UploadClaim = {
  manual?: boolean;
  owner: string;
  key: string;
  head: string;
  check: (state: LocalState) => void;
  fits: (changes: Change[], files: number, bytes: number) => boolean;
};
export type EntryUploadStore = {
  receive?: (
    delta: import('./entry-pull.ts').IncomingDays,
    view: LocalState,
  ) => Promise<LocalState | null>;

  begin: (
    claim: UploadClaim,
    view: LocalState,
  ) => Promise<{
    batchId: string;
    changes: Change[];
    existing: Set<string>;
    confirm: (head: string) => Promise<LocalState | null>;
  } | null>;
};
export type EntryChange = { entry: Entry; original: Entry | null };

export function affectedDays(rows: EntryChange[]) {
  const paths = new Set<string>();
  for (const { entry, original } of rows) {
    paths.add(entryPath(entry));
    if (original) paths.add(entryPath(original));
  }
  return paths;
}

// Rebuild the exact preimages from every sibling on the two sides of a
// move. An occupied day must never be retired when one record leaves it.
export function uploadDays(entries: Entry[], rows: EntryChange[]) {
  const affected = affectedDays(rows);
  const selected = entries.filter((e) => affected.has(entryPath(e)));
  const after = new Map(selected.map((e) => [e.id, e]));
  for (const { entry } of rows) {
    if (!sameContent(after.get(entry.id), entry)) return null;
    after.delete(entry.id);
  }
  const previous = [...after.values()];
  for (const { original } of rows) if (original) previous.push(original);
  return {
    paths: [...affected].sort(),
    before: entryDays(previous),
    after: entryDays(selected),
  };
}

export function planEntries(
  claim: UploadClaim,
  workspace: Workspace,
  base: SparseBase,
  rows: EntryChange[],
  days: NonNullable<ReturnType<typeof uploadDays>>,
  version: { files: number; bytes: number; checksum: string },
) {
  const changes: Change[] = [];
  const confirmed: SparseBase = {
    ...base,
    checksum: version.checksum,
    originals: {},
  };
  const sent: SparseBase = { ...confirmed, originals: {} };
  for (const { entry, original } of rows) {
    validateStoredEntry(entry, workspace);
    if (original) validateStoredEntry(original, workspace);
    sent.originals['entries/' + entry.id] = entry;
  }
  for (const path of days.paths) {
    const old = days.before.get(path),
      next = days.after.get(path);
    if (!next) {
      if (old) changes.push({ path, mode: '100644', type: 'blob', sha: null });
      continue;
    }
    const content = encodeDataFile(next);
    if (!old || encodeDataFile(old) !== content)
      changes.push({ path, mode: '100644', type: 'blob', content });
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
    sent,
    captured: confirmed,
  };
  return {
    batchId,
    changes,
    existing: new Set(days.before.keys()),
    flight,
    confirmed,
  };
}
