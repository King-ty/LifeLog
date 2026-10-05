import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const directory = 'native/android/build/generated/widget-assets';
await mkdir(directory, { recursive: true });
const result = await build({
  entryPoints: ['native/android-worker/entry.ts'],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  minify: true,
  legalComments: 'none',
});
const source = result.outputFiles[0].text;
await writeFile(`${directory}/lifelog-widget-worker.js`, source);
await writeFile(
  `${directory}/lifelog-widget-worker.sha256`,
  createHash('sha256').update(source).digest('hex'),
);
console.log(
  `Built offline Android widget worker (${Buffer.byteLength(source)} bytes).`,
);
