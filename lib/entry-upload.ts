import { replicaEngine } from './replica-engine.ts';
import {
  encodeDataFile,
  uid,
  storedEntryValidator,
  type Entry,
  type Workspace,
} from './core.ts';
import { entryDays, entryPath } from './entry-path.ts';
import { sameContent } from './content-equal.ts';
import {
  fileChange,
  type Change,
  type UploadProgress,
} from './github-upload.ts';
import type { LocalState } from './local-state.ts';
import type { SparseBase } from './merge-base.ts';

// Per read, never an eligibility test on the total number of pending IDs.
export const entryPageSize = 100;
export type UploadClaim = {
  preflight?: (
    batchId: string,
    plan: { changes: Change[]; existing: Set<string> },
  ) => void;
  manual?: boolean;
  owner: string;
  key: string;
  head: string;
  check: (state: LocalState) => void;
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
    checkpoint: (progress: UploadProgress) => Promise<void>;
    confirm: (head: string) => Promise<LocalState | null>;
  } | null>;
};
export type EntryChange = { entry: Entry; original: Entry | null };

// Include both ends of a move. Partition by physical day *before* batching
// reads, so pending rows split across ID pages never overwrite one another.
export function editsByDay(rows: EntryChange[]) {
  const days = new Map<string, { original: Entry[]; current: Entry[] }>();
  function day(entry: Entry) {
    const path = entryPath(entry);
    let group = days.get(path);
    if (!group) {
      group = { original: [], current: [] };
      days.set(path, group);
    }
    return group;
  }
  for (const { entry, original } of rows) {
    day(entry).current.push(entry);
    if (original) day(original).original.push(original);
  }
  return days;
}

export function dayVersions(
  path: string,
  entries: Entry[],
  edits: { original: Entry[]; current: Entry[] },
) {
  const siblings = new Map(entries.map((e) => [e.id, e]));
  for (const entry of edits.current) {
    if (!sameContent(siblings.get(entry.id), entry)) return null;
    siblings.delete(entry.id);
  }
  const prior = [...siblings.values(), ...edits.original];
  return {
    before: entryDays(prior).get(path),
    after: entryDays(entries).get(path),
  };
}

// Only changed day blobs and the compact recovery journal must survive a
// page. Keep one sorted plan, one batch ID and one atomic branch advance.
export function entryPlan() {
  const changes: Change[] = [];
  const existing = new Set<string>();
  return {
    add(path: string, old?: Entry[], next?: Entry[]) {
      if (old) existing.add(path);
      const content = next ? encodeDataFile(next) : undefined;
      const equal = !!old && !!next && encodeDataFile(old) === content;
      const decision =
        replicaEngine()?.blob(!!old, !!next, equal) ??
        (!next ? (old ? -1 : 0) : equal ? 0 : 1);
      if (decision < 0) changes.push(fileChange(path));
      if (decision > 0) changes.push(fileChange(path, content));
    },
    finish(
      claim: UploadClaim,
      workspace: Workspace,
      base: SparseBase,
      rows: EntryChange[],
      checksum: string,
    ) {
      if (!changes.length) return null;
      const confirmed: SparseBase = { ...base, checksum, originals: {} };
      const sent: SparseBase = { ...confirmed, originals: {} };
      const validate = storedEntryValidator(workspace);
      for (const { entry, original } of rows) {
        validate(entry);
        if (original) validate(original);
        sent.originals['entries/' + entry.id] = entry;
      }
      changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const batchId = uid();
      claim.preflight?.(batchId, { changes, existing });
      const flight = {
        batchId,
        expectedHead: claim.head,
        remoteKey: claim.key,
        sent,
        captured: confirmed,
      };
      return { batchId, changes, existing, flight, confirmed };
    },
  };
}
