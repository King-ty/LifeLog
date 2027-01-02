import { allowIncremental } from '../transfer.ts';
import { currentBase, proveDays } from '../entry-pull.ts';
import { fileMonthUpdate, nextFileVersion } from '../file-base-version.ts';
import {
  entryPlan,
  entryPageSize,
  type EntryChange,
  type EntryUploadStore,
} from '../entry-upload.ts';
import { sparse } from '../merge-base.ts';
import { decodeDesktopState, type DesktopSnapshot } from '../desktop-state.ts';
import {
  selectionAgrees,
  buildFileCatalog,
  monthCatalogs,
  entryPatch,
  type FileCatalog,
} from '../file-entries.ts';
import { batches } from '../sync-batches.ts';
import { AppError } from '../errors.ts';
import { entryDays, entryPath } from '../entry-path.ts';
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
      // The final transaction needs complete changed days and an ID collision
      // check. Prove other days of a multi-month pull one month at a time.
      const split = folders.length > 1;
      const selection = split
        ? {
            folders: [],
            ids,
            days: [...delta.before.keys()].map((path) => path.slice(8, 18)),
          }
        : { folders, ids };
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
        !(await currentBase(delta, current)) ||
        w.entries.some((e) =>
          split
            ? !delta.before.has(entryPath(e))
            : !folders.includes(entryPath(e).slice(8, 15)),
        ) ||
        !selectionAgrees(index.catalog, selection, w)
      )
        return null;
      const proof = await proveDays(delta, w);
      if (!proof) return null;
      const pages: { folder: string; expected: string }[] = [];
      const shards: Record<string, string> = {};
      const update = split ? fileMonthUpdate(base.checksum) : null;
      if (split) {
        if (!update) return null;
        const incoming = new Map<string, Entry[]>();
        for (const entry of proof.next.entries) {
          const month = entryPath(entry).slice(8, 15);
          const target = incoming.get(month) ?? [];
          target.push(entry);
          incoming.set(month, target);
        }
        for (const folder of folders) {
          const part = { folders: [folder], ids: [] };
          const page = await invoke<Projection | null>('workspace_entry_sync', {
            step: {
              action: 'pull',
              selection: part,
              manual: delta.manual,
              stamp: index.stamp,
            },
          });
          if (!page) return null;
          const local = decodeDesktopState(page.snapshot, initialState);
          const month = local.workspace;
          if (
            !(await currentBase(delta, local)) ||
            local.revision !== current.revision ||
            !selectionAgrees(index.catalog, part, month)
          )
            return null;
          const kept = month.entries.filter(
            (entry) => !delta.before.has(entryPath(entry)),
          );
          if (
            !update.replace(
              folder,
              month,
              month.entries,
              kept.concat(incoming.get(folder) ?? []),
            )
          )
            return null;
          Object.assign(
            shards,
            monthCatalogs(buildFileCatalog(month), [folder]),
          );
          pages.push({ folder, expected: page.expected });
        }
      }
      const patch = entryPatch(
        index.catalog,
        w,
        proof.next,
        split ? shards : snapshot.meta?.entryMonths,
      );
      const summary = update
        ? update.finish(patch.catalog.count)
        : nextFileVersion(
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
              pages,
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
      const selection = { folders: [], ids: [] };
      const header = await invoke<Projection | null>('workspace_entry_sync', {
        step: {
          action: 'read',
          selection,
          stamp: index.stamp,
          manual: claim.manual,
        },
      });
      if (!header || !sparse(header.base) || header.base.order) return null;
      const { base, pending, snapshot } = header;
      const current = decodeDesktopState(snapshot, initialState);
      claim.check(current);
      const w = current.workspace;
      const missing = new Set(Object.keys(pending || {}));
      if (
        !missing.size ||
        missing.size !== Object.keys(base.originals).length ||
        base.id !== w.manifest.workspaceId ||
        current.linkedWorkspaceId !== base.id ||
        !(await allowIncremental({
          matchingHead: current.baselineHead === claim.head,
          matchingRemote: current.linkedRemoteKey === claim.key,
          conflicts: !!current.conflicts.length,
          busy: !!(
            current.syncOwner ||
            current.flight ||
            current.initialUpload
          ),
          recovering: !!current.recoveryPending,
          incomplete: !!(current.historyRemaining || current.historyProgress),
          automatic: !claim.manual,
          enabled: current.autoSync !== false,
          sending: true,
          dirty: !!snapshot.meta?.dirty,
        }))
      )
        return null;
      const update = fileMonthUpdate(base.checksum);
      if (!update) return null;
      const months = new Map<
        string,
        { ids: Set<string>; originals: Entry[] }
      >();
      const monthOf = (entry: Entry) => {
        const m = entryPath(entry).slice(8, 15);
        let value = months.get(m);
        if (!value) {
          value = { ids: new Set(), originals: [] };
          months.set(m, value);
        }
        return value;
      };
      for (const id of missing) {
        const original = base.originals['entries/' + id] as
          | Entry
          | null
          | undefined;
        if (
          original === undefined ||
          (original !== null && original.id !== id) ||
          !Number.isSafeInteger(pending[id]) ||
          pending[id] < 0 ||
          pending[id] > current.revision
        )
          return null;
        if (original) monthOf(original).originals.push(original);
      }
      const locate = (entry: Entry) => {
        if (missing.delete(entry.id)) monthOf(entry).ids.add(entry.id);
      };
      view.workspace.entries.forEach(locate);
      // Bound the cold lookup even when IDs are distributed across years.
      // Re-read the actual rows from a verified complete month below.
      for (const ids of batches([...missing], () => 1, entryPageSize)) {
        const located = await invoke<DesktopSnapshot | null>(
          'workspace_select',
          {
            stamp: index.stamp,
            selection: { ids, folders: [] },
          },
        );
        if (!located) return null;
        decodeDesktopState(located, initialState).workspace.entries.forEach(
          locate,
        );
      }
      if (missing.size) return null;
      const pages: { folder: string; expected: string }[] = [];
      const rows: EntryChange[] = [];
      const builder = entryPlan();
      for (const [folder, { ids, originals }] of months) {
        const part = { folders: [folder], ids: [] };
        const page = await invoke<Pick<
          Projection,
          'snapshot' | 'expected'
        > | null>('workspace_entry_sync', {
          step: {
            action: 'page',
            selection: part,
            stamp: index.stamp,
            manual: claim.manual,
          },
        });
        if (!page) return null;
        const live = decodeDesktopState(page.snapshot, initialState);
        claim.check(live);
        const workspace = live.workspace;
        if (
          live.revision !== current.revision ||
          !selectionAgrees(index.catalog, part, workspace)
        )
          return null;
        const previous = originals.slice();
        const touched = new Set(originals.map(entryPath));
        for (const entry of workspace.entries) {
          if (entryPath(entry).slice(8, 15) !== folder) return null;
          if (ids.delete(entry.id)) {
            rows.push({
              entry,
              original: base.originals['entries/' + entry.id] as Entry | null,
            });
            touched.add(entryPath(entry));
          } else {
            if (Object.hasOwn(pending, entry.id)) return null;
            previous.push(entry);
          }
        }
        if (
          ids.size ||
          !update.replace(folder, workspace, previous, workspace.entries)
        )
          return null;
        const before = entryDays(previous),
          after = entryDays(workspace.entries);
        for (const path of touched)
          builder.add(path, before.get(path), after.get(path));
        pages.push({ folder, expected: page.expected });
      }
      const summary = update.finish(index.catalog.count);
      if (!summary) return null;
      const plan = builder.finish(claim, w, base, rows, summary.checksum);
      if (!plan) return null;
      claim.check(current);
      const { batchId, changes, flight } = plan;
      const common = {
        manual: claim.manual,
        selection,
        expected: header.expected,
        pages,
        owner: claim.owner,
        batchId,
      };
      let stamp = await invoke<string | null>('workspace_entry_sync', {
        step: { action: 'claim', ...common, stamp: index.stamp, flight },
      });
      if (!stamp) return null;
      retag(index.stamp, stamp);
      return {
        batchId,
        changes,
        existing: plan.existing,
        async checkpoint(progress) {
          claim.check(current);
          const next = await invoke<string | null>('workspace_entry_sync', {
            step: {
              action: 'checkpoint',
              stamp,
              selection,
              owner: claim.owner,
              manual: claim.manual,
              batchId,
              progress,
            },
          });
          if (!next || !stamp) throw new AppError('sync.uploadInvalid');
          retag(stamp, next);
          stamp = next;
        },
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
          if (!accepted || !stamp) return null;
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
