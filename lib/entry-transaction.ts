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
// A projection edit may return a value (ignored) or finish through the local
// Rust transport. Always await it before validating or committing. No network,
// timers or other side effects are allowed inside a retriable edit.
export type StateEdit = (state: LocalState) => unknown;
export type WorkspaceEdit = (
  workspace: Workspace,
  state: LocalState,
) => unknown;
export type WorkspaceChange = (
  apply: WorkspaceEdit,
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
