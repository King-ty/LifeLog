import { applyQuickAction } from './quick-actions.ts';
import type { LocalState } from './local-state.ts';

export type WidgetRequest = {
  id: string;
  kind:
    | 'start'
    | 'stop'
    | 'quick'
    | 'note'
    | 'statistics'
    | 'manual'
    | 'calendar'
    | 'new-plan'
    | 'new-task'
    | 'notes'
    | 'habits'
    | 'habit-check'
    | 'habit-increment'
    | 'habit-start'
    | 'habit-stop'
    | 'habit-undo';
  habitId?: string;
  habitUpdatedAt?: string;
  undoId?: string;
  workspaceId?: string;
  entryId?: string;
  shortChoice?: import('./entry-time.ts').ShortChoice;
  expectedStart?: string;
  at: string;
  timeZone: string;
};

/** Run in the same latest-state transaction as ordinary app edits. The widget
 * carries only an operation identity/target, never a workspace to overwrite. */
export function applyWidgetRequest(state: LocalState, request: WidgetRequest) {
  const w = state.workspace;
  if (request.kind !== 'start' && request.kind !== 'stop') return;
  if (request.workspaceId !== w.manifest.workspaceId)
    throw new Error('工作区已变化，请重新打开快捷记录');
  if (request.kind === 'start') {
    // An old idle card must not start a second timer after an in-app start.
    if (
      w.entries.some(
        (e) =>
          !e.deletedAt && !e.endedAt && e.createdOnDeviceId === state.deviceId,
      )
    )
      return;
    return applyQuickAction(w, state, {
      id: request.id,
      workspaceId: request.workspaceId,
      kind: 'start',
      input: {
        startedAt: request.at,
        endedAt: null,
        timeZone: request.timeZone,
        description: '',
      },
    });
  }
  const entry = w.entries.find((e) => e.id === request.entryId);
  if (!entry || entry.deletedAt || entry.endedAt) return;
  if (entry.createdOnDeviceId !== state.deviceId)
    throw new Error('当前计时已变化，请重新选择');
  return applyQuickAction(w, state, {
    id: request.id,
    workspaceId: request.workspaceId,
    kind: 'stop',
    entryId: entry.id,
    expectedStart: request.expectedStart,
    shortChoice: request.shortChoice,
    at: request.at,
    timeZone: request.timeZone,
  });
}
