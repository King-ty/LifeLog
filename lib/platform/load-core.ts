import initialize from '../../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm?init';
import { installCore } from '../core-wasm';

export async function loadCore() {
  return installCore(await initialize());
}
