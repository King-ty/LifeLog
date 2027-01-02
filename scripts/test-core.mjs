import { readFile } from 'node:fs/promises';
import { initializeApplication } from '../lib/application.ts';
import { installCore } from '../lib/core-wasm.ts';

// Use the same adapters as a WebView. A missing or incompatible module
// should fail the test process instead of silently exercising the fallback.
const binary = new URL(
  '../native/core/target/wasm32-unknown-unknown/release/lifelog_core.wasm',
  import.meta.url,
);
const { instance } = await WebAssembly.instantiate(await readFile(binary));
export const exchange = installCore(instance);
await initializeApplication(exchange, 'wasm');
