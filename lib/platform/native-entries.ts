import type { StateEdit } from '../entry-transaction.ts';
import { clone, type Entry } from '../core.ts';
import { utcDay } from '../entry-path.ts';
import { sameContent } from '../content-equal.ts';
import { AppError } from '../errors.ts';
import {
  entryPatch,
  includeDestinations,
  includeSiblings,
  mismatchedMonths,
  recentEntryRange,
  selectFiles,
  selectionAgrees,
  stageEntryChanges,
  type FileCatalog,
  type FileSelection,
} from '../file-entries.ts';
import { readFileIndex, type CatalogRead } from '../monthly-index.ts';
import type { EntryScope, IndexProgress } from '../entry-transaction.ts';
import { initialState, type LocalState } from '../local-state.ts';
import { decodeDesktopState, type DesktopSnapshot } from '../desktop-state.ts';
import { announceWorkspace } from './workspace-events.ts';
import type { NativeInvoke } from './native-store.ts';

type Index = { stamp: string; catalog: FileCatalog };
const stale = () => new AppError('entryEdit.changed');
const after = (e: Entry, from: number) =>
  e.endedAt
    ? Date.parse(e.endedAt) > from
    : !e.deletedAt || Date.parse(e.startedAt) + 1 > from;

export function createFileEntries(
  invoke: NativeInvoke,
  readState: () => Promise<LocalState>,
) {
  const bound = new WeakMap<LocalState, Index>();
  // Only these two successful, metadata-only CAS steps are known to keep
  // every entry and the edit revision intact. Never infer that from a
  // similar-looking directory stamp or from an external write.
  const retagged = new Map<string, string>();
  function retag(old: string, next: string) {
    if (old === next) return;
    for (const [k, v] of retagged) if (v === old) retagged.set(k, next);
    retagged.set(old, next);
    if (retagged.size > 4) retagged.delete(retagged.keys().next().value!);
  }
  const latestStamp = (stamp: string) => retagged.get(stamp) ?? stamp;
  async function index(
    invalid = new Set<string>(),
    progress?: (value: IndexProgress) => void,
  ): Promise<Index | undefined> {
    let rebuild = invalid.size > 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const data = await invoke<CatalogRead | null>('workspace_catalog', {
        rebuild,
      });
      if (!data) return;
      const catalog = await readFileIndex(
        data,
        invalid,
        ({ operation, args }) =>
          invoke(
            operation === 'indexPage'
              ? 'workspace_index_page'
              : 'workspace_index',
            args,
          ),
        progress,
      );
      if (catalog && !data.fresh) return { stamp: data.stamp, catalog };
      rebuild = !catalog;
    }
    throw stale();
  }
  async function select(current: Index, selection: FileSelection) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const stamp = latestStamp(current.stamp);
      const snapshot = await invoke<DesktopSnapshot | null>(
        'workspace_select',
        { stamp, selection },
      );
      if (snapshot) {
        const state = decodeDesktopState(snapshot, initialState);
        state.dirty = snapshot.meta?.dirty !== false;
        return { snapshot, state, stamp };
      }
      if (latestStamp(stamp) === stamp) break;
    }
    throw stale();
  }

  async function readView(
    todayFirst = false,
    progress?: (value: IndexProgress) => void,
  ): Promise<LocalState> {
    let invalid = new Set<string>();
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await index(invalid, progress);
      if (!current) return readState();
      const range = recentEntryRange(Date.now(), todayFirst);
      const selection = selectFiles(current.catalog, { range, running: true });
      const selected = await select(current, selection).catch(
        (error: unknown) => {
          if (error instanceof AppError && error.code === 'entryEdit.changed')
            return null;
          throw error;
        },
      );
      if (!selected) continue;
      const { state } = selected;
      invalid = mismatchedMonths(current.catalog, selection, state.workspace);
      if (invalid.size) continue;
      state.workspace.entries = state.workspace.entries.filter((e) =>
        after(e, range.start),
      );
      state.workspace.entryWindow = {
        from: range.start,
        total: current.catalog.count,
      };
      bound.set(state, current);
      return state;
    }
    throw stale();
  }

  async function record(
    prior: LocalState,
    change: StateEdit,
    deferSync: boolean,
    scope: EntryScope = { running: true },
  ) {
    const current = bound.get(prior) ?? (await index());
    if (!current) throw stale();
    let selection = selectFiles(
      current.catalog,
      scope,
      prior.workspace.entries,
    );
    selection.write = true;
    if (scope.running) {
      const today = utcDay(Date.now());
      if (!selection.days?.includes(today)) selection.days?.push(today);
    }
    const selected = await select(current, selection);
    const { state } = selected;
    let { snapshot, stamp: selectedStamp } = selected;
    let previous = state.workspace;
    if (
      !selectionAgrees(current.catalog, selection, previous) ||
      prior.revision !== state.revision ||
      prior.workspace.manifest.workspaceId !== previous.manifest.workspaceId ||
      scope.ids?.some((id) => !previous.entries.some((e) => e.id === id))
    )
      throw stale();
    state.workspace = clone(previous);
    await change(state);
    for (const c of state.conflicts) {
      if (c.collection === 'preferences') continue;
      if (
        !sameContent(
          previous[c.collection].find((e) => e.id === c.entityId),
          state.workspace[c.collection].find((e) => e.id === c.entityId),
        )
      )
        throw new AppError('entryEdit.conflict');
    }
    const expanded = includeDestinations(
      selection,
      current.catalog,
      previous,
      state.workspace,
    );
    if (expanded) {
      const fresh = await select(current, expanded);
      if (
        fresh.state.revision !== prior.revision ||
        !selectionAgrees(current.catalog, expanded, fresh.state.workspace)
      )
        throw stale();
      includeSiblings(
        snapshot.files,
        fresh.snapshot.files,
        state.workspace,
        fresh.state.workspace,
      );
      previous = fresh.state.workspace;
      snapshot = fresh.snapshot;
      selectedStamp = fresh.stamp;
      selection = expanded;
    }
    const patch = entryPatch(
      current.catalog,
      previous,
      state.workspace,
      snapshot.meta?.entryMonths,
    );
    // Settings-only changes preserve even a hand-formatted JSON workspace.
    // The native journal still needs the original identity and preferences.
    if (!patch.modified) {
      for (const name of ['manifest.json', 'preferences.json'])
        if (snapshot.files[name]) patch.files[name] = snapshot.files[name];
    }
    stageEntryChanges(state, patch, deferSync);
    const changed = new Set(patch.changedIds);
    const replacements = new Map(
      state.workspace.entries
        .filter((e) => changed.has(e.id))
        .map((e) => [e.id, e]),
    );
    const from = prior.workspace.entryWindow?.from;
    const entries: Entry[] = [];
    for (const old of prior.workspace.entries) {
      const next = replacements.get(old.id);
      if (next) {
        if (
          !sameContent(
            old,
            previous.entries.find((e) => e.id === old.id),
          )
        )
          throw stale();
        replacements.delete(old.id);
      }
      const e = next ?? old;
      if (from === undefined || after(e, from)) entries.push(e);
    }
    for (const entry of replacements.values())
      if (from === undefined || after(entry, from)) entries.push(entry);
    const save = (stamp: string, expected: string) =>
      invoke<string | null>('workspace_record', {
        patch: {
          stamp,
          expected,
          selection,
          files: patch.files,
          removed: patch.removed,
          catalog: JSON.stringify(patch.catalog),
          monthCatalogs: patch.monthCatalogs,
          meta: {
            revision: state.revision,
            localRevision: state.localRevision,
            dirty: state.dirty,
            entryUndo: state.entryUndo,
            widgetSettings: state.widgetSettings,
            ...(state.agentReceipts
              ? { agentReceipts: state.agentReceipts }
              : {}),
            originals: patch.originals,
          },
          forceBackup: !!scope.protect,
        },
      });
    let stamp = await save(selectedStamp, snapshot.version);
    // The host releases its write lock between select and commit. Resolve
    // a racing receipt once, without replaying the business callback.
    if (stamp === null && latestStamp(selectedStamp) !== selectedStamp) {
      const fresh = await select(current, selection);
      if (
        fresh.state.revision !== prior.revision ||
        JSON.stringify(fresh.snapshot.files) !== JSON.stringify(snapshot.files)
      )
        throw stale();
      stamp = await save(fresh.stamp, fresh.snapshot.version);
    }
    if (stamp === null) throw stale();
    const result: LocalState = {
      ...prior,
      revision: state.revision,
      localRevision: state.localRevision,
      dirty: state.dirty,
      entryUndo: state.entryUndo,
      widgetSettings: state.widgetSettings,
      workspace: {
        ...state.workspace,
        entries,
        ...(from === undefined
          ? {}
          : { entryWindow: { from, total: patch.catalog.count } }),
      },
    };
    if (stamp) bound.set(result, { stamp, catalog: patch.catalog });
    announceWorkspace(result);
    return result;
  }

  async function range(
    query: { start: number; end: number },
    prior?: LocalState,
  ) {
    let current = prior ? bound.get(prior) : await index();
    if (!current) throw stale();
    for (let attempt = 0; attempt < 2; attempt++) {
      const selection = selectFiles(current.catalog, { range: query });
      const { state, stamp } = await select(current, selection);
      const invalid = mismatchedMonths(
        current.catalog,
        selection,
        state.workspace,
      );
      if (!invalid.size) {
        if (prior) bound.set(prior, current);
        return state.workspace.entries.filter(
          (e) =>
            !e.deletedAt &&
            Date.parse(e.startedAt) < query.end &&
            after(e, query.start),
        );
      }
      // An in-place edit can invalidate interval keys without moving a file.
      // Never bind this view to a different revision during that repair.
      if (attempt) break;
      const repaired = await index(invalid);
      if (!repaired || repaired.stamp !== stamp) throw stale();
      current = repaired;
    }
    throw stale();
  }
  async function entry(prior: LocalState, id: string) {
    const current = bound.get(prior);
    if (!current) throw stale();
    return (
      await select(
        current,
        selectFiles(current.catalog, { ids: [id] }, prior.workspace.entries),
      )
    ).state.workspace.entries.find((e) => e.id === id);
  }

  async function* history(prior: LocalState, signal: AbortSignal) {
    const current = bound.get(prior);
    if (!current) throw stale();
    const seen = new Set(prior.workspace.entries.map((e) => e.id));
    for (const folder of Object.keys(current.catalog.months).sort().reverse()) {
      if (signal.aborted || seen.size === current.catalog.count) return;
      const { state } = await select(current, { folders: [folder], ids: [] });
      if (signal.aborted) return;
      if (
        !selectionAgrees(
          current.catalog,
          { folders: [folder], ids: [] },
          state.workspace,
        )
      )
        throw stale();
      const rows = state.workspace.entries.filter((e) => !seen.has(e.id));
      for (const row of rows) seen.add(row.id);
      for (let i = 0; i < rows.length && !signal.aborted; i += 768)
        yield rows.slice(i, i + 768);
    }
    if (!signal.aborted && seen.size !== current.catalog.count) throw stale();
  }
  return {
    readView,
    record,
    range,
    entry,
    history,
    async entryUploads() {
      const { fileUploads } = await import('./native-entry-upload.ts');
      return fileUploads(invoke, bound, readView, retag);
    },
  };
}
