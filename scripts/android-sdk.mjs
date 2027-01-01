import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function androidSdk(env = process.env, platform = process.platform) {
  const home = homedir();
  if (env.ANDROID_HOME || env.ANDROID_SDK_ROOT)
    return env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  if (platform === 'win32')
    return join(env.LOCALAPPDATA || join(home, 'AppData/Local'), 'Android/Sdk');
  return join(
    home,
    platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk',
  );
}

export function androidNdk(sdk, env = process.env) {
  const selected = env.NDK_HOME || env.ANDROID_NDK_HOME || env.ANDROID_NDK_ROOT;
  if (selected) return selected;
  const directory = join(sdk, 'ndk');
  if (!existsSync(directory)) return;
  return readdirSync(directory)
    .filter((name) => /^\d/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((name) => join(directory, name))
    .find((path) => existsSync(join(path, 'source.properties')));
}

// Recent NDKs ship llvm-ranlib, but cc-rs may derive a missing GNU-prefixed
// command when configuring vendored OpenSSL. Scope the fix to Android arm64.
export function androidBuildEnv(
  env = process.env,
  platform = process.platform,
) {
  const ndk = androidNdk(androidSdk(env, platform), env);
  if (!ndk) return env;
  const child = { ...env, NDK_HOME: ndk };
  if (
    env['RANLIB_aarch64-linux-android'] ||
    env.RANLIB_aarch64_linux_android ||
    env.TARGET_RANLIB ||
    env.RANLIB
  )
    return child;
  const host = {
    darwin: 'darwin-x86_64',
    linux: 'linux-x86_64',
    win32: 'windows-x86_64',
  }[platform];
  if (!host) return child;
  const bin = join(ndk, 'toolchains/llvm/prebuilt', host, 'bin');
  const tool = platform === 'win32' ? 'llvm-ranlib.exe' : 'llvm-ranlib';
  if (existsSync(join(bin, tool))) {
    // OpenSSL's generated makefile runs RANLIB as a command, without quoting.
    const key =
      Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
    child[key] = [bin, env[key]]
      .filter(Boolean)
      .join(platform === 'win32' ? ';' : ':');
    child.RANLIB_aarch64_linux_android = tool;
  }
  return child;
}
