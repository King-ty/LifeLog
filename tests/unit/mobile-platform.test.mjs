import test from 'node:test';
import assert from 'node:assert/strict';
import { createMobilePlatform, mobileKind } from '../../lib/platform/mobile.ts';
import { getPlatform } from '../../lib/platform/index.ts';

async function isolated(run) {
  const names = ['window', 'document', 'localStorage'];
  const descriptors = names.map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name),
  );
  const target = new EventTarget();
  globalThis.window = target;
  globalThis.document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('No plaintext fallback');
    },
  });
  try {
    await run(target);
  } finally {
    names.forEach((name, i) =>
      descriptors[i]
        ? Object.defineProperty(globalThis, name, descriptors[i])
        : delete globalThis[name],
    );
  }
}

void test('Android and iOS markers select native storage even before the bridge is ready', async () => {
  await isolated(async (target) => {
    target.__TAURI_INTERNALS__ = {};
    for (const kind of ['android', 'ios']) {
      // oxlint-disable-next-line typescript/no-deprecated -- Replace the selector in an isolated DOM stub; no deprecated overload is invoked.
      document.querySelector = () => ({ getAttribute: () => kind });
      assert.equal(mobileKind(), kind);
      assert.equal(getPlatform().kind, kind);
      assert.equal(getPlatform().host, undefined);
      const platform = createMobilePlatform(kind, async () => {
        throw new Error('sensitive native detail');
      });
      await assert.rejects(platform.workspace.read(), {
        code: 'mobile.operation',
      });
    }
  });
});

void test('Mobile suspend and resume respect native events and refresh network', async () => {
  await isolated(async (target) => {
    let online = false;
    const platform = createMobilePlatform('android', async (_, args) => {
      assert.equal(args.operation, 'network');
      return { value: online };
    });
    platform.prepare();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(platform.lifecycle.online(), false);
    assert.equal(platform.lifecycle.active(), true);
    target.dispatchEvent(new Event('pagehide'));
    assert.equal(platform.lifecycle.active(), false);
    online = true;
    target.dispatchEvent(new Event('pageshow'));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(platform.lifecycle.active(), true);
    assert.equal(platform.lifecycle.online(), true);
  });
});

void test('Mobile file cancellation is distinct from a failed save and masks unknown native errors', async () => {
  await isolated(async () => {
    let error = 'file.cancelled';
    const platform = createMobilePlatform('ios', async (command) => {
      if (command === 'import_file') return null;
      throw error;
    });
    assert.equal(await platform.importFile(), null);
    await assert.rejects(platform.exportFile('test.json', '{}'), {
      code: 'file.cancelled',
    });
    error = 'private path or native secret';
    await assert.rejects(
      platform.exportFile('test.json', '{}'),
      (e) => e.code === 'mobile.operation' && !e.message.includes('private'),
    );
  });
});

void test('Mobile credentials persist only through the native vault and clearing errors preserve current credentials', async () => {
  await isolated(async () => {
    let stored = null;
    let fail = false;
    const platform = createMobilePlatform('android', async (command, args) => {
      if (fail) throw 'mobile.credential';
      if (command === 'credential_read') return stored;
      stored = args.value.remembered ? args.value : null;
    });
    const value = {
      key: 'github:qa/repo:qa',
      token: 'synthetic-only',
      remembered: true,
    };
    await platform.credentials.save(value);
    await platform.credentials.bootstrap();
    assert.equal(platform.credentials.read(value.key).token, 'synthetic-only');
    fail = true;
    await assert.rejects(platform.credentials.save({ ...value, token: '' }));
    assert.equal(platform.credentials.read(value.key).token, 'synthetic-only');
    fail = false;
    await platform.credentials.save({ ...value, remembered: false });
    assert.equal(stored, null);
  });
});

void test('Mobile sync releases native lease after failed work and does not enter when busy', async () => {
  await isolated(async () => {
    const calls = [];
    let busy = false;
    const platform = createMobilePlatform('android', async (command, args) => {
      calls.push([command, args]);
      if (command === 'sync_acquire') {
        if (busy) throw 'busy';
        return 'lease';
      }
    });
    await assert.rejects(
      platform.syncLock.run(async () => {
        throw new Error('operation failed');
      }),
      /operation failed/,
    );
    assert.deepEqual(calls[1], ['sync_release', { token: 'lease' }]);
    busy = true;
    await assert.rejects(
      platform.syncLock.run(async () =>
        assert.fail('Must not enter busy lease'),
      ),
      { code: 'sync.nativeBusy' },
    );
    assert.equal(calls.length, 3);
  });
});

void test('Mobile notification authorization explains exact alarm access separately', async () => {
  await isolated(async () => {
    const platform = createMobilePlatform('android', async () => ({
      supported: true,
      authorized: false,
      exactAllowed: false,
    }));
    await assert.rejects(platform.notifications.authorize(), {
      code: 'notification.exactAlarm',
    });
  });
});

void test('Android reminder precision stays device-local and is absent on iOS', async () => {
  const calls = [];
  let mode = 'standard';
  const platform = createMobilePlatform('android', async (command, args) => {
    calls.push([command, args]);
    if (args.operation === 'reminderDiagnostics') return { events: [] };
    if (args.payload.value) mode = args.payload.value;
    return { value: mode };
  });
  assert.equal(await platform.notifications.precision.get(), 'standard');
  await platform.notifications.precision.set('precise');
  assert.equal(await platform.notifications.precision.get(), 'precise');
  assert.deepEqual(
    JSON.parse(await platform.notifications.precision.diagnostics()),
    { events: [] },
  );
  assert.equal(createMobilePlatform('ios').notifications.precision, undefined);
  assert.equal(
    createMobilePlatform('ios').notifications.openSettings,
    undefined,
  );
  await platform.notifications.openSettings();
  assert.equal(calls.at(-1)[1].operation, 'notificationSettings');
  assert.ok(calls.every(([command]) => command === 'mobile_operation'));
  const invalid = createMobilePlatform('android', async () => ({
    value: 'unknown',
  }));
  await assert.rejects(invalid.notifications.precision.get(), {
    code: 'notification.unavailable',
  });
  await assert.rejects(invalid.notifications.precision.set('precise'), {
    code: 'notification.unavailable',
  });
});

void test('Mobile notification open listener ignores a late native callback after disposal', async () => {
  await isolated(async () => {
    let resolve;
    let opened = 0;
    const platform = createMobilePlatform(
      'ios',
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const dispose = platform.notifications.onOpen(
      () => opened++,
      (error) => assert.fail(String(error)),
    );
    dispose();
    resolve({ value: true });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(opened, 0);
  });
});

void test('mobile platform surfaces write-lock contention instead of a generic failure', async () => {
  const lockMessage =
    '工作区正在写入，请稍后重试；若为无 PID 的残留锁，请确认无任务后移除 .timeflow-local/write.lock';
  await isolated(async () => {
    const locked = createMobilePlatform('android', async () => {
      throw lockMessage;
    });
    await assert.rejects(
      () => locked.workspace.read(),
      (error) => error?.code === 'storage.locked',
    );
    const broken = createMobilePlatform('android', async () => {
      throw 'java.lang.IllegalStateException: /data/user/0/secret';
    });
    await assert.rejects(
      () => broken.workspace.read(),
      (error) => error?.code === 'mobile.operation',
    );
  });
});
