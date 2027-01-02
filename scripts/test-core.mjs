import { readFile } from 'node:fs/promises';
import { webCore } from './web-core.mjs';
import { initializeApplication } from '../lib/application.ts';
import { wasmActions } from '../lib/action-wasm.ts';
import { setActionEngine } from '../lib/action-engine.ts';

// Foreground calls use the Web transport. Only tests and synchronous widget
// hosts bind an inline exchange as well.
const { instance } = await WebAssembly.instantiate(await readFile(webCore));
export const exchange = wasmActions(instance);
await initializeApplication(exchange, 'wasm');
setActionEngine(exchange);
