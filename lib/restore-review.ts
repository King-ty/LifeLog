import { replicaEngine } from './replica-engine.ts';
import { presence } from './replica-merge.ts';
import { requireComplete, type Conflict, type Workspace } from './core.ts';
import { sameContent, sameWorkspaceContent } from './content-equal.ts';
import { collections } from './merge-base.ts';
import type { LocalState } from './local-state.ts';
import { AppError } from './errors.ts';

export type RestoreKind = 'added' | 'changed' | 'removed';
export function restoreKind(c: Conflict): RestoreKind {
  const current = c.local as { deletedAt?: string } | null;
  const incoming = c.remote as { deletedAt?: string } | null;
  const kind = replicaEngine()?.restoreKind(
    presence(current),
    presence(incoming),
  );
  if (kind !== undefined)
    return kind < 0 ? 'removed' : kind > 0 ? 'added' : 'changed';
  if (!current) return 'added';
  if (!incoming) return 'removed';
  if (current.deletedAt && !incoming.deletedAt) return 'added';
  if (!current.deletedAt && incoming.deletedAt) return 'removed';
  return 'changed';
}

// Compare by stable identity in a single pass. The conflict UI is read-only
// here. No synthetic conflict is ever persisted in either workspace.
export function restoreDifferences(current: Workspace, incoming: Workspace) {
  requireComplete(current);
  requireComplete(incoming);
  const changes: Conflict[] = [];
  const counts = { added: 0, changed: 0, removed: 0 };
  function compare(
    collection: Conflict['collection'],
    entityId: string,
    local: unknown,
    remote: unknown,
  ) {
    if (sameContent(local, remote)) return;
    const item = {
      id: collection + '/' + entityId,
      collection,
      entityId,
      local,
      remote,
      base: null,
    };
    changes.push(item);
    counts[restoreKind(item)]++;
  }
  for (const collection of collections) {
    const next = new Map<string, Workspace[typeof collection][number]>();
    for (const item of incoming[collection]) next.set(item.id, item);
    for (const item of current[collection]) {
      compare(collection, item.id, item, next.get(item.id) ?? null);
      next.delete(item.id);
    }
    for (const item of next.values()) compare(collection, item.id, null, item);
  }
  compare(
    'preferences',
    'preferences',
    current.preferences,
    incoming.preferences,
  );
  return {
    changes,
    counts,
    otherWorkspace:
      current.manifest.workspaceId !== incoming.manifest.workspaceId,
  };
}

export function guardRestore(original: LocalState, current: LocalState) {
  const incomplete = !!current.historyRemaining;
  const busy = !!(current.syncOwner || current.initialUpload?.publishing);
  const stale =
    !incomplete &&
    !busy &&
    (original.revision !== current.revision ||
      (original.connectionRevision || 0) !==
        (current.connectionRevision || 0) ||
      (original.localRevision || 0) !== (current.localRevision || 0) ||
      original.workspace.manifest.workspaceId !==
        current.workspace.manifest.workspaceId ||
      !sameWorkspaceContent(original.workspace, current.workspace) ||
      !sameContent(original.conflicts, current.conflicts));
  const blocked =
    replicaEngine()?.review(incomplete, busy, stale) ??
    (incomplete ? 1 : busy ? 2 : stale ? 3 : 0);
  if (blocked === 1) throw new AppError('storage.incomplete');
  if (blocked === 2) throw new AppError('sync.busy');
  if (blocked) throw new AppError('backup.staleReview');
}
