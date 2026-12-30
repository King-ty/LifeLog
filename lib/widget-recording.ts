import { clone } from './core.ts';
import { decodeDesktopState, type DesktopSnapshot } from './desktop-state.ts';
import { initialState } from './local-state.ts';
import { AppError } from './errors.ts';
import { applyWidgetRequest, type WidgetRequest } from './widget-actions.ts';
import {
  buildFileCatalog,
  parseFileCatalog,
  selectedWorkspace,
  entryPatch,
  selectionAgrees,
  selectFiles,
  stageEntryChanges,
} from './file-entries.ts';
import { widgetSnapshot } from './widget-snapshot.ts';
import { createI18n } from './i18n/index.ts';
import type { Locale } from './i18n/locale.ts';

// The offline hosts (JavaScriptCore, ArkJS and an Android worker) expose the
// same four synchronous file operations. They use the ordinary workspace
// lock, catalog, preimage journal and CAS, never a second record database.
type CatalogRead = { stamp: string; body?: string; snapshot?: DesktopSnapshot };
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
  let rebuild = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = invoke<CatalogRead | null>('catalog', { rebuild });
    if (!current) throw new AppError('timer.stale');
    let catalog = current.body ? parseFileCatalog(current.body) : null;
    if (!catalog) {
      if (!current.snapshot) {
        if (rebuild) throw new AppError('storage.journal');
        rebuild = true;
        continue;
      }
      catalog = buildFileCatalog(selectedWorkspace(current.snapshot.files));
      if (
        !invoke<boolean>('index', {
          stamp: current.stamp,
          version: current.snapshot.version,
          body: JSON.stringify(catalog),
        })
      )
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
    const snapshot = invoke<DesktopSnapshot | null>('select', {
      stamp: current.stamp,
      selection,
    });
    if (!snapshot) continue;
    if (!snapshot.meta) throw new AppError('storage.journal');
    const s = decodeDesktopState(snapshot, initialState);
    const before = s.workspace;
    if (!selectionAgrees(catalog, selection, before)) {
      if (rebuild) throw new AppError('storage.journal');
      rebuild = true;
      continue;
    }
    if (request) {
      s.workspace = clone(before);
      if (applyWidgetRequest(s, request)?.changed) {
        const patch = entryPatch(catalog, before, s.workspace);
        stageEntryChanges(s, patch);
        const stamp = invoke<string | null>('record', {
          patch: {
            stamp: current.stamp,
            expected: snapshot.version,
            selection,
            files: patch.files,
            removed: patch.removed,
            catalog: JSON.stringify(patch.catalog),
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
  }
}
