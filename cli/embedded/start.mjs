import './runtime.mjs';
import { main } from '../main.mjs';

void main().then(() => {
  globalThis.__exitCode = process.exitCode;
});
