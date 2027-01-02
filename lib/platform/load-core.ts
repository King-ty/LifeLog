import initialize from '../../native/core/target/web/lifelog_core.wasm?init';
import { wasmActions } from '../action-wasm.ts';

export async function loadCore() {
  return wasmActions(await initialize());
}
