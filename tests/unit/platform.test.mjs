import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createLifecycle } from '../../lib/platform/lifecycle.ts';
import { webNotifications } from '../../lib/platform/notifications.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import { createI18n, provideEnglishCatalog } from '../../lib/i18n/index.ts';
import { en as englishCatalog } from '../../locales/en.ts';
import { AppError, errorDescriptor, storedError } from '../../lib/errors.ts';

provideEnglishCatalog(englishCatalog);
import { SyncError } from '../../lib/sync-error.ts';
import {
  readLanguage,
  saveLanguage,
  DEVICE_KEYS,
} from '../../lib/device-settings.ts';
import { backup, initialState } from '../../lib/browser-store.ts';
import { toFiles } from '../../lib/core.ts';

void test('platform import is safe in Workers global scope without DOM or random access', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      `
    for (const key of ['window', 'document', 'localStorage', 'indexedDB']) delete globalThis[key];
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {
      randomUUID() { throw Error('Random generation forbidden in Workers global scope'); }
    }});
    const {getPlatform} = await import('./lib/platform/index.ts');
    if (getPlatform().kind !== 'web') throw Error('unexpected host');
  `,
    ],
    { cwd: new URL('../..', import.meta.url), encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stderr);
});
void test('lifecycle handles visibility, offline and late native subscriptions without leaks', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
  });
  try {
    let calls = 0,
      released = 0,
      complete;
    const lifecycle = createLifecycle(
      false,
      () => new Promise((r) => (complete = r)),
    );
    const dispose = lifecycle.subscribe(() => calls++);
    window.dispatchEvent(new Event('offline'));
    assert.equal(calls, 1);
    document.visibilityState = 'hidden';
    assert.equal(lifecycle.active(), false);
    assert.equal(createLifecycle(true).active(), true);
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(calls, 2);
    dispose();
    complete(() => released++);
    await Promise.resolve();
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(calls, 2);
    assert.equal(released, 1);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else delete globalThis.window;
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
    else delete globalThis.document;
  }
});
void test('stable error descriptors round-trip and translate independently of retry policy', () => {
  const failure = new SyncError('sync.http', 'retry', 9000, {
    status: 503,
    token: 'must-not-persist',
  });
  const saved = JSON.parse(JSON.stringify(errorDescriptor(failure)));
  assert.deepEqual(saved, { code: 'sync.http', params: { status: 503 } });
  assert.equal(
    createI18n('en').message(saved),
    'Repository request failed (503)',
  );
  assert.equal(createI18n('zh-CN').message(saved), '仓库请求失败 (503)');
  assert.equal(failure.kind, 'retry');
  assert.equal(failure.retryAfterMs, 9000);
  assert.equal(
    errorDescriptor({ code: 'sync.http', params: { status: 'secret' } }),
    null,
  );
  assert.equal(errorDescriptor({ code: 'unexpected', params: {} }), null);
  assert.equal(storedError('old-client message', saved), 'old-client message');
  assert.deepEqual(storedError(failure.message, saved), saved);
  assert.equal(
    createI18n('en')
      .message(new AppError('sync.unauthorized'))
      .includes('expired'),
    true,
  );
  assert.equal(
    createI18n('en').message('Unknown native diagnostic'),
    'Unknown native diagnostic',
  );
});
void test('suspending begins saving immediately even when debounce timers cannot run', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
  });
  let stop = () => {};
  try {
    let writes = 0;
    const errors = [];
    let rejectSave;
    stop = createLifecycle(false).onSuspend(
      () => {
        writes++;
        return new Promise((_, reject) => {
          rejectSave = reject;
        });
      },
      (error) => errors.push(error),
    );
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(writes, 0, 'returning to foreground must not save a draft');
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(
      writes,
      1,
      'save starts within the event, before another timer',
    );
    const conflict = new Error('record changed elsewhere');
    rejectSave(conflict);
    await Promise.resolve();
    assert.deepEqual(errors, [conflict], 'failure is not reported as saved');
    window.dispatchEvent(new Event('pagehide'));
    assert.equal(
      writes,
      2,
      'pagehide also flushes, including bfcache navigation',
    );
    stop();
    rejectSave(new Error('disposed'));
    await Promise.resolve();
    window.dispatchEvent(new Event('pagehide'));
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(writes, 2);
    assert.equal(
      errors.length,
      1,
      'late completion does not update an unmounted view',
    );
  } finally {
    stop();
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else delete globalThis.window;
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
    else delete globalThis.document;
  }
});
void test('language storage keeps existing key, fails explicitly and never enters exports', () => {
  const data = new Map();
  const storage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
  };
  const state = initialState(),
    before = toFiles(state.workspace),
    exported = backup(state);
  assert.equal(readLanguage(storage), 'auto');
  saveLanguage('en', storage);
  assert.equal(data.get(DEVICE_KEYS.language), 'en');
  assert.equal(readLanguage(storage), 'en');
  saveLanguage('auto', storage);
  assert.equal(readLanguage(storage), 'auto');
  const denied = {
    getItem() {
      throw Error('denied');
    },
    setItem() {
      throw Error('denied');
    },
  };
  assert.equal(readLanguage(denied), 'auto');
  assert.throws(
    () => saveLanguage('en', denied),
    (e) => e.code === 'settings.write',
  );
  assert.deepEqual(toFiles(state.workspace), before);
  assert.deepEqual(backup(state).workspace, exported.workspace);
  assert.ok(!JSON.stringify(exported).includes(DEVICE_KEYS.language));
});
void test('unsupported browser notifications fail explicitly without requesting permissions on send', async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'window');
  globalThis.window = {};
  try {
    assert.equal(getPlatform().notifications.scheduling, false);
    await assert.rejects(
      webNotifications.send('synthetic', 'body'),
      (e) => e.code === 'notification.unavailable',
    );
    assert.deepEqual(await webNotifications.reconcile([], []), {
      supported: false,
    });
  } finally {
    if (old) Object.defineProperty(globalThis, 'window', old);
    else delete globalThis.window;
  }
});
