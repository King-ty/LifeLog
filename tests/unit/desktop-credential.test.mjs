import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bootstrapDesktopCredential,
  readCredential,
  writeCredential,
  saveCredential,
  credentialIsCurrent,
  getCredentialError,
} from '../../lib/github-credential.ts';

async function withKeychain(run) {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage',
  );
  const calls = [];
  const keychain = { value: null, failRead: false, failWrite: false };
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async (command, args) => {
        calls.push(command);
        if (command === 'credential_read') {
          if (keychain.failRead) throw new Error('Keychain locked');
          return keychain.value;
        }
        assert.equal(command, 'credential_write');
        if (keychain.failWrite) throw new Error('Keychain write denied');
        keychain.value = args.value.token ? structuredClone(args.value) : null;
      },
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('Desktop credentials must never access browser storage');
    },
  });
  try {
    await bootstrapDesktopCredential();
    await run(keychain, calls);
  } finally {
    keychain.value = null;
    keychain.failRead = false;
    await bootstrapDesktopCredential();
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else delete globalThis.window;
    if (oldStorage)
      Object.defineProperty(globalThis, 'localStorage', oldStorage);
    else delete globalThis.localStorage;
  }
}

void test('desktop credentials use the keychain and revoke remembered tokens for session-only use', async () => {
  await withKeychain(async (keychain) => {
    const saved = await saveCredential({
      key: 'github:owner/data:main',
      token: 'synthetic-remembered-token',
      remembered: true,
    });
    assert.deepEqual(keychain.value, saved);
    assert.deepEqual(readCredential(saved.key), saved);
    assert.equal(readCredential('github:other/data:main').token, '');
    assert.equal(credentialIsCurrent(saved), true);
    await bootstrapDesktopCredential();
    assert.equal(readCredential(saved.key).token, saved.token);

    const temporary = await saveCredential({
      key: saved.key,
      token: 'synthetic-session-token',
      remembered: false,
    });
    assert.equal(keychain.value, null);
    assert.equal(readCredential(saved.key).token, temporary.token);
    assert.equal(readCredential(saved.key).remembered, false);
    assert.equal(credentialIsCurrent(saved), false);
    assert.equal(credentialIsCurrent(temporary), true);
    await bootstrapDesktopCredential();
    assert.equal(readCredential(saved.key).token, '');
    assert.equal(credentialIsCurrent(temporary), false);
  });
});

void test('desktop keychain errors are visible and never fall back to plaintext storage', async () => {
  await withKeychain(async (keychain) => {
    const saved = await saveCredential({
      key: 'github:owner/data:main',
      token: 'synthetic-token',
      remembered: true,
    });
    keychain.failWrite = true;
    await assert.rejects(
      saveCredential({ key: '', token: '', remembered: false }),
      /系统钥匙串.*Keychain write denied/,
    );
    assert.match(getCredentialError(), /系统钥匙串/);
    assert.equal(credentialIsCurrent(saved), true);
    assert.equal(keychain.value.token, saved.token);
    assert.throws(
      () => writeCredential({ key: saved.key, token: 'x', remembered: true }),
      /系统钥匙串/,
    );

    keychain.failRead = true;
    await bootstrapDesktopCredential();
    assert.equal(readCredential(saved.key).token, '');
    assert.equal(credentialIsCurrent(saved), false);
    assert.match(getCredentialError(), /Keychain locked/);
    keychain.failRead = false;
    await bootstrapDesktopCredential();
    assert.equal(readCredential(saved.key).token, saved.token);
    assert.equal(getCredentialError(), '');
  });
});
