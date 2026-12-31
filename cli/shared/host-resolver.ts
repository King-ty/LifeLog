import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const hostBinaryName = (platform = process.platform) =>
  platform === 'win32' ? 'lifelog-host.exe' : 'lifelog-host';

/** Release bundle target key (matches scripts/build-cli.mjs asset naming). */
export function releaseTargetKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | null {
  if (platform === 'linux' && arch === 'x64') return 'linux-x64';
  if (platform === 'win32' && arch === 'x64') return 'windows-x64';
  if (platform === 'darwin' && arch === 'arm64') return 'macos-arm64';
  if (platform === 'darwin' && arch === 'x64') return 'macos-x64';
  return null;
}

export type HostBinarySearch = {
  explicit?: string;
  env?: NodeJS.ProcessEnv;
  execDir?: string;
  resourcesDir?: string;
  repoRoot?: string;
  platform?: NodeJS.Platform;
  arch?: string;
};

/** Ordered lookup: explicit/env override, installed next to the CLI executable,
 * packaged GUI bundle (macOS Resources / Windows/Linux install dir), then local
 * cargo build outputs (release before debug). */
export function hostBinaryCandidates({
  explicit,
  env = process.env,
  execDir = dirname(process.execPath),
  resourcesDir,
  repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url))),
  platform = process.platform,
  arch = process.arch,
}: HostBinarySearch = {}): string[] {
  const name = hostBinaryName(platform);
  const target = releaseTargetKey(platform, arch);
  const bundledHost = target
    ? `lifelog-host-${target}${platform === 'win32' ? '.exe' : ''}`
    : null;
  const candidates = [
    explicit,
    env.LIFELOG_HOST_BIN,
    join(execDir, name),
    bundledHost ? join(execDir, bundledHost) : undefined,
    resourcesDir ? join(resourcesDir, name) : undefined,
    resourcesDir && bundledHost ? join(resourcesDir, bundledHost) : undefined,
    platform === 'darwin'
      ? '/Applications/LifeLog.app/Contents/Resources/' + name
      : undefined,
    join(repoRoot, 'native/cli-host/target/release', name),
    join(repoRoot, 'native/cli-host/target/debug', name),
  ].filter((p): p is string => !!p);
  return [...new Set(candidates)];
}

export function resolveHostBinary(
  search: HostBinarySearch = {},
): string | null {
  const explicit =
    search.explicit ?? (search.env ?? process.env).LIFELOG_HOST_BIN;
  if (explicit) return existsSync(explicit) ? explicit : null;
  return hostBinaryCandidates(search).find((p) => existsSync(p)) ?? null;
}
