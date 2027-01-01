import { setCalendarEngine } from '../calendar-engine';
import { wasmCalendar } from '../calendar-wasm';
import initialize from '../../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm?init';
import { setCoverageEngine } from '../coverage-engine';
import { wasmCoverage } from '../coverage-wasm';

// This module is never in the critical path for opening a workspace.
export async function loadCore() {
  const instance = await initialize();
  const coverage = wasmCoverage(instance);
  setCalendarEngine(wasmCalendar(instance));
  setCoverageEngine(coverage);
}
