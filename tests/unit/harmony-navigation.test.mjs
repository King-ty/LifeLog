// Actual host + JS bridge under SDK mocks. Physical gestures require device QA.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createNativeNavigation } from '../../lib/platform/navigation.ts';
import { invokeHarmony } from '../../lib/platform/harmony-bridge.ts';
import { createQuickEntry } from '../../lib/platform/quick-entry.ts';
import { harmonyNotifications } from '../../lib/platform/harmony-notifications.ts';

const source = fs.readFileSync(
  new URL(
    '../../harmonyos/entry/src/main/ets/host/MobileHost.ets',
    import.meta.url,
  ),
  'utf8',
);
const compiled = ts.transpileModule(
  source.replace(/^import .*;\n/gm, '').replaceAll('export ', ''),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  },
).outputText;
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function fixture(run) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const target = new EventTarget();
  let receive;
  const add = target.addEventListener.bind(target);
  target.addEventListener = (name, listener, options) => {
    if (name === 'message') receive = listener;
    else add(name, listener, options);
  };
  globalThis.window = target;
  const calls = {
    background: 0,
    url: 'https://timeflow.local/index.html',
    scripts: [],
    channels: [],
  };
  const Host = vm.runInNewContext(compiled + '\nMobileHost;', {
    deviceInfo: { sdkApiVersion: 18 },
    certificateManager: {
      CertType: { CA_CERT_SYSTEM: 0 },
      getCertificateStorePath({ certType }) {
        assert.equal(certType, 0);
        return '/synthetic/system';
      },
    },
    require(name) {
      assert.equal(name, 'liblifelog_git.so');
      return {
        // ArkTS dynamic imports expose the Node-API object as the default export.
        default: {
          async execute(root, roots, request) {
            calls.git = { root, roots, operation: JSON.parse(request) };
            if (calls.rejectGit) return Promise.reject(null);
            return JSON.stringify(321);
          },
        },
      };
    },
    WorkspaceFiles: class {
      discardDocumentTransfers() {
        calls.discarded = (calls.discarded || 0) + 1;
      }
      transfer(step) {
        return step.body;
      }
    },
    picker: {
      DocumentSelectOptions: class {},
      DocumentSaveOptions: class {},
      DocumentViewPicker: class {
        select() {
          return calls.pick.promise;
        }
        save() {
          return calls.pick.promise;
        }
      },
    },
    ArchiveIO: class {
      open() {
        calls.opened = true;
        return null;
      }
      async save() {
        calls.saved = true;
      }
      close() {
        calls.archiveClosed = (calls.archiveClosed || 0) + 1;
      }
    },
    Reminders: class {},
    Credentials: class {},
    QuickCards: class {
      request = null;
      accept(value) {
        this.request = {
          id: 'synthetic',
          kind: value,
          at: '2025-01-01T00:00Z',
          timeZone: 'UTC',
        };
        return true;
      }
      peek() {
        return this.request;
      }
      acknowledge(id) {
        if (this.request?.id === id) this.request = null;
      }
    },
    NetworkState: class {
      start() {}
      stop() {}
    },
    Object,
    JSON,
    Error,
  });
  Host.initialize({
    filesDir: '/synthetic',
    cacheDir: '/synthetic/cache',
    async moveAbilityToBackground() {
      calls.background++;
    },
  });
  const host = Host.current;
  target.TimeFlowNative = host;
  host.attach({
    getUrl: () => calls.url,
    createWebMessagePorts() {
      const port = {
        start() {
          port.started = true;
        },
        close() {
          port.closed = true;
        },
      };
      const native = {
        onMessageEvent() {},
        postMessageEvent(data) {
          assert.ok(port.started && !port.closed && !native.closed);
          if (calls.failSend) throw new Error('closed');
          port.onmessage({ data });
        },
        close() {
          native.closed = true;
        },
      };
      calls.channels.push({ native, port });
      return [native, port];
    },
    postMessage(data, ports, origin) {
      assert.equal(origin, 'https://timeflow.local');
      assert.equal(data, 'lifelog-native-v1');
      receive({ data, ports, origin: '', source: null, isTrusted: true });
    },
    async runJavaScript(script) {
      calls.scripts.push(script);
      return String(
        vm.runInNewContext(script, { window: target, Event, CustomEvent }),
      );
    },
  });
  const navigation = createNativeNavigation(() =>
    invokeHarmony('app_background'),
  );
  try {
    await run({ host, navigation, calls, send: (event) => receive(event) });
  } finally {
    host.detach();
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  }
}

