import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { assertRuntimeModule } from './runtime-boundary.mjs';
import { ERROR_MESSAGES } from '../lib/errors.ts';
import { zhCN } from '../locales/zh-CN.ts';
import { en } from '../locales/en.ts';
for (const [code, key] of Object.entries(ERROR_MESSAGES)) {
  assert.ok(
    Object.hasOwn(zhCN, key) && Object.hasOwn(en, key),
    `Missing error translation: ${code}`,
  );
}
// Check source edges too, including erased types and the CLI's build-time
// metadata. Bundlers separately inspect resolved runtime modules.
const sources = ['scripts/build-cli-contract.mjs', 'scripts/build-dev-cli.mjs'];
for (const dir of [
  'cli',
  'components',
  'hooks',
  'lib',
  'locales',
  'desktop',
  'mobile',
  'web',
  'native/android-worker',
]) {
  for (const file of await readdir(dir, { recursive: true })) {
    if (/\.[cm]?[jt]sx?$/.test(file)) sources.push(resolve(dir, file));
  }
}
for (const file of sources) {
  const source = await readFile(file, 'utf8');
  const imports = ts.preProcessFile(source, true, true);
  for (const { fileName } of imports.importedFiles) {
    if (fileName.startsWith('@/') || fileName.startsWith('.'))
      assertRuntimeModule(
        fileName.startsWith('.') ? resolve(dirname(file), fileName) : fileName,
      );
  }
}
// Public compatibility shims are allowed for existing CLI/tests. Business UI
// must not grow new raw host calls or permission/storage implementations.
const files = [
  'desktop/main.tsx',
  'mobile/main.tsx',
  'lib/github.ts',
  'lib/browser-store.ts',
];
for (const dir of ['components', 'hooks'])
  for (const name of await readdir(
    new URL('../' + dir + '/', import.meta.url),
  )) {
    if (/\.tsx?$/.test(name)) files.push(dir + '/' + name);
  }
for (const file of files) {
  const source = await readFile(new URL('../' + file, import.meta.url), 'utf8');
  assert.ok(
    !/\b(?:invokeDesktop|onDesktopEvent|isDesktop|saveDesktopFile)\b|@tauri-apps\/|__TAURI_INTERNALS__|TimeFlowNative|\bNotification\.(?:permission|requestPermission)|new Notification\(/.test(
      source,
    ),
    `Platform boundary violation: ${file}`,
  );
  assert.ok(
    !/localStorage\.(?:setItem|getItem|removeItem)/.test(source),
    `Preference boundary violation: ${file}`,
  );
}
console.log(
  `Platform boundaries checked: ${files.length} consumers, ${Object.keys(ERROR_MESSAGES).length} structured errors`,
);
