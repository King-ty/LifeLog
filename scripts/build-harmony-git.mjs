// Native builds use the SDK's own target wrappers and the same Rust crate
// as Tauri. Preparing web resources on a machine without the SDK is valid.
import { existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sdk =
  process.env.DEVECO_SDK_HOME || '/Applications/DevEco-Studio.app/Contents/sdk';
const ndk =
  process.env.OHOS_NDK_HOME || join(sdk, 'default', 'openharmony', 'native');
const bin = join(ndk, 'llvm', 'bin');
if (
  !existsSync(bin) &&
  !process.env.OHOS_NDK_HOME &&
  !process.env.DEVECO_SDK_HOME
) {
  console.log(
    'HarmonyOS NDK unavailable. Prepared frontend only. Run harmony:prepare with OHOS_NDK_HOME before packaging.',
  );
} else {
  const target = 'aarch64-unknown-linux-ohos';
  const windows = process.platform === 'win32';
  const tool = (name) => join(bin, name + (windows ? '.exe' : ''));
  const wrapper = (name) =>
    join(bin, target + '-' + name + (windows ? '.cmd' : ''));
  const targetDir = resolve(root, 'native/git-cache/target');
  const output = join(root, 'harmonyos/entry/libs/arm64-v8a');
  const env = {
    ...process.env,
    CC_aarch64_unknown_linux_ohos: wrapper('clang'),
    CXX_aarch64_unknown_linux_ohos: wrapper('clang++'),
    AR_aarch64_unknown_linux_ohos: tool('llvm-ar'),
    RANLIB_aarch64_unknown_linux_ohos: tool('llvm-ranlib'),
    CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER: wrapper('clang'),
  };
  const options = { cwd: root, env, stdio: 'inherit' };
  execFileSync(
    'cargo',
    [
      'build',
      '--locked',
      '--manifest-path',
      'native/git-cache/Cargo.toml',
      '--target-dir',
      targetDir,
      '--release',
      '--target',
      target,
    ],
    options,
  );
  mkdirSync(output, { recursive: true });
  // Keep the card's synchronous rules separate from the Git worker.
  const coreTarget = resolve(root, 'native/core/target');
  execFileSync(
    'cargo',
    [
      'rustc',
      '--locked',
      '--lib',
      '--manifest-path',
      'native/core/Cargo.toml',
      '--target-dir',
      coreTarget,
      '--release',
      '--target',
      target,
      '--crate-type=staticlib',
    ],
    options,
  );
  function link(name, shim, archive) {
    execFileSync(
      tool('clang'),
      [
        '--target=aarch64-linux-ohos',
        '--sysroot=' + join(ndk, 'sysroot'),
        '-Oz',
        '-s',
        '-shared',
        '-fPIC',
        '-Wl,--gc-sections',
        '-Wl,--exclude-libs,ALL',
        '-Wl,-z,defs',
        '-Wl,-soname,' + name,
        shim,
        archive,
        '-lace_napi.z',
        '-ldl',
        '-lm',
        '-lz',
        '-o',
        join(output, name),
      ],
      options,
    );
  }
  link(
    'liblifelog_core.so',
    'native/core/harmony.c',
    join(coreTarget, target, 'release', 'liblifelog_core.a'),
  );
  link(
    'liblifelog_git.so',
    'native/git-cache/harmony.c',
    join(targetDir, target, 'release', 'liblifelog_git_cache.a'),
  );
}
