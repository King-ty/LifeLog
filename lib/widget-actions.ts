import { AppError } from './errors.ts';
import { localShortcuts } from './display-privacy.ts';
import { startTemplateProgram } from './reusable-activity.ts';
import { applyQuickAction, runQuickAction } from './quick-actions.ts';
import type { LocalState } from './local-state.ts';

export type WidgetRequest = {
  id: string;
  kind:
    | 'start'
    | 'stop'
    | 'quick'
    | 'timers'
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
  expectedIdle?: boolean;
  templateId?: string;
  templateUpdatedAt?: string;
  expectedRevision?: number;
  at: string;
  timeZone: string;
};

/** Run in the same latest-state transaction as ordinary app edits. The widget
 * carries only an operation identity/target, never a workspace to overwrite. */
export function applyWidgetRequest(state: LocalState, request: WidgetRequest) {
  return dispatch(state, request, applyQuickAction);
}

export async function runWidgetRequest(
  state: LocalState,
  request: WidgetRequest,
) {
  return dispatch(state, request, runQuickAction);
}

function dispatch<T>(
  state: LocalState,
  request: WidgetRequest,
  apply: (...args: Parameters<typeof applyQuickAction>) => T,
) {
  const w = state.workspace;
  if (request.kind !== 'start' && request.kind !== 'stop') return;
  if (request.workspaceId !== w.manifest.workspaceId)
    throw new Error('工作区已变化，请重新打开快捷记录');
  if (request.kind === 'start') {
    // A replay is safe even if the template has since been edited or unbound.
    if (w.entries.some((e) => e.id === request.id)) return;
    const active = w.entries.filter((e) => !e.deletedAt && !e.endedAt);
    if (request.expectedIdle && active.length) return;
    if (
      request.expectedIdle === undefined &&
      active.some((e) => e.createdOnDeviceId === state.deviceId)
    )
      return;
    const settings = localShortcuts(state.widgetSettings, request.workspaceId);
    const template = request.templateId
      ? w.templates.find((t) => t.id === request.templateId && !t.deletedAt)
      : undefined;
    if (
      request.templateId &&
      (!template ||
        settings.boundTemplateId !== template.id ||
        template.updatedAt !== request.templateUpdatedAt ||
        state.revision !== request.expectedRevision)
    )
      throw new AppError('template.changed');
    if (
      (request.expectedIdle === false && !template) ||
      (request.expectedIdle === true &&
        !template &&
        settings.boundTemplateId &&
        w.templates.some(
          (t) =>
            t.id === settings.boundTemplateId &&
            !t.deletedAt &&
            !state.conflicts.some(
              (c) => c.collection === 'templates' && c.entityId === t.id,
            ),
        ))
    )
      throw new AppError('timer.stale');
    return apply(
      w,
      state,
      {
        id: request.id,
        workspaceId: request.workspaceId,
        kind: 'start',
        input: {
          startedAt: request.at,
          endedAt: null,
          timeZone: request.timeZone,
          description: '',
        },
      },
      template
        ? (next, at) =>
            startTemplateProgram(
              next,
              template,
              state.deviceId,
              request.timeZone,
              at,
              state.conflicts,
            )
        : undefined,
    );
  }
  const entry = w.entries.find((e) => e.id === request.entryId);
  if (!entry || entry.deletedAt || entry.endedAt) return;
  // Old single-timer shortcuts cannot authorize a cross-device stop.
  if (entry.createdOnDeviceId !== state.deviceId && !request.expectedStart)
    throw new AppError('timer.stale');
  return apply(w, state, {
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
