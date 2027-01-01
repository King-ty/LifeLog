import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  androidBuildEnv,
  androidNdk,
  androidSdk,
} from '../../scripts/android-sdk.mjs';

function sdkFixture(t) {
  const sdk = mkdtempSync(join(tmpdir(), 'android tools '));
  t.after(() => rmSync(sdk, { recursive: true, force: true }));
  function install(version, host, file) {
    const ndk = join(sdk, 'ndk', version);
    const bin = join(ndk, 'toolchains/llvm/prebuilt', host, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(ndk, 'source.properties'), '');
    writeFileSync(join(bin, file), '');
    return { ndk, bin };
  }
  return { sdk, install };
}

void test('Android doctor and builds select the newest complete NDK unless one is pinned', (t) => {
  const { sdk, install } = sdkFixture(t);
  const env = { ANDROID_SDK_ROOT: sdk };
  const old = install('9.3', 'linux-x86_64', 'llvm-ranlib');
  const modern = install('28.2', 'linux-x86_64', 'llvm-ranlib');
  mkdirSync(join(sdk, 'ndk', '30.0'));
  assert.equal(androidSdk(env), sdk);
  assert.equal(androidNdk(sdk, env), modern.ndk);
  for (const key of ['NDK_HOME', 'ANDROID_NDK_HOME', 'ANDROID_NDK_ROOT']) {
    assert.equal(androidBuildEnv({ ...env, [key]: old.ndk }).NDK_HOME, old.ndk);
  }
});

for (const [platform, host, tool, pathKey, separator] of [
  ['darwin', 'darwin-x86_64', 'llvm-ranlib', 'PATH', ':'],
  ['linux', 'linux-x86_64', 'llvm-ranlib', 'PATH', ':'],
  ['win32', 'windows-x86_64', 'llvm-ranlib.exe', 'Path', ';'],
]) {
  void test(
    'Android arm64 resolves the NDK tool in a child process on ' + platform,
    (t) => {
      const { sdk, install } = sdkFixture(t);
      const { bin, ndk } = install('28.2', host, tool);
      const env = Object.freeze({ ANDROID_HOME: sdk, [pathKey]: 'previous' });
      const child = androidBuildEnv(env, platform);
      assert.equal(child.NDK_HOME, ndk);
      assert.equal(child[pathKey], bin + separator + 'previous');
      assert.equal(child.RANLIB_aarch64_linux_android, tool);
      assert.equal(child.RANLIB, undefined);
      assert.equal(child.TARGET_RANLIB, undefined);
    },
  );
}

void test('Android builds preserve tool overrides and leave missing tools to Tauri', (t) => {
  const { sdk, install } = sdkFixture(t);
  const env = { ANDROID_HOME: sdk, PATH: 'previous' };
  assert.deepEqual(androidBuildEnv(env, 'darwin'), env);
  const { ndk } = install('28.2', 'darwin-x86_64', 'llvm-ranlib');
  for (const key of [
    'RANLIB_aarch64-linux-android',
    'RANLIB_aarch64_linux_android',
    'TARGET_RANLIB',
    'RANLIB',
  ]) {
    const overrides = { ...env, [key]: 'custom' };
    assert.deepEqual(androidBuildEnv(overrides, 'darwin'), {
      ...overrides,
      NDK_HOME: ndk,
    });
  }
  assert.deepEqual(androidBuildEnv(env, 'linux'), { ...env, NDK_HOME: ndk });
});
