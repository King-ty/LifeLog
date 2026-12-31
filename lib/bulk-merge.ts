import {
  combineConflicts,
  mergeWorkspaces,
  type Entry,
  type Workspace,
} from './core.ts';
import { entryEditMarker } from './entry-edit-conflicts.ts';
import type { EntryPages } from './entry-pages.ts';
import type {
  BulkSession,
  BulkSource,
  BulkWorkspace,
} from './bulk-workspace.ts';
import { sameContent, sameWorkspaceContent } from './content-equal.ts';
import { joinWorkspace } from './join-workspace.ts';
import { remoteKey, finishHistory } from './browser-store.ts';
import { SyncError } from './sync-error.ts';

// Preserve split / merge families even when members move to different days.
// Only the IDs need to outlive a page. Resolve transitive links iteratively.
async function families(tables: (EntryPages | undefined)[]) {
  const links = new Map<string, Set<string>>();
  const pair = (a: string, b: string) => {
    let group = links.get(a);
    if (!group) {
      group = new Set();
      links.set(a, group);
    }
    group.add(b);
  };
  for (const table of new Set(tables)) {
    if (!table) continue;
    for await (const page of table.pages()) {
      for (const [, row] of page) {
        const edit = entryEditMarker(row);
        if (edit)
          for (const id of edit.members) {
            pair(row.id, id);
            pair(id, row.id);
          }
      }
    }
  }
  return links;
}
export async function mergeInitial(
  session: BulkSession,
  source: BulkSource,
  remote: Workspace,
  received: EntryPages,
  head: string,
): Promise<BulkWorkspace> {
  const { state, entries: current, base } = source;
  const local = state.workspace;
  const joining = local.manifest.workspaceId !== remote.manifest.workspaceId;
  if ((joining && (state.linkedWorkspaceId || state.baseline)) || state.flight)
    throw new SyncError('sync.connectionChanged', 'blocked');
  const catalogs = joining
    ? joinWorkspace(local, remote)
    : mergeWorkspaces(state.baseline, local, remote);
  const next = {
    ...state,
    workspace: catalogs.workspace,
    baseline: remote,
    baselineHead: head,
    linkedWorkspaceId: remote.manifest.workspaceId,
    linkedRemoteKey: remoteKey(state.remote),
    conflicts: combineConflicts(state.conflicts, catalogs.conflicts),
    syncOwner: null,
    revision: state.revision + 1,
    autoFailures: 0,
    autoBlocked: null,
    autoBlockedError: null,
    nextAutoAttemptAt: 0,
    lastSyncedAt: new Date().toISOString(),
    dirty: !sameWorkspaceContent(catalogs.workspace, remote),
  };
  finishHistory(next);
  // A verified recent projection with no edits contributes no new records.
  // Every member of a known common version must still be present.
  if (base)
    for (const id of base.ids.keys()) {
      if (!current.ids.has(id) || !received.ids.has(id))
        throw new SyncError('sync.invalidSnapshot', 'blocked');
    }
  if (!current.count || base === current) {
    return { state: next, entries: received, base: received };
  }
  const output = session.table();
  const links = await families([current, base, received]);
  const used = new Set<string>();
  async function merge(ids: string[]) {
    const group = new Set(ids.filter((id) => !used.has(id)));
    for (const id of group)
      for (const other of links.get(id) ?? []) group.add(other);
    if (!group.size) return;
    for (const id of group) if (links.has(id)) used.add(id);
    const select = async (table?: EntryPages) =>
      table ? [...(await table.select(group)).values()] : [];
    const old = state.baseline
      ? { ...state.baseline, entries: await select(base) }
      : null;
    const a = { ...local, entries: await select(current) };
    const b = { ...remote, entries: await select(received) };
    const result = joining ? joinWorkspace(a, b) : mergeWorkspaces(old, a, b);
    const prior = new Map(b.entries.map((e) => [e.id, e]));
    if (result.conflicts.length)
      next.conflicts = combineConflicts(
        next.conflicts,
        result.conflicts.filter((c) => c.collection === 'entries'),
      );
    const merged = result.workspace.entries;
    if (merged.some((e) => !sameContent(e, prior.get(e.id)))) next.dirty = true;
    await output.append(merged.map((e, i) => [output.count + i, e]));
  }
  for await (const page of received.pages()) {
    const ids: string[] = [],
      unmodified: Entry[] = [];
    for (const [, row] of page) {
      if (current.ids.has(row.id) || links.has(row.id)) ids.push(row.id);
      else unmodified.push(row);
    }
    await output.append(unmodified.map((e, i) => [output.count + i, e]));
    await merge(ids);
  }
  for await (const page of current.pages())
    await merge(
      page.map(([, e]) => e.id).filter((id) => !received.ids.has(id)),
    );
  return {
    state: next,
    entries: next.dirty || next.conflicts.length ? output : received,
    base: received,
  };
}