void test('Harmony reuses one reply port per trusted document, including large non-ASCII batches', async () =>
  fixture(async ({ host, calls, send }) => {
    const body = '合成\u2028\u2029"\\'.repeat(20000);
    const request = () =>
      invokeHarmony('workspace_transfer', { transfer: { body } });
    assert.equal(await request(), body);
    const fake = { start: () => assert.fail('untrusted port') };
    const message = {
      data: 'lifelog-native-v1',
      ports: [fake],
      source: null,
      isTrusted: true,
      origin: '',
    };
    for (const change of [
      { source: window },
      { isTrusted: false },
      { origin: 'https://example.invalid' },
      { data: 'other' },
    ]) {
      send({ ...message, ...change });
    }
    await Promise.all(
      [request(), request()].map(async (p) => assert.equal(await p, body)),
    );
    assert.equal(calls.channels.length, 1);
    host.invalidateDocument();
    assert.equal(calls.discarded, 1);
    assert.equal(calls.channels[0].native.closed, true);
    assert.equal(await request(), body);
    assert.equal(calls.channels.length, 2);
    assert.equal(calls.channels[0].port.closed, true);
    assert.deepEqual(calls.scripts, []);
    calls.failSend = true;
    await assert.rejects(request(), { code: 'mobile.bridge' });
    assert.equal(calls.scripts.length, 1);
    assert.doesNotMatch(calls.scripts[0], /合成/);
    calls.failSend = false;
    assert.equal(await request(), body);
    assert.equal(calls.channels.length, 3);
  }));

void test('Git cache root and trust store come from the trusted host', async () =>
  fixture(async ({ calls }) => {
    const operation = { target: null, command: { op: 'size' } };
    assert.equal(
      await invokeHarmony('git_cache', {
        operation,
        root: '/override',
        roots: '/override',
      }),
      321,
    );
    assert.deepEqual(calls.git, {
      root: '/synthetic/cache/lifelog-git',
      roots: '/synthetic/system',
      operation,
    });
  }));

void test('a null Node-API rejection gets a sanitized response and leaves the bridge usable', async () =>
  fixture(async ({ calls }) => {
    const operation = { target: null, command: { op: 'size' } };
    calls.rejectGit = true;
    await assert.rejects(invokeHarmony('git_cache', { operation }), {
      code: 'mobile.operation',
    });
    assert.deepEqual(calls.git.operation, operation);
    calls.rejectGit = false;
    assert.equal(await invokeHarmony('git_cache', { operation }), 321);
  }));

void test('replacing an app document invalidates its archive handles', async () =>
  fixture(async ({ host, calls }) => {
    host.invalidateDocument();
    assert.equal(calls.archiveClosed, 1);
  }));

void test('a reloaded page never receives replies for the previous page', async () =>
  fixture(async ({ host, calls }) => {
    const replies = [];
    window.addEventListener('timeflow-native-result', (event) =>
      replies.push(event.detail),
    );
    const operation = { target: null, command: { op: 'size' } };
    for (const reject of [false, true]) {
      calls.rejectGit = reject;
      host.postMessage(
        JSON.stringify({
          id: crypto.randomUUID(),
          command: 'git_cache',
          args: { operation },
        }),
      );
      host.invalidateDocument();
      await settle();
    }
    assert.equal(replies.length, 0);
    calls.rejectGit = false;
    assert.equal(await invokeHarmony('git_cache', { operation }), 321);
    assert.equal(replies.length, 1);
  }));

void test('a file picker opened before a reload cannot access the selected file afterwards', async () =>
  fixture(async ({ host, calls }) => {
    for (const command of ['archive_choose', 'archive_save']) {
      calls.pick = Promise.withResolvers();
      host.postMessage(
        JSON.stringify({
          id: crypto.randomUUID(),
          command,
          args: { name: 'synthetic.zip', id: 'synthetic' },
        }),
      );
      host.invalidateDocument();
      calls.pick.resolve(['synthetic']);
      await settle();
    }
    assert.equal(calls.opened, undefined);
    assert.equal(calls.saved, undefined);
    calls.pick = Promise.withResolvers();
    calls.pick.resolve(['synthetic']);
    await invokeHarmony('archive_choose', {});
    assert.equal(calls.opened, true);
  }));

