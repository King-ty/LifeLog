import './runtime.mjs';
import './calendar.mjs';
import { main } from '../main.mjs';

void main().then(() => {
  globalThis.__exitCode = process.exitCode;
});
