import { setActionEngine } from './action-engine.ts';
import { utcDay } from './entry-path.ts';
import { clone } from './core.ts';
import { decodeDesktopState, type DesktopSnapshot } from './desktop-state.ts';
import { initialState } from './local-state.ts';
import { AppError } from './errors.ts';
import { applyWidgetRequest, type WidgetRequest } from './widget-actions.ts';
import {
  entryPatch,
  mismatchedMonths,
  selectFiles,
  stageEntryChanges,
} from './file-entries.ts';
import { fileIndex, type CatalogRead } from './monthly-index.ts';
import { widgetSnapshot } from './widget-snapshot.ts';
import { createI18n } from './i18n/index.ts';
import type { Locale } from './i18n/locale.ts';

// The offline hosts (JavaScriptCore, ArkJS and an Android worker) expose the
// same synchronous file operations. They use the ordinary workspace
// lock, catalog, preimage journal and CAS, never a second record database.
export type WidgetFileCall = (input: string) => string;

export function recordWidgetTimer(
  call: WidgetFileCall,
  request: WidgetRequest | null,
  locale: Locale,
  systemZone: string,
) {
  if (request && request.kind !== 'start' && request.kind !== 'stop')
    throw new AppError('timer.stale');
  function invoke<T>(operation: string, payload: object) {
    try {
      const reply = JSON.parse(call(JSON.stringify({ operation, ...payload })));
      if (reply && !reply.error && Object.hasOwn(reply, 'value'))
        return reply.value as T;
    } catch {
      // Native errors can contain absolute file paths. Keep the operation
      // available to the foreground and never put the raw error into a card.
    }
    throw new AppError('storage.busy');
  }
  let invalid = new Set<string>();
  let rebuild = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = invoke<CatalogRead | null>('catalog', { rebuild });
    if (!current || current.fresh) throw new AppError('timer.stale');
    const plan = fileIndex(current, invalid);
    let step = plan.next();
    while (!step.done) {
      const { operation, args } = step.value;
      step = plan.next(invoke(operation, args));
    }
    const catalog = step.value;
    if (!catalog) {
      rebuild = true;
      continue;
    }
    const now = Date.now();
    // The widget shows today's distribution and this week's goals. Keep
    // ongoing/overlapping entries however old their on-disk path is.
    const selection = selectFiles(catalog, {
      range: { start: now - 8 * 86400000, end: now + 86400000 },
      running: true,
      probes: request
        ? [request.id, ...(request.entryId ? [request.entryId] : [])]
        : [],
    });
    if (request) {
      selection.write = true;
      if (request.kind === 'start') {
        const day = utcDay(Date.parse(request.at));
        if (!selection.days?.includes(day)) selection.days?.push(day);
      }
    }
    const snapshot = invoke<DesktopSnapshot | null>('select', {
      stamp: current.stamp,
      selection,
    });
    if (!snapshot) continue;
    if (!snapshot.meta) throw new AppError('storage.journal');
    const s = decodeDesktopState(snapshot, initialState);
    const before = s.workspace;
    invalid = mismatchedMonths(catalog, selection, before);
    if (invalid.size) {
      rebuild = true;
      continue;
    }
    if (request) {
      s.workspace = clone(before);
      if (applyWidgetRequest(s, request)?.changed) {
        const patch = entryPatch(
          catalog,
          before,
          s.workspace,
          snapshot.meta.entryMonths,
        );
        stageEntryChanges(s, patch);
        const stamp = invoke<string | null>('record', {
          patch: {
            stamp: current.stamp,
            expected: snapshot.version,
            selection,
            files: patch.files,
            removed: patch.removed,
            catalog: JSON.stringify(patch.catalog),
            monthCatalogs: patch.monthCatalogs,
            meta: {
              revision: s.revision,
              localRevision: s.localRevision,
              dirty: s.dirty,
              entryUndo: s.entryUndo,
              originals: patch.originals,
            },
            forceBackup: false,
          },
        });
        if (stamp === null) continue;
      }
    }
    const zone =
      s.workspace.preferences.timezoneMode === 'fixed'
        ? s.workspace.preferences.fixedTimeZone
        : systemZone;
    return {
      ...widgetSnapshot(s, zone, now, true, createI18n(locale), true),
      locale,
    };
  }
  throw new AppError('storage.busy');
}

// A native host must hand invalid intervals to the app, not choose whether
// to keep/discard a short timer or silently correct a device's clock.
export function timerBridge(
  call: WidgetFileCall,
  input: string,
  locale: string,
  zone: string,
) {
  const language = locale === 'en' ? 'en' : 'zh-CN';
  // This bridge is synchronous. Restore the previous binding even when an
  // expired widget request or a stale transaction aborts the action.
  const previous = setActionEngine((message) => {
    try {
      const reply = JSON.parse(
        call(JSON.stringify({ operation: 'rule', message })),
      );
      if (!reply.error && typeof reply.value === 'string') return reply.value;
    } catch {
      // Never include a native message, path or user content in the card.
    }
    throw new AppError('storage.busy');
  });
  try {
    return JSON.stringify({
      view: recordWidgetTimer(call, JSON.parse(input), language, zone),
    });
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'widget.cache';
    return JSON.stringify({
      code,
      error: createI18n(language).message(new AppError(code)),
      review:
        code === 'timer.short' ||
        code === 'timer.reversed' ||
        code === 'storage.busy' ||
        code === 'storage.journal',
    });
  } finally {
    setActionEngine(previous);
  }
}
