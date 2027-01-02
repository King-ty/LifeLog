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

async function start(
  t,
  failure,
  rebuilding = false,
  deferred = false,
  ready = true,
) {
  const platform = getPlatform();
  const steps = [];
  t.mock.method(platform.workspace, 'read', async () => {
    steps.push('full');
    throw new Error('unexpected full read');
  });
  const bar = { hidden: true };
  const status = {};
  const timer = {};
  t.mock.method(
    platform.workspace,
    'readView',
    async (todayFirst, progress) => {
      steps.push(todayFirst ? 'today' : 'recent');
      assert.equal(bar.hidden, true);
      if (rebuilding) {
        progress({ done: 2, total: 12 });
        assert.deepEqual(bar, { hidden: false, value: 2, max: 12 });
        assert.match(status.textContent, /正在检查本机记录/);
        assert.deepEqual(steps, ['core', 'format', 'today', 'temporary']);
        progress({ done: 3, total: 12 });
        assert.deepEqual(steps, ['core', 'format', 'today', 'temporary']);
      }
      if (failure) throw new AppError(failure);
    },
  );
  t.mock.method(platform.credentials, 'bootstrap', async () => {
    steps.push('credentials');
  });
  const nativeCommand = () => {
    throw new Error('unexpected transport call');
  };
  const modules = {
    '../lib/platform/native-application': { nativeCommand },
    '../lib/platform/start-calculations': {
      async requireCore(_tr, transport) {
        assert.equal(transport, nativeCommand);
        steps.push('core');
        return ready;
      },
    },
    '../components/workspace-upgrade': {
      async checkStartupUpgrade() {
        steps.push('format');
        if (deferred) await new Promise(() => {});
      },
    },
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
      createRoot: (root) => ({
        render() {
          steps.push(root === timer ? 'temporary' : 'render');
        },
        unmount() {
          steps.push('unmount');
        },
      }),
    },
  };
  vm.runInNewContext(entry, {
    exports: {},
    require: (name) => modules[name] ?? {},
    document: {
      getElementById: (name) =>
        name === 'index-progress'
          ? bar
          : name === 'startup-timer'
            ? timer
            : status,
      addEventListener() {},
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  if (failure || !rebuilding) assert.equal(bar.hidden, true);
  return { steps, status: status.textContent };
}

void test('mobile startup checks the first recording window before credentials and rendering', async (t) => {
  assert.deepEqual((await start(t)).steps, [
    'core',
    'format',
    'today',
    'credentials',
    'render',
  ]);
});

void test('mobile startup keeps write controls closed on a failed window read without a full retry', async (t) => {
  assert.deepEqual(await start(t, 'mobile.corrupt'), {
    steps: ['core', 'format', 'today'],
    status: 'mobile.corrupt',
  });
});

void test('recovery only mounts the temporary control once before handing off to the main view', async (t) => {
  assert.deepEqual((await start(t, undefined, true)).steps, [
    'core',
    'format',
    'today',
    'temporary',
    'credentials',
    'unmount',
    'render',
  ]);
});

void test('mobile recovery reports progress before credentials and clears it on failure', async (t) => {
  assert.deepEqual(await start(t, 'mobile.corrupt', true), {
    steps: ['core', 'format', 'today', 'temporary'],
    status: 'mobile.corrupt',
  });
});

void test('pending upgrade blocks the mobile recording window, credentials and write controls', async (t) => {
  assert.deepEqual((await start(t, undefined, false, true)).steps, [
    'core',
    'format',
  ]);
});

void test('a rejected core blocks upgrade, recovery, credentials and all timer controls', async (t) => {
  assert.deepEqual((await start(t, undefined, true, false, false)).steps, [
    'core',
  ]);
});
