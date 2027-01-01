import initialize from '../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm?init';
import { setCoverageEngine } from '../lib/coverage-engine';
import { wasmCoverage } from '../lib/coverage-wasm';

// This module is never in the critical path for opening a workspace.
export async function loadCore() {
  const instance = await initialize();
  setCoverageEngine(wasmCoverage(instance));
}
