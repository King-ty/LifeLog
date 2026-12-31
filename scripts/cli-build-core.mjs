import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const targets = {
  'linux-x64': { bun: 'bun-linux-x64-baseline', rust: null },
  'windows-x64': { bun: 'bun-windows-x64-baseline', rust: null },
  'macos-arm64': { bun: 'bun-darwin-arm64', rust: 'aarch64-apple-darwin' },
  'macos-x64': { bun: 'bun-darwin-x64-baseline', rust: 'x86_64-apple-darwin' },
};

const hostTriples = {
  'linux-x64': 'x86_64-unknown-linux-gnu',
  'windows-x64': 'x86_64-pc-windows-msvc',
  'macos-arm64': 'aarch64-apple-darwin',
  'macos-x64': 'x86_64-apple-darwin',
};

export const NODE_BUNDLE = 'lifelog-cli-node.mjs';
export const isWindowsTarget = (target) => target.startsWith('windows');

export function hostTripleFor(target) {
  if (process.platform === 'linux' && target === 'linux-x64') return null;
  if (process.platform === 'win32' && target === 'windows-x64') return null;
  if (process.platform === 'darwin' && target === 'macos-arm64') return null;
  if (process.platform === 'darwin' && target === 'macos-x64')
    return process.arch === 'x64' ? null : 'x86_64-apple-darwin';
  return targets[target].rust ?? hostTriples[target];
}

export function run(command, args, label) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error || result.status !== 0)
    throw new Error(
      `${label} failed${result.error ? `: ${result.error.message}` : ` (exit ${result.status})`}`,
    );
}

/** Compile the shared-backend host sidecar (lifelog-store/git-cache/keyring). */
export function buildHost(target) {
  if (!(target in targets)) throw new Error(`Unsupported target ${target}`);
  const triple = hostTripleFor(target);
  const cargo = process.env.CARGO || 'cargo';
  const args = [
    'build',
    '--release',
    '--locked',
    '--manifest-path',
    'native/cli-host/Cargo.toml',
  ];
  if (triple) args.push('--target', triple);
  const result = spawnSync(cargo, args, { stdio: 'inherit' });
  if (result.status !== 0)
    throw new Error(
      `lifelog-host build failed for ${target}${triple ? ` (target ${triple}; run rustup target add ${triple} if missing)` : ''}`,
    );
  const hostExe = isWindowsTarget(target) ? 'lifelog-host.exe' : 'lifelog-host';
  const file = resolve(
    'native/cli-host/target',
    ...(triple ? [triple] : []),
    'release',
    hostExe,
  );
  if (!existsSync(file))
    throw new Error(`Missing built host binary for ${target}`);
  return file;
}

/** Compile the standalone Bun CLI executable for a release target. */
export function buildCliExecutable(target, outfile) {
  if (!(target in targets)) throw new Error(`Unsupported target ${target}`);
  const bun = process.env.TIMEFLOW_BUN || 'bun';
  run(
    bun,
    [
      'build',
      '--compile',
      '--minify',
      `--target=${targets[target].bun}`,
      './cli/lifelog.mjs',
      '--outfile',
      outfile,
    ],
    `CLI build (${target})`,
  );
  return outfile;
}
