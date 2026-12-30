import type { Entry, Workspace } from './core.ts';
import type { LocalState } from './local-state.ts';

export type IndexProgress = { done: number; total: number };
/** The platform fetches these authoritative rows under its write lock.
 * Running timers are implicit for an unqualified timer operation. */
export type EntryScope = {
  ids?: string[];
  /** Replay identifiers may already have been committed, moved or deleted. */
  probes?: string[];
  range?: { start: number; end: number };
  running?: boolean;
  protect?: boolean;
};
export type EntryWrite = boolean | EntryScope;
export type WorkspaceChange = (
  apply: (workspace: Workspace, state: LocalState) => void,
  message?: string,
  forceBackup?: boolean,
  deferSync?: boolean,
  recording?: EntryWrite,
) => Promise<LocalState>;

export const byEntryId = (entry: Pick<Entry, 'id'>): EntryScope => ({
  ids: [entry.id],
});
export function undoScope(undo: LocalState['entryUndo']): EntryScope {
  return { ids: (undo?.after || []).map((e) => e.id) };
}
