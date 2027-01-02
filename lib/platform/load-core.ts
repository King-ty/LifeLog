import initialize from '../../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm?init';
import { installCore } from '../core-wasm';

// This module is never in the critical path for opening a workspace.
export async function loadCore() {
  installCore(await initialize());
}
