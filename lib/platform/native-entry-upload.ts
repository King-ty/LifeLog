import { currentBase, proveDays } from '../entry-pull.ts';
import { nextFileVersion } from '../file-base-version.ts';
import {
  planEntries,
  uploadDays,
  entryUploadLimit,
  type EntryChange,
  type EntryUploadStore,
} from '../entry-upload.ts';
import { sparse } from '../merge-base.ts';
import { decodeDesktopState, type DesktopSnapshot } from '../desktop-state.ts';
import {
  selectionAgrees,
  entryPatch,
  type FileCatalog,
} from '../file-entries.ts';
import { entryPath } from '../entry-path.ts';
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
    async receive(delta, view) {
      const index = bound.get(view);
      if (!index) return null;
      const folders = [
        ...new Set([...delta.before.keys()].map((path) => path.slice(8, 15))),
      ].sort();
      // Check IDs against private monthly membership lists too. If another
      // folder already owns a new ID, fall back to full reconciliation.
      const ids = [...delta.after.values()].flatMap((day) =>
        day.map((row) => row.id),
      );
      const selection = { folders, ids };
      const projection = await invoke<Projection | null>(
        'workspace_entry_sync',
        {
          step: {
            action: 'pull',
            manual: delta.manual,
            selection,
            stamp: index.stamp,
          },
        },
      );
      if (!projection) return null;
      const { base, snapshot, pending } = projection;
      const current = decodeDesktopState(snapshot, initialState);
      const w = current.workspace;
      if (
        !sparse(base) ||
        base.order ||
        base.id !== w.manifest.workspaceId ||
        Object.keys(base.originals).length ||
        Object.keys(pending ?? {}).length ||
        !currentBase(delta, current) ||
        w.entries.some((e) => !folders.includes(entryPath(e).slice(8, 15))) ||
        !selectionAgrees(index.catalog, selection, w)
      )
        return null;
      const proof = await proveDays(delta, w);
      if (!proof) return null;
      const patch = entryPatch(
        index.catalog,
        w,
        proof.next,
        snapshot.meta?.entryMonths,
      );
      const summary = nextFileVersion(
        base.checksum,
        proof.next,
        proof.rows,
        folders,
        patch.catalog.count,
      );
      if (!summary || !patch.modified) return null;
      delta.check(current);
      const stamp = await invoke<string | null>('workspace_record', {
        patch: {
          stamp: index.stamp,
          expected: snapshot.version,
          selection,
          files: patch.files,
          removed: patch.removed,
          forceBackup: false,
          catalog: JSON.stringify(patch.catalog),
          monthCatalogs: patch.monthCatalogs,
          meta: {
            revision: current.revision + 1,
            dirty: false,
            originals: {},
            pull: {
              previous: delta.previous,
              head: delta.head,
              key: delta.key,
              base: base.checksum,
              checksum: summary.checksum,
              at: new Date().toISOString(),
            },
          },
        },
      });
      if (!stamp) return null;
      // A content change invalidates all outstanding local edit handles.
      const saved = await readView();
      delta.check(saved);
      announceWorkspace(saved);
      return saved;
    },
    async begin(claim, view) {
      const index = bound.get(view);
      if (!index) return null;
      // Ask for the pending IDs under the same stamp first. A backdated
      // edit must not force an unrelated recent (or full) workspace read.
      const project = (folders: string[]) =>
        invoke<Projection | null>('workspace_entry_sync', {
          step: {
            action: 'read',
            manual: claim.manual,
            selection: { folders, ids: [] },
            stamp: index.stamp,
          },
        });
      const header = await project([]);
      if (!header || !sparse(header.base) || header.base.order) return null;
      const missing = new Set(Object.keys(header.pending || {}));
      if (!missing.size || missing.size > entryUploadLimit) return null;
      const folders = new Set<string>();
      const include = (entry: Entry) =>
        folders.add(entryPath(entry).slice(8, 15));
      for (const id of missing) {
        const original = header.base.originals['entries/' + id];
        if (original) include(original as Entry);
      }
      for (const entry of view.workspace.entries)
        if (missing.delete(entry.id)) include(entry);
      if (missing.size) {
        // A cold edit may have moved since the last sync. Resolve its
        // current day via the private monthly lists before proving both ends.
        const located = await invoke<DesktopSnapshot | null>(
          'workspace_select',
          {
            stamp: index.stamp,
            selection: { ids: [...missing], folders: [] },
          },
        );
        if (!located) return null;
        for (const entry of decodeDesktopState(located, initialState).workspace
          .entries)
          if (missing.delete(entry.id)) include(entry);
        if (missing.size) return null;
      }
      const selection = { folders: [...folders].sort(), ids: [] };
      const projection = await project(selection.folders);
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
        (!claim.manual && current.autoSync === false) ||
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
            Entry | null | undefined;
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
      const days = uploadDays(w.entries, rows);
      if (!days) return null;
      const plan = planEntries(claim, w, base, rows, days, summary);
      if (!plan) return null;
      claim.check(current);
      const { batchId, changes, flight } = plan;
      const common = {
        manual: claim.manual,
        selection,
        expected,
        owner: claim.owner,
        batchId,
      };
      const stamp = await invoke<string | null>('workspace_entry_sync', {
        step: { action: 'claim', ...common, stamp: index.stamp, flight },
      });
      if (!stamp) return null;
      retag(index.stamp, stamp);
      return {
        batchId,
        changes,
        existing: plan.existing,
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
