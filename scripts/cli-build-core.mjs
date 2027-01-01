import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import './bundle-cli-source.mjs';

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
  return {
    ...process.env,
    CARGO_ENCODED_RUSTFLAGS: flags.filter(Boolean).join('\x1f'),
  };
}
function checkPaths(binary) {
  const bytes = readFileSync(binary);
  for (const [root] of roots) {
    for (const path of new Set([root, root.replaceAll('\\', '/')])) {
      if (bytes.includes(path) || bytes.includes(path, 'utf16le'))
        throw new Error('CLI contains an absolute build path');
    }
  }
}

// CLI and desktop packages share one fully self-contained Rust executable.
export function buildCliExecutable(target, outfile) {
  if (!Object.hasOwn(targets, target))
    throw new Error(`Unsupported target ${target}`);
  const triple = target === host ? null : targets[target];
  run(
    process.env.CARGO || 'cargo',
    [
      'build',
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
    ],
    `CLI build (${target})`,
    buildEnv(),
  );
  const binary = resolve(
    process.env.CARGO_TARGET_DIR || 'native/cli-host/target',
    ...(triple ? [triple] : []),
    'compact',
    isWindowsTarget(target) ? 'lifelog.exe' : 'lifelog',
  );
  checkPaths(binary);
  copyFileSync(binary, outfile);
  console.log(`lifelog-${target} ${statSync(outfile).size} bytes`);
  return outfile;
}
