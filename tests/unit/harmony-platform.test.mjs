import test from 'node:test';
import assert from 'node:assert/strict';
import {
  invokeHarmony,
  harmonyFetch,
  isHarmonyOS,
} from '../../lib/platform/harmony-bridge.ts';
import { harmonyPlatform } from '../../lib/platform/harmony.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import { initialState } from '../../lib/local-state.ts';
import { encodeDesktopState } from '../../lib/desktop-state.ts';
import { createNativeCredentials } from '../../lib/platform/credentials.ts';
import { parseBackup } from '../../lib/browser-store.ts';

async function isolated(run) {
  const names = ['window', 'document', 'localStorage', 'fetch'];
  const previous = names.map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name),
  );
  const requests = [];
  const target = new EventTarget();
  globalThis.window = target;
  globalThis.document = {
    // oxlint-disable-next-line typescript/no-deprecated -- DOM test stub, not a deprecated querySelector overload.
    querySelector: () => ({ getAttribute: () => 'harmonyos' }),
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('No plaintext fallback');
    },
  });
  const reply = (request, data, code) =>
    target.dispatchEvent(
      new CustomEvent('timeflow-native-result', {
        detail: { id: request.id, ok: !code, data, code },
      }),
    );
  target.TimeFlowNative = {
    postMessage(raw) {
      requests.push(JSON.parse(raw));
    },
  };
  try {
    await run({ target, requests, reply });
  } finally {
    names.forEach((name, i) => {
      if (previous[i]) Object.defineProperty(globalThis, name, previous[i]);
      else delete globalThis[name];
    });
  }
}

void test('Harmony marker fails closed when its bridge is absent', async () => {
  await isolated(async ({ target }) => {
    delete target.TimeFlowNative;
    assert.equal(isHarmonyOS(), true);
    assert.equal(getPlatform().kind, 'harmonyos');
    await assert.rejects(getPlatform().workspace.read(), {
      code: 'mobile.bridge',
    });
    globalThis.document = new EventTarget();
    assert.equal(isHarmonyOS(), false);
  });
});

void test('Harmony async bridge correlates reordered replies and sanitizes native errors', async () => {
  await isolated(async ({ requests, reply }) => {
    const first = invokeHarmony('workspace_read');
    const second = invokeHarmony('backups_list');
    reply({ id: 'foreign' }, 'ignore');
    reply(requests[1], ['backup']);
    reply(requests[0], 'workspace');
    assert.deepEqual(await second, ['backup']);
    assert.equal(await first, 'workspace');
    const failure = invokeHarmony('import_file');
    reply(requests[2], null, 'secret-bearing internal error');
    await assert.rejects(failure, { code: 'mobile.operation' });
    const cancel = invokeHarmony('export_file');
    reply(requests[3], null, 'file.cancelled');
    await assert.rejects(cancel, { code: 'file.cancelled' });
  });
});

void test('Harmony bridge delivery failures reject without fallback', async () => {
  await isolated(async ({ target }) => {
    target.TimeFlowNative.postMessage = () => {
      throw new Error('sensitive native detail');
    };
    await assert.rejects(invokeHarmony('workspace_read'), {
      code: 'mobile.bridge',
    });
  });
});

void test('Harmony credentials remember, clear and fail without plaintext storage', async () => {
  await isolated(async () => {
    let stored = null;
    let deny = false;
    const credentials = createNativeCredentials(async (command, args) => {
      if (deny) throw new Error('secret internal text');
      if (command === 'credential_read') return stored;
      stored = args.value.token ? args.value : null;
    }, true);
    const value = {
      key: 'github:qa/repo:qa',
      token: 'synthetic-only',
      remembered: true,
    };
    await credentials.save(value);
    await credentials.bootstrap();
    assert.equal(credentials.read(value.key).token, value.token);
    deny = true;
    await assert.rejects(credentials.save({ ...value, token: '' }), /安全凭据/);
    assert.equal(credentials.read(value.key).token, value.token);
    assert.ok(!credentials.error().includes('secret internal text'));
    deny = false;
    await credentials.save({ ...value, remembered: false });
    assert.equal(stored, null);
    assert.equal(credentials.read(value.key).token, value.token);
    await credentials.bootstrap();
    assert.equal(credentials.read(value.key).token, '');
  });
});

