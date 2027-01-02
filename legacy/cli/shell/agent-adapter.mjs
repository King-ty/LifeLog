import { clone } from '../../../lib/core.ts';
import { sameContent } from '../../../lib/content-equal.ts';
import { workspaceDirPresent } from './ops.mjs';

function mergeEntries(...lists) {
  const map = new Map();
  for (const list of lists) for (const e of list) map.set(e.id, e);
  return [...map.values()];
}

/** Bounded, shared-backend storage adapter matching the agent protocol's
 * `store.read/save` contract (no full-workspace scans for scoped requests). */
export function createAgentStore(getSession, dir) {
  const read = async (scope = {}) => {
    if (!workspaceDirPresent(dir)) return null;
    const session = await getSession();
    const base = await session.readView();
    const ranges = [
      ...(scope.ranges || []),
      ...(scope.range ? [scope.range] : []),
    ];
    const parts = [base.workspace.entries];
    for (const range of ranges)
      parts.push(
        (await session.readScope({ range, running: !!scope.running })).workspace
          .entries,
      );
    if (scope.ids?.length)
      parts.push(
        (await session.readScope({ ids: scope.ids, running: !!scope.running }))
          .workspace.entries,
      );
    const entries = mergeEntries(...parts);
    return {
      workspace: {
        ...clone(base.workspace),
        entries: clone(entries),
        entryWindow: undefined,
      },
      meta: clone(base),
      scope: { ...scope },
      stamp: String(base.revision),
    };
  };
  const save = async (loaded, workspace, meta) => {
    const session = await getSession();
    // Persist only what this batch changed relative to its loaded snapshot:
    // re-injecting untouched window rows would collide with destination-day
    // sibling expansion in the shared recorder (duplicate IDs).
    const priorEntries = new Map(
      (loaded?.workspace?.entries || []).map((e) => [e.id, e]),
    );
    const changed = (workspace.entries || []).filter(
      (e) => !priorEntries.has(e.id) || !sameContent(priorEntries.get(e.id), e),
    );
    const changedById = new Map(changed.map((e) => [e.id, e]));
    const removedIds = new Set(
      [...priorEntries.keys()].filter(
        (id) => !(workspace.entries || []).some((e) => e.id === id),
      ),
    );
    const loadedIds = [...priorEntries.keys()];
    const stateView = await session.readView();
    const change = (s) => {
      s.workspace = { ...workspace, entries: s.workspace.entries };
      const present = new Set(s.workspace.entries.map((e) => e.id));
      s.workspace.entries = s.workspace.entries
        .filter((e) => !removedIds.has(e.id))
        .map((e) => changedById.get(e.id) ?? e);
      for (const row of changed)
        if (!present.has(row.id)) s.workspace.entries.push(clone(row));
      s.agentReceipts = meta.agentReceipts;
      s.entryUndo = meta.entryUndo ?? undefined;
      s.localRevision = (s.localRevision || 0) + 1;
    };
    // Select existing (loaded) rows only; brand-new rows are added inside the
    // commit callback (the shared recorder requires selected IDs to exist).
    if (stateView.workspace.entryWindow)
      await session.write(
        { running: true, ...(loadedIds.length ? { ids: loadedIds } : {}) },
        change,
      );
    else await session.transact(change);
  };
  return { read, save };
}
