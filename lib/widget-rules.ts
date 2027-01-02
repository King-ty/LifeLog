import { prepareWidgetClock } from './time-policy.ts';
import { prepareWidgetAgenda } from './agenda-policy.ts';
import { AppError } from './errors.ts';
import { setActionEngine, type Exchange } from './action-engine.ts';
export function withWidgetRules<T>(
  plan: Exchange | undefined,
  apply: () => T,
): T {
  if (!plan) return apply();
  // Native planning stays synchronous. Never retain a widget binding over a
  // store read, compare-and-swap, retry or redraw.
  const previousEngine = setActionEngine((input) => {
    try {
      const value = plan(input);
      if (typeof value === 'string' && value.length) return value;
    } catch {
      // Drop host diagnostics and preserve the queued action.
    }
    throw new AppError('storage.busy');
  });
  try {
    prepareWidgetAgenda();
    prepareWidgetClock();
    return apply();
  } catch (error) {
    if (
      error instanceof AppError &&
      (error.code === 'storage.journal' || error.code === 'core.command')
    )
      throw new AppError('storage.busy');
    throw error;
  } finally {
    setActionEngine(previousEngine);
  }
}
