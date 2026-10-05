import { clone, mergeWorkspaces } from '../../lib/core.ts';
import { initialState } from '../../lib/local-state.ts';
import { addNote } from '../../lib/notes.ts';

// Synthetic notes only. No repository, credentials or user records.
export function conflictListFixture() {
  const state = initialState();
  for (const title of ['周末安排', '阅读计划']) {
    addNote(
      state.workspace,
      '2026-09-21',
      title + '\n原始内容',
      state.deviceId,
    );
  }
  const base = clone(state.workspace);
  const remote = clone(base);
  for (const note of state.workspace.notes) note.text += '\n手机上的修改';
  for (const note of remote.notes) note.text += '\n电脑上的修改';
  const merged = mergeWorkspaces(base, state.workspace, remote);
  state.workspace = merged.workspace;
  state.conflicts = merged.conflicts;
  state.baseline = remote;
  return state;
}
