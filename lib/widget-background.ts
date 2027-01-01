import { setActionEngine, type Exchange } from './action-engine.ts';
import { AppError } from './errors.ts';
import { clone, validateWorkspace } from './core.ts';
import { sameContent } from './content-equal.ts';
import {
  decodeDesktopState,
  encodeDesktopState,
  type DesktopSnapshot,
} from './desktop-state.ts';
import { initialState } from './local-state.ts';
import { applyHabitWidgetRequest } from './widget-habits.ts';
import { applyWidgetRequest, type WidgetRequest } from './widget-actions.ts';
import { widgetSnapshot } from './widget-snapshot.ts';
import { createI18n } from './i18n/index.ts';
import type { Locale } from './i18n/locale.ts';

/** Same portable mutations and CAS store as the UI, without mounting React,
 * reading credentials, networking, or starting an Activity. */
export async function runBackgroundWidget(
  request: WidgetRequest,
  port: {
    plan?: Exchange;
    read(): Promise<DesktopSnapshot>;
    commit(
      expected: string,
      next: ReturnType<typeof encodeDesktopState>,
    ): Promise<DesktopSnapshot | null>;
  },
  locale: Locale,
  systemZone: string,
) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const previous = await port.read();
    const next = prepareBackgroundWidget(previous, request, port.plan);
    const saved = await port.commit(previous.version, next);
    if (!saved) continue;
    return backgroundWidgetView(saved, locale, systemZone);
  }
  throw new AppError('storage.busy');
}

/** Pure preparation for native hosts. Commit must still CAS previous.version. */
export function prepareBackgroundWidget(
  previous: DesktopSnapshot,
  request: WidgetRequest,
  plan?: Exchange,
) {
  if (
    ![
      'start',
      'stop',
      'habit-check',
      'habit-increment',
      'habit-start',
      'habit-stop',
      'habit-undo',
    ].includes(request.kind)
  )
    throw new Error('小组件操作无效');
  // Never initialize an empty or missing workspace from a stale card.
  if (!previous.meta || !previous.files['manifest.json'])
    throw new Error('本机工作区清单缺失，未覆盖现有记录');
  const state = decodeDesktopState(previous, initialState);
  const before = clone(state.workspace);
  // Native planning stays synchronous. Never retain a widget binding over a
  // store read, compare-and-swap, retry or redraw.
  const previousEngine = plan
    ? setActionEngine((input) => {
        try {
          const value = plan(input);
          if (typeof value === 'string' && value.length) return value;
        } catch {
          // Drop host diagnostics and preserve the queued action.
        }
        throw new AppError('storage.busy');
      })
    : undefined;
  try {
    if (request.kind.startsWith('habit-'))
      applyHabitWidgetRequest(state, request);
    else applyWidgetRequest(state, request);
  } catch (error) {
    if (plan && error instanceof AppError && error.code === 'storage.journal')
      throw new AppError('storage.busy');
    throw error;
  } finally {
    if (plan) setActionEngine(previousEngine);
  }
  for (const c of state.conflicts) {
    if (c.collection === 'preferences') continue;
    if (
      !sameContent(
        before[c.collection].find((e) => e.id === c.entityId),
        state.workspace[c.collection].find((e) => e.id === c.entityId),
      )
    )
      throw new Error('此记录存在未解决冲突，请先在数据与设置中选择版本');
  }
  validateWorkspace(state.workspace);
  state.revision++;
  if (!sameContent(before, state.workspace))
    state.localRevision = (state.localRevision || 0) + 1;
  return encodeDesktopState(state, previous.meta);
}

export function backgroundWidgetView(
  saved: DesktopSnapshot,
  locale: Locale,
  systemZone: string,
) {
  const committed = decodeDesktopState(saved, initialState);
  const zone =
    committed.workspace.preferences.timezoneMode === 'fixed'
      ? committed.workspace.preferences.fixedTimeZone
      : systemZone;
  return {
    ...widgetSnapshot(
      committed,
      zone,
      Date.now(),
      true,
      createI18n(locale),
      true,
    ),
    locale,
  };
}
