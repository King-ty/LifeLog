import { build } from 'esbuild';
import { widgetBoundary } from './runtime-boundary.mjs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkdir, copyFile } from 'node:fs/promises';
const root = fileURLToPath(new URL('../', import.meta.url));
const output = root + 'src-tauri/gen/apple/WidgetSupport';
await mkdir(output, { recursive: true });
await build({
  entryPoints: [root + 'lib/harmony-widget-runtime.ts'],
  outfile: output + '/widget-runtime.js',
  bundle: true,
  plugins: [widgetBoundary],
  format: 'iife',
  globalName: 'LifeLogWidgetRuntime',
  platform: 'neutral',
  target: 'es2021',
  legalComments: 'none',
  inject: [root + 'lib/harmony-widget-shims.ts'],
});
// Called by the extension build phase: compile for the actual Xcode SDK/arch.
if (process.argv.includes('--native')) {
  const simulator = process.env.PLATFORM_NAME === 'iphonesimulator';
  const arch = ['arm64', 'x86_64'].includes(process.env.CURRENT_ARCH || '')
    ? process.env.CURRENT_ARCH
    : process.env.ARCHS?.trim();
  if (!['arm64', 'x86_64'].includes(arch || ''))
    throw new Error('Unsupported iOS widget architecture');
  const target = simulator
    ? arch === 'arm64'
      ? 'aarch64-apple-ios-sim'
      : 'x86_64-apple-ios'
    : 'aarch64-apple-ios';
  const dest = root + 'src-tauri/target/ios-widget-store';
  const result = spawnSync(
    'cargo',
    [
      'build',
      '--manifest-path',
      root + 'native/ios-widget-store/Cargo.toml',
      '--locked',
      '--release',
      '--target',
      target,
      '--target-dir',
      dest,
    ],
    { stdio: 'inherit', env: process.env },
  );
  if (result.error) throw result.error;
  if (result.signal)
    throw new Error('Widget check interrupted by ' + result.signal);
  if (result.status !== 0) process.exit(result.status ?? 1);
  await copyFile(
    `${dest}/${target}/release/liblifelog_ios_widget_store.a`,
    output + '/liblifelog_ios_widget_store.a',
  );
}
