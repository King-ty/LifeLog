import { nextFileVersion } from '../file-base-version.ts';
import { locationsOf } from '../entry-path.ts';
import {
  planEntries,
  entryUploadLimit,
  type EntryChange,
  type EntryUploadStore,
} from '../entry-upload.ts';
import { sparse } from '../merge-base.ts';
import { decodeDesktopState, type DesktopSnapshot } from '../desktop-state.ts';
import {
  recentEntryRange,
  selectFiles,
  selectionAgrees,
  type FileCatalog,
} from '../file-entries.ts';
import { initialState, type LocalState } from '../local-state.ts';
import { announceWorkspace } from './workspace-events.ts';
import type { NativeInvoke } from './native-store.ts';
import type { Entry } from '../core.ts';

type FileIndex = { stamp: string; catalog: FileCatalog };
type Projection = {
  snapshot: DesktopSnapshot;
  base: unknown;
  pending: Record<string, number>;
  expected: string;
};

// The native host serializes the two metadata writes with CLI and widgets.
// Every write is conditional on both a directory/metadata stamp and the
// selected files. An intervening edit needs the ordinary three-way merge.
export function fileUploads(
  invoke: NativeInvoke,
  bound: WeakMap<LocalState, FileIndex>,
  readView: () => Promise<LocalState>,
  retag: (old: string, next: string) => void,
): EntryUploadStore {
  return {
    async begin(claim, view) {
      const index = bound.get(view);
      if (!index) return null;
      const selection = selectFiles(index.catalog, {
        range: recentEntryRange(Date.now()),
        running: true,
      });
      const projection = await invoke<Projection | null>(
        'workspace_entry_sync',
        { step: { action: 'read', selection, stamp: index.stamp } },
      );
      if (!projection) return null;
      const { snapshot, base, pending, expected } = projection;
      const current = decodeDesktopState(snapshot, initialState);
      claim.check(current);
      const w = current.workspace;
      if (
        !sparse(base) ||
        base.order ||
        base.id !== w.manifest.workspaceId ||
        current.syncOwner ||
        !snapshot.meta?.dirty ||
        current.conflicts.length ||
        current.baselineHead !== claim.head ||
        current.linkedWorkspaceId !== base.id ||
        current.linkedRemoteKey !== claim.key ||
        current.autoSync === false ||
        Object.keys(locationsOf(w) || {}).length ||
        !selectionAgrees(index.catalog, selection, w)
      )
        return null;

      const ids = Object.keys(pending || {});
      if (
        !ids.length ||
        ids.length > entryUploadLimit ||
        ids.length !== Object.keys(base.originals || {}).length
      )
        return null;
      const local = new Map(w.entries.map((e) => [e.id, e]));
      const rows: EntryChange[] = [];
      for (const id of ids) {
        const entry = local.get(id),
          original = base.originals['entries/' + id] as
            | Entry
            | null
            | undefined;
        if (
          !entry ||
          original === undefined ||
          (original !== null && original.id !== id) ||
          !Number.isSafeInteger(pending[id]) ||
          pending[id] < 0 ||
          pending[id] > current.revision
        )
          return null;
        rows.push({ entry, original });
      }
      const summary = nextFileVersion(
        base.checksum,
        w,
        rows,
        selection.folders,
        index.catalog.count,
      );
      if (!summary) return null;
      const plan = planEntries(claim, w, base, {}, rows, summary);
      if (!plan) return null;
      claim.check(current);
      const { batchId, changes, flight } = plan;
      const common = { selection, expected, owner: claim.owner, batchId };
      const stamp = await invoke<string | null>('workspace_entry_sync', {
        step: { action: 'claim', ...common, stamp: index.stamp, flight },
      });
      if (!stamp) return null;
      retag(index.stamp, stamp);
      return {
        batchId,
        changes,
        async confirm(head) {
          claim.check(current);
          const accepted = await invoke<string | null>('workspace_entry_sync', {
            step: {
              action: 'confirm',
              ...common,
              stamp,
              head,
              at: new Date().toISOString(),
            },
          });
          if (!accepted) return null;
          retag(stamp, accepted);
          const saved = await readView();
          claim.check(saved);
          announceWorkspace(saved);
          return saved;
        },
      };
    },
  };
}
