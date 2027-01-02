import { readFile } from 'node:fs/promises';
import { initializeApplication } from '../lib/application.ts';
import { wasmActions } from '../lib/action-wasm.ts';
import { setActionEngine } from '../lib/action-engine.ts';

// Foreground calls use the Web transport. Only tests and synchronous widget
// hosts bind an inline exchange as well.
const binary = new URL(
  '../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm',
  import.meta.url,
);
const { instance } = await WebAssembly.instantiate(await readFile(binary));
export const exchange = wasmActions(instance);
await initializeApplication(exchange, 'wasm');
setActionEngine(exchange);
