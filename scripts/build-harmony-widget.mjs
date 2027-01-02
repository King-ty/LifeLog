import { build } from 'esbuild';
import { widgetBoundary } from './runtime-boundary.mjs';
import { fileURLToPath } from 'node:url';
await build({
  entryPoints: [
    fileURLToPath(new URL('../lib/harmony-widget-runtime.ts', import.meta.url)),
  ],
  outfile: fileURLToPath(
    new URL(
      '../harmonyos/entry/src/main/ets/generated/widget-runtime.js',
      import.meta.url,
    ),
  ),
  bundle: true,
  plugins: [widgetBoundary],
  format: 'esm',
  platform: 'neutral',
  target: 'es2021',
  inject: [
    fileURLToPath(new URL('../lib/harmony-widget-shims.ts', import.meta.url)),
  ],
  legalComments: 'none',
});
