import { setReplicaEngine } from './replica-engine.ts';
import { wasmReplica } from './replica-wasm.ts';
import { setActionEngine } from './action-engine.ts';
import { wasmActions } from './action-wasm.ts';
import { setCalendarEngine } from './calendar-engine.ts';
import { wasmCalendar } from './calendar-wasm.ts';
import { setCoverageEngine } from './coverage-engine.ts';
import { wasmCoverage } from './coverage-wasm.ts';

// Build and probe every adapter before replacing any of the current rules.
// If a cached module fails a probe, leave the previous set untouched.
export function installCore(instance: WebAssembly.Instance) {
  const coverage = wasmCoverage(instance);
  const actions = wasmActions(instance);
  const calendar = wasmCalendar(instance);
  const replica = wasmReplica(instance);
  setReplicaEngine(replica);
  setCalendarEngine(calendar);
  setCoverageEngine(coverage);
  setActionEngine(actions);
  return actions;
}