void test('Harmony retries stale workspace CAS and exports compatible credential-free backups', async () => {
  await isolated(async ({ target, reply }) => {
    const original = initialState();
    let snapshot = {
      ...encodeDesktopState(original, null),
      version: '1',
      path: '/synthetic',
    };
    let commits = 0;
    target.TimeFlowNative.postMessage = (raw) => {
      const request = JSON.parse(raw);
      let data;
      if (
        request.command === 'workspace_read' ||
        request.command === 'backups_read'
      )
        data = snapshot;
      else if (request.command === 'workspace_commit') {
        commits++;
        if (commits === 1) {
          snapshot = { ...snapshot, version: '2' };
          data = null;
        } else {
          assert.equal(request.args.expected, '2');
          snapshot = {
            files: request.args.files,
            meta: request.args.meta,
            version: '3',
            path: '/synthetic',
          };
          data = snapshot;
        }
      } else throw new Error('Unexpected command');
      queueMicrotask(() => reply(request, data));
    };
    const updated = await harmonyPlatform.workspace.transact((state) => {
      state.autoSync = false;
    });
    assert.equal(updated.autoSync, false);
    assert.equal(commits, 2);
    const id = '1789550000000-00000000-0000-4000-8000-000000000000.json';
    const contents = await harmonyPlatform.workspace.backups.read(id);
    const backup = JSON.parse(contents);
    assert.equal(
      parseBackup(backup).workspace.manifest.workspaceId,
      original.workspace.manifest.workspaceId,
    );
    assert.equal(backup.recovery.deviceId, undefined);
    assert.equal(backup.recovery.remote, undefined);
    assert.equal(backup.credentials, undefined);
  });
});

void test('Harmony fetch limits the origin, rejects redirects and preserves cancellation', async () => {
  await isolated(async () => {
    const calls = [];
    globalThis.fetch = async (...args) => {
      calls.push(args);
      return new Response('{}');
    };
    const abort = new AbortController();
    await harmonyFetch('https://api.github.com/repos/qa/repo', {
      headers: { Authorization: 'Bearer synthetic' },
      signal: abort.signal,
      redirect: 'follow',
      credentials: 'include',
    });
    assert.equal(calls[0][1].redirect, 'error');
    assert.equal(calls[0][1].credentials, 'omit');
    assert.equal(calls[0][1].signal, abort.signal);
    for (const url of [
      'https://evil.invalid/',
      'https://api.github.com.evil.invalid/',
      'https://' + ['user', 'pass'].join(':') + '@api.github.com/',
      'http://api.github.com/',
    ])
      await assert.rejects(harmonyFetch(url), { code: 'mobile.operation' });
    assert.equal(calls.length, 1);
  });
});

void test('Harmony native suspend and resume control foreground work without a desktop tray', async () => {
  await isolated(async ({ target, reply }) => {
    target.TimeFlowNative.postMessage = (raw) => {
      const request = JSON.parse(raw);
      assert.equal(request.command, 'network_status');
      queueMicrotask(() => reply(request, true));
    };
    globalThis.document.visibilityState = 'visible';
    harmonyPlatform.prepare();
    assert.equal(harmonyPlatform.lifecycle.active(), true);
    target.dispatchEvent(new Event('pagehide'));
    assert.equal(harmonyPlatform.lifecycle.active(), false);
    target.dispatchEvent(new Event('pageshow'));
    assert.equal(harmonyPlatform.lifecycle.active(), true);
    assert.equal(harmonyPlatform.notifications.scheduling, true);
    assert.equal(harmonyPlatform.host, undefined);
  });
});

void test('Harmony reminder errors preserve partial acknowledgements and safe numeric diagnostics', async () => {
  await isolated(async ({ requests, reply }) => {
    const check = harmonyPlatform.notifications.reconcile([], []);
    reply(requests[0], {
      supported: true,
      authorized: true,
      accepted: ['existing'],
      error: 'notification.schedule',
      nativeCode: 1700002,
    });
    const result = await check;
    assert.deepEqual(result.accepted, ['existing']);
    assert.match(result.error, /1700002/);
    const unsafe = harmonyPlatform.notifications.reconcile([], []);
    reply(requests[1], {
      supported: true,
      authorized: true,
      accepted: [],
      error: 'sensitive OS detail',
      nativeCode: 'sensitive OS detail',
    });
    const sanitized = await unsafe;
    assert.ok(!sanitized.error.includes('sensitive'));
    assert.match(sanitized.error, /系统提醒排队失败/);
    const scheduledTest = harmonyPlatform.notifications.testScheduled(
      'Test',
      'Synthetic',
    );
    assert.equal(requests[2].command, 'test_scheduled_reminder');
    reply(requests[2], {
      supported: true,
      authorized: true,
      accepted: [],
      error: 'notification.schedule',
      nativeCode: 1700002,
    });
    await assert.rejects(scheduledTest, /1700002/);
    const disable = harmonyPlatform.notifications.reconcile([], [], false);
    assert.equal(requests[3].args.enabled, false);
    reply(requests[3], { supported: true, authorized: true, accepted: [] });
    await disable;
  });
});
