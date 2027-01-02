import initialize from '../../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm?init';
import { wasmActions } from '../action-wasm.ts';

export async function loadCore() {
  return wasmActions(await initialize());
}
