import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createHarmonyNetwork } from '../../lib/platform/harmony-network.ts';
import { AutoSyncQueue } from '../../lib/auto-sync.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const signal = (target, value) =>
  target.dispatchEvent(new CustomEvent('timeflow-network', { detail: value }));

void test('Harmony native connectivity wakes queued work despite stale ArkWeb offline and pauses real offline work', async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false },
  });
  const target = new EventTarget();
  const network = createHarmonyNetwork(async () => true);
  let timer,
    calls = 0;
  const queue = new AutoSyncQueue(
    async () => {
      calls++;
      return false;
    },
    network.online,
    () => {},
    {
      now: () => 1000,
      set: (fn) => {
        timer = fn;
        return fn;
      },
      clear: () => {
        timer = undefined;
      },
    },
  );
  const stop = network.subscribe(() =>
    network.online() ? queue.request() : queue.pause(),
  );
  try {
    network.prepare(target);
    await tick();
    assert.equal(network.online(), true);
    assert.ok(timer, 'native online must schedule synchronization');
    const first = timer;
    timer = undefined;
    first();
    await tick();
    assert.equal(calls, 1);
    signal(target, false);
    queue.request();
    assert.equal(timer, undefined, 'offline changes stay queued locally');
    signal(target, true);
    assert.ok(timer, 'network restoration wakes pending work without reload');
    const resumed = timer;
    timer = undefined;
    resumed();
    await tick();
    assert.equal(calls, 2);
  } finally {
    stop();
    queue.dispose();
    if (old) Object.defineProperty(globalThis, 'navigator', old);
    else delete globalThis.navigator;
  }
});

void test('Harmony newer network events beat stale queries; foreground refresh recovers missed events', async () => {
  const reads = [];
  const network = createHarmonyNetwork(
    () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
  );
  const target = new EventTarget();
  let wakes = 0;
  const stop = network.subscribe(() => wakes++);
  network.prepare(target);
  signal(target, true);
  reads[0].resolve(false);
  await tick();
  assert.equal(network.online(), true);
  signal(target, false);
  target.dispatchEvent(new Event('pageshow'));
  reads[1].resolve(true);
  await tick();
  assert.equal(network.online(), true);
  signal(target, false);
  target.dispatchEvent(new Event('focus'));
  reads[2].reject(new Error('detector unavailable'));
  await tick();
  assert.equal(network.online(), true, 'unknown must allow the actual request');
  stop();
  const before = wakes;
  const replacement = new EventTarget();
  network.prepare(replacement);
  signal(target, false);
  reads[3].resolve(true);
  await tick();
  assert.equal(network.online(), true, 'old document listeners were removed');
  assert.equal(wakes, before, 'unsubscribe prevents late notifications');
});

// Run the actual ArkTS observer against a mocked NetworkKit. This checks event
// handling and teardown, not the OS's network detection or permissions.
const source = fs.readFileSync(
  new URL(
    '../../harmonyos/entry/src/main/ets/host/NetworkState.ets',
    import.meta.url,
  ),
  'utf8',
);
const transpiled = ts.transpileModule(
  source.replace(/^import .*;\n/gm, '').replaceAll('export ', ''),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  },
).outputText;
function host() {
  let available = true,
    failure = false;
  const events = new Map(),
    callbacks = [],
    values = [];
  let released = 0;
  const connection = {
    hasDefaultNetSync() {
      if (failure) throw Error('permission/service');
      return available;
    },
    createNetConnection() {
      return {
        on: (event, fn) => events.set(event, fn),
        register: (fn) => callbacks.push(fn),
        unregister: () => released++,
      };
    },
  };
  const NativeNetwork = vm.runInNewContext(transpiled + '\nNetworkState;', {
    connection,
  });
  return {
    observer: new NativeNetwork((online) => values.push(online)),
    events,
    callbacks,
    values,
    available: (value) => {
      available = value;
    },
    fail: () => {
      failure = true;
    },
    released: () => released,
  };
}
void test('Harmony host rechecks the default network on loss/switch and releases late registrations', () => {
  const f = host();
  f.observer.start();
  f.callbacks[0]();
  assert.equal(f.values.at(-1), true);
  f.available(false);
  f.events.get('netLost')();
  assert.equal(f.values.at(-1), false);
  f.available(true);
  f.events.get('netLost')();
  assert.equal(
    f.values.at(-1),
    true,
    'Wi-Fi loss with cellular replacement remains online',
  );
  f.fail();
  assert.equal(f.observer.refresh(), null);
  f.observer.stop();
  const count = f.values.length;
  f.events.get('netAvailable')();
  assert.equal(f.values.length, count);
  f.observer.start();
  f.observer.stop();
  f.callbacks[1]();
  assert.equal(
    f.released(),
    3,
    'late successful registration is also released',
  );
});
void test('Harmony host can retry a failed network subscription on foreground', () => {
  const f = host();
  f.observer.start();
  f.callbacks[0](new Error('service unavailable'));
  f.observer.start();
  assert.equal(f.callbacks.length, 2);
  f.callbacks[1]();
  f.available(false);
  f.events.get('netUnavailable')();
  assert.equal(f.values.at(-1), false);
  f.observer.stop();
});
