import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

export const targets = {
  'linux-x64': 'x86_64-unknown-linux-gnu',
  'windows-x64': 'x86_64-pc-windows-msvc',
  'macos-arm64': 'aarch64-apple-darwin',
  'macos-x64': 'x86_64-apple-darwin',
};
export const isWindowsTarget = (target) => target.startsWith('windows');
export const host =
  { darwin: 'macos', win32: 'windows', linux: 'linux' }[process.platform] +
  '-' +
  process.arch;

export function run(command, args, label, env = process.env) {
  const result = spawnSync(command, args, { stdio: 'inherit', env });
  if (result.error || result.status !== 0)
    throw new Error(
      `${label} failed${result.error ? `: ${result.error.message}` : ` (exit ${result.status})`}`,
    );
}

// Stripping symbols alone leaves compiler panic locations in the executable.
// Use Cargo's encoded form so spaces in checkout and user names stay intact.
const home = homedir();
const roots = [
  [home, '/home/build'],
  [resolve(process.env.CARGO_HOME || home + '/.cargo'), '/cargo'],
  [process.cwd(), '/source'],
].filter(([root]) => root !== dirname(root));
function buildEnv() {
  const flags =
    process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ??
    process.env.RUSTFLAGS?.split(/\s+/) ??
    [];
  for (const [root, alias] of roots)
    flags.push(`--remap-path-prefix=${root}=${alias}`);
  const env = {
    ...process.env,
    CARGO_ENCODED_RUSTFLAGS: flags.filter(Boolean).join('\x1f'),
  };
  // Apply C __FILE__ maps without placing local paths in the flags
  // string that the bundled Linux TLS library saves in its diagnostics.
  if (process.platform === 'linux' && !env.CC) {
    env.PATH = resolve('scripts/cli-toolchain') + ':' + env.PATH;
    env.LIFELOG_BUILD_HOME = home;
    env.LIFELOG_BUILD_CARGO = resolve(env.CARGO_HOME || home + '/.cargo');
    env.LIFELOG_BUILD_SOURCE = process.cwd();
    env.LIFELOG_REAL_CC = 'cc';
    env.CC = 'lifelog-cc';
  }
  if (process.platform === 'win32') {
    if (!env.CC && spawnSync('clang-cl', ['--version']).status === 0)
      env.CC = 'clang-cl';
    if (env.CC === 'clang-cl' && roots.every(([root]) => !/\s/.test(root))) {
      const maps = roots.flatMap(([root, alias]) =>
        [...new Set([root, root.replaceAll('\\', '/')])].map(
          (path) => '/clang:-ffile-prefix-map=' + path + '=' + alias,
        ),
      );
      env.CFLAGS = [env.CFLAGS, ...maps].filter(Boolean).join(' ');
    }
  }
  return env;
}
function checkBinary(binary) {
  const bytes = readFileSync(binary);
  // Catch stale cross-target artifacts from a pre-migration build.
  if (
    bytes.includes('rquickjs') ||
    ['__environment', '__session', '__tick'].every((key) => bytes.includes(key))
  ) {
    throw new Error('The standalone CLI contains a legacy command runtime');
  }
  for (const [root, alias] of [...roots].reverse()) {
    for (const path of new Set([root, root.replaceAll('\\', '/')])) {
      for (const encoding of ['utf8', 'utf16le']) {
        const at = bytes.indexOf(Buffer.from(path, encoding));
        if (at < 0) continue;
        // Describe only known origins in public logs, never the path itself.
        const tail = bytes.subarray(at, at + 480).toString(encoding);
        const kind = /libgit2|openssl|libssh2|registry|\.rs\b|\.c\b/i.exec(
          tail,
        );
        throw new Error(
          `CLI contains an absolute build path (${alias}, ${encoding}, ${kind?.[0] || 'other'})`,
        );
      }
    }
  }
}

// CLI and desktop packages share one fully self-contained Rust executable.
export function buildCliExecutable(target, outfile, { testHost = false } = {}) {
  if (!Object.hasOwn(targets, target))
    throw new Error(`Unsupported target ${target}`);
  const triple = target === host ? null : targets[target];
  if (testHost && triple)
    throw new Error('CLI tests require the native target');
  run(
    process.execPath,
    ['--experimental-strip-types', 'scripts/build-cli-contract.mjs'],
    'CLI metadata',
  );
  const cargo = process.env.CARGO || 'cargo';
  const options = [
    '--profile',
    'compact',
    '--locked',
    '--features',
    'standalone',
    '--bin',
    'lifelog',
    '--manifest-path',
    'native/cli-host/Cargo.toml',
    ...(triple ? ['--target', triple] : []),
  ];
  const env = buildEnv();
  run(cargo, ['build', ...options], `CLI build (${target})`, env);
  // Changing the path-remapping flags between build and test invalidates
  // every dependency, including the native libraries, on a cold CI runner.
  if (testHost) run(cargo, ['test', ...options], 'Native CLI tests', env);
  const binary = resolve(
    process.env.CARGO_TARGET_DIR || 'native/cli-host/target',
    ...(triple ? [triple] : []),
    'compact',
    isWindowsTarget(target) ? 'lifelog.exe' : 'lifelog',
  );
  checkBinary(binary);
  copyFileSync(binary, outfile);
  console.log(`lifelog-${target} ${statSync(outfile).size} bytes`);
  return outfile;
}
