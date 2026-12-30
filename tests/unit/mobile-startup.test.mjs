import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { getPlatform } from '../../lib/platform/index.ts';
import { readRecordingView } from '../../lib/browser-store.ts';
import { AppError } from '../../lib/errors.ts';

// Exercise the shared mobile entry point up to the first render. Keep the
// real recording reader and replace the host, React and locale resources.
const entry = ts.transpileModule(
  readFileSync(new URL('../../mobile/main.tsx', import.meta.url), 'utf8'),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  },
).outputText;

async function start(t, failure) {
  const platform = getPlatform();
  const steps = [];
  t.mock.method(platform.workspace, 'read', async () => {
    steps.push('full');
    throw new Error('unexpected full read');
  });
  t.mock.method(platform.workspace, 'readView', async (todayFirst) => {
    steps.push(todayFirst ? 'today' : 'recent');
    if (failure) throw new AppError(failure);
  });
  t.mock.method(platform.credentials, 'bootstrap', async () => {
    steps.push('credentials');
  });
  const status = {};
  const modules = {
    '../lib/theme': { initTheme() {} },
    '../lib/i18n/locale': { browserLanguage: () => ({ locale: 'en' }) },
    '../lib/i18n/load-locale': { async loadLocaleCatalog() {} },
    '../lib/i18n': {
      createI18n: () => ({ tr: (key) => key, message: (e) => e.code }),
    },
    '../lib/errors': { AppError },
    '../lib/platform': { getPlatform },
    '../lib/browser-store': { readRecordingView },
    'react/jsx-runtime': { jsx() {} },
    'react-dom/client': {
      createRoot: () => ({
        render() {
          steps.push('render');
        },
      }),
    },
  };
  vm.runInNewContext(entry, {
    exports: {},
    require: (name) => modules[name] ?? {},
    document: { getElementById: () => status, addEventListener() {} },
  });
  await new Promise((resolve) => setImmediate(resolve));
  return { steps, status: status.textContent };
}

void test('mobile startup checks the first recording window before credentials and rendering', async (t) => {
  assert.deepEqual((await start(t)).steps, ['today', 'credentials', 'render']);
});

void test('mobile startup keeps write controls closed on a failed window read without a full retry', async (t) => {
  assert.deepEqual(await start(t, 'mobile.corrupt'), {
    steps: ['today'],
    status: 'mobile.corrupt',
  });
});