void test('a pending back press cannot block or release the next page’s back handler', async () =>
  fixture(async ({ host, calls }) => {
    const pending = [];
    host.attach({
      getUrl: () => calls.url,
      runJavaScript() {
        const request = Promise.withResolvers();
        pending.push(request);
        return request.promise;
      },
    });
    host.back();
    host.invalidateDocument();
    host.back();
    assert.equal(pending.length, 2);
    pending[0].resolve('true');
    await settle();
    host.back();
    assert.equal(pending.length, 2);
    assert.equal(calls.background, 0);
    pending[1].resolve('true');
    await settle();
    assert.equal(calls.background, 1);
  }));

void test('native back consumes a handled overlay, then allows background without a page listener', async () =>
  fixture(async ({ host, navigation, calls }) => {
    let handled = 0;
    const stop = navigation.onBack(
      async () => {
        handled++;
      },
      (error) => assert.fail(String(error)),
    );
    assert.equal(host.back(), true);
    await settle();
    assert.equal(handled, 1);
    assert.equal(calls.background, 0);
    stop();
    host.back();
    await settle();
    assert.equal(calls.background, 1);
  }));

void test('root back waits for draft persistence and coalesces repeated presses', async () =>
  fixture(async ({ host, navigation, calls }) => {
    let release,
      saves = 0;
    const saved = new Promise((resolve) => {
      release = resolve;
    });
    const stop = navigation.onBack(
      async () => {
        saves++;
        await saved;
        await navigation.background();
      },
      (error) => assert.fail(String(error)),
    );
    host.back();
    await settle();
    host.back();
    await settle();
    assert.equal(saves, 1);
    assert.equal(calls.background, 0);
    release();
    await settle();
    assert.equal(calls.background, 1);
    stop();
  }));

void test('draft failure keeps the app visible and permits retry', async () =>
  fixture(async ({ host, navigation, calls }) => {
    const errors = [];
    let fail = true;
    const stop = navigation.onBack(
      async () => {
        if (fail) throw new Error('save failed');
        await navigation.background();
      },
      (error) => errors.push(error.message),
    );
    host.back();
    await settle();
    assert.deepEqual(errors, ['save failed']);
    assert.equal(calls.background, 0);
    fail = false;
    host.back();
    await settle();
    assert.equal(calls.background, 1);
    stop();
  }));

void test('untrusted or replaced documents cannot complete a stale back fallback', async () =>
  fixture(async ({ host, calls }) => {
    calls.url = 'https://other.invalid/';
    assert.equal(host.back(), false);
    calls.url = 'https://timeflow.local/index.html';
    host.back();
    host.invalidateDocument();
    await settle();
    assert.equal(calls.background, 0);
  }));

void test('notification clicks survive cold launch and listener remount, then open on warm launch', async () =>
  fixture(async ({ host }) => {
    host.notificationOpened();
    let opened = 0;
    const first = harmonyNotifications.onOpen(
      () => opened++,
      (error) => assert.fail(String(error)),
    );
    first();
    await settle();
    assert.equal(opened, 0);
    const stop = harmonyNotifications.onOpen(
      () => opened++,
      (error) => assert.fail(String(error)),
    );
    await settle();
    assert.equal(opened, 1);
    assert.equal(await invokeHarmony('reminder_open_request'), false);
    host.notificationOpened();
    await settle();
    assert.equal(opened, 2);
    stop();
  }));

void test('Harmony service-card event and bridge deliver then acknowledge an operation', async () =>
  fixture(async ({ host }) => {
    const port = createQuickEntry((name, args) => invokeHarmony(name, args));
    let wakes = 0;
    const stop = port.onOpen(() => wakes++);
    host.quickOpened('note');
    await settle();
    assert.equal(wakes, 2);
    assert.equal((await port.peek()).kind, 'note');
    await port.acknowledge('synthetic');
    assert.equal(await port.peek(), null);
    stop();
  }));
