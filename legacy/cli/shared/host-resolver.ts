import { existsSync, realpathSync, statSync } from 'node:fs';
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
  execPath?: string;
  execDir?: string;
  resourcesDir?: string;
  repoRoot?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  realpath?: (path: string) => string;
};

/** Explicit overrides win. A source checkout can have both a stale release
 * host and a fresh debug build (or vice versa). Check the module's own tree,
 * never the caller's working directory. Installed clients retain the adjacent
 * executable, symlink and GUI bundle search order. */
export function hostBinaryCandidates({
  explicit,
  env = process.env,
  execPath = process.execPath,
  execDir = dirname(execPath),
  resourcesDir,
  repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url))),
  platform = process.platform,
  arch = process.arch,
  realpath = (path: string) => realpathSync(path),
}: HostBinarySearch = {}): string[] {
  const name = hostBinaryName(platform);
  const target = releaseTargetKey(platform, arch);
  const bundledHost = target
    ? `lifelog-host-${target}${platform === 'win32' ? '.exe' : ''}`
    : null;
  let realExecDir: string | undefined;
  try {
    const dir = dirname(realpath(execPath));
    if (dir !== execDir) realExecDir = dir;
  } catch {
    // Missing executable (e.g. tests or non-installed dev runs) -> skip.
  }
  const dirCandidates = [execDir, realExecDir, resourcesDir].flatMap((dir) => {
    if (!dir) return [];
    // A symlink at ~/.local/bin/lifelog may point into <Resources>/cli/lifelog;
    // also check a `cli/` child for callers passing the app Resources/install dir.
    const dirs = dir === realExecDir ? [dir] : [dir, join(dir, 'cli')];
    return dirs.flatMap((base) => [
      join(base, name),
      ...(bundledHost ? [join(base, bundledHost)] : []),
    ]);
  });
  const project = join(repoRoot, 'native/cli-host');
  const local = ['release', 'debug'].map((profile) =>
    join(project, 'target', profile, name),
  );
  const built = existsSync(join(project, 'Cargo.toml'))
    ? local
        .flatMap((path) => {
          const stat = statSync(path, { throwIfNoEntry: false });
          return stat?.isFile() ? [{ path, time: stat.mtimeMs }] : [];
        })
        .sort((a, b) => b.time - a.time)
        .map((item) => item.path)
    : [];
  const candidates = [
    explicit,
    env.LIFELOG_HOST_BIN,
    ...built,
    ...dirCandidates,
    platform === 'darwin'
      ? '/Applications/LifeLog.app/Contents/Resources/cli/' + name
      : undefined,
    platform === 'darwin'
      ? '/Applications/LifeLog.app/Contents/Resources/' + name
      : undefined,
    ...local,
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
