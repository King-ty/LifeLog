import { setActionEngine } from '../../lib/action-engine.ts';
import { wasmActions } from '../../lib/action-wasm.ts';
import { setCalendarEngine } from './calendar-engine.ts';
import { wasmCalendar } from './calendar-wasm.ts';

// Build and probe every adapter before replacing any of the current rules.
// If a cached module fails a probe, leave the previous set untouched.
export function installCore(instance: WebAssembly.Instance) {
  const actions = wasmActions(instance);
  const calendar = wasmCalendar(instance);
  setCalendarEngine(calendar);
  setActionEngine(actions);
  return actions;
}
