import { clone } from '../../lib/core.ts';
import { workspaceExists } from './ops.mjs';

function mergeEntries(...lists) {
  const map = new Map();
  for (const list of lists) for (const e of list) map.set(e.id, e);
  return [...map.values()];
}

/** Bounded, shared-backend storage adapter matching the agent protocol's
 * `store.read/save` contract (no full-workspace scans for scoped requests). */
export function createAgentStore(session) {
  const read = async (scope = {}) => {
    if (!(await workspaceExists(session))) return null;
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
    const scope = loaded?.scope || {};
    const ids = (workspace.entries || []).map((e) => e.id);
    const stateView = await session.readView();
    const change = (s) => {
      const requestedRanges = [
        ...(scope.ranges || []),
        ...(scope.range ? [scope.range] : []),
      ];
      const keep = new Set(ids);
      for (const e of s.workspace.entries)
        if (
          !keep.has(e.id) &&
          (requestedRanges.length === 0 || !scope.readOnly)
        )
          keep.add(e.id);
      // Keep every row in the loaded selection, replacing/adding edited ones.
      const edited = new Map(workspace.entries.map((e) => [e.id, e]));
      const merged = [];
      const done = new Set();
      for (const e of s.workspace.entries) {
        if (edited.has(e.id)) {
          merged.push(edited.get(e.id));
          done.add(e.id);
        } else merged.push(e);
      }
      for (const e of workspace.entries)
        if (!done.has(e.id)) {
          merged.push(e);
          done.add(e.id);
        }
      s.workspace = { ...workspace, entries: merged };
      s.agentReceipts = meta.agentReceipts;
      s.entryUndo = meta.entryUndo ?? undefined;
      s.localRevision = (s.localRevision || 0) + 1;
    };
    if (stateView.workspace.entryWindow) {
      await session.write(
        {
          running: true,
          ...(scope.ids ? { ids: [...new Set([...ids, ...scope.ids])] } : {}),
        },
        change,
      );
    } else await session.transact(change);
  };
  return { read, save };
}
