import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import {
  assertRuntimeModule,
  widgetBoundary,
} from '../../scripts/runtime-boundary.mjs';

void test('production rejects resolved legacy modules even if unused or aliased', async () => {
  const old = resolve('legacy/lib/transfer.ts');
  for (const value of [
    old,
    old.replaceAll('/', '\\'),
    old + '?raw',
    '@/legacy/lib/transfer.ts',
    'lib/../legacy/lib/a.ts',
  ]) {
    assert.throws(() => assertRuntimeModule(value), /legacy/);
  }
  for (const value of [
    'lib/transfer.ts',
    'lib/legacy-json.ts',
    'vendor/legacy/inside.js',
  ]) {
    assert.doesNotThrow(() => assertRuntimeModule(value));
  }
  await assert.rejects(
    build({
      stdin: {
        contents: 'import "./legacy/lib/transfer.ts";',
        resolveDir: process.cwd(),
      },
      plugins: [widgetBoundary],
      bundle: true,
      write: false,
      logLevel: 'silent',
    }),
    /legacy/,
  );
});
