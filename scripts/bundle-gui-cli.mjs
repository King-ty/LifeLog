// Build the shared-backend CLI + lifelog-host for GUI installer/app bundles.
// Usage:
//   node scripts/bundle-gui-cli.mjs macos [--native]
//   node scripts/bundle-gui-cli.mjs windows
// Stages payload under src-tauri/target/bundled-cli/<platform>/cli (gitignored)
// and writes a Tauri config fragment that maps those files into `cli/` inside
// the app bundle/installer — pass it via a trailing `--config <file>` only in
// release/installer builds (dev builds need no CLI staging).
import {
  chmod,
  copyFile,
  mkdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import {
  buildCliExecutable,
  buildHost,
  isWindowsTarget,
  run,
} from './cli-build-core.mjs';

const args = process.argv.slice(2);
const platform = args.find((a) => !a.startsWith('-'));
const nativeOnly = args.includes('--native');
if (!platform || !['macos', 'windows'].includes(platform)) {
  console.error(
    'Usage: node scripts/bundle-gui-cli.mjs <macos|windows> [--native]',
  );
  process.exit(2);
}
if (platform === 'windows' && nativeOnly)
  throw new Error(
    '--native applies only to macOS (Windows bundles windows-x64)',
  );

const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const srcTauri = resolve('src-tauri');
const stageRoot = resolve('src-tauri/target/bundled-cli', platform);
if (!stageRoot.startsWith(join(srcTauri, 'target', 'bundled-cli')))
  throw new Error('Unexpected staging path');
await rm(stageRoot, { recursive: true, force: true });
const cliDir = join(stageRoot, 'cli');
await mkdir(cliDir, { recursive: true });

const archTargets =
  platform === 'windows'
    ? ['windows-x64']
    : nativeOnly
      ? [process.arch === 'x64' ? 'macos-x64' : 'macos-arm64']
      : ['macos-arm64', 'macos-x64'];
if (platform === 'macos' && nativeOnly && process.platform !== 'darwin')
  throw new Error('--native macOS staging requires a macOS host');

const built = [];
for (const target of archTargets) {
  const archDir = join(stageRoot, 'arch', target);
  await mkdir(archDir, { recursive: true });
  const ext = isWindowsTarget(target) ? '.exe' : '';
  const cli = buildCliExecutable(target, join(archDir, `lifelog${ext}`));
  const host = join(archDir, `lifelog-host${ext}`);
  await copyFile(buildHost(target), host);
  built.push({ target, ext, cli, host });
}
const { ext } = built[0];
const stagedCli = join(cliDir, `lifelog${ext}`);
const stagedHost = join(cliDir, `lifelog-host${ext}`);
if (built.length === 1) {
  await copyFile(built[0].cli, stagedCli);
  await copyFile(built[0].host, stagedHost);
} else {
  for (const [part, dest] of [
    ['cli', stagedCli],
    ['host', stagedHost],
  ])
    run(
      'lipo',
      ['-create', '-output', dest, ...built.map((b) => b[part])],
      `lipo ${part}`,
    );
}
if (platform === 'macos') {
  await chmod(stagedCli, 0o755);
  await chmod(stagedHost, 0o755);
  // Ad-hoc signing keeps extracted/nested binaries launchable on Apple silicon
  // even before the bundle-level ad-hoc signing pass (no notarization).
  for (const file of [stagedCli, stagedHost])
    run(
      'codesign',
      ['--force', '--sign', '-', '--timestamp=none', file],
      'codesign',
    );
} else {
  const helper = join(srcTauri, 'windows/cli-path.ps1');
  if (!existsSync(helper)) throw new Error(`Missing ${helper}`);
  await copyFile(helper, join(cliDir, 'cli-path.ps1'));
}
await rm(join(stageRoot, 'arch'), { recursive: true, force: true });

const payload =
  platform === 'macos'
    ? [stagedCli, stagedHost]
    : [stagedCli, stagedHost, join(cliDir, 'cli-path.ps1')];
const resources = {};
const summary = [];
for (const file of payload) {
  const rel = posix.normalize(
    relative(srcTauri, file).split(/[\\/]/).join('/'),
  );
  if (rel.startsWith('..'))
    throw new Error(`Staged file escapes src-tauri: ${file}`);
  resources[rel] = `cli/${file.split(/[\\/]/).pop()}`;
  summary.push({ file: resources[rel], bytes: (await stat(file)).size });
}
const configPath = join(stageRoot, 'tauri-cli.json');
await writeFile(
  configPath,
  JSON.stringify({ bundle: { resources } }, null, 2) + '\n',
);
const archs =
  platform === 'macos'
    ? spawnSync('lipo', ['-archs', stagedCli], {
        encoding: 'utf8',
      }).stdout.trim()
    : 'x64';
console.log(
  JSON.stringify(
    {
      platform,
      version,
      archs: archs.split(/\s+/),
      mode: nativeOnly ? 'native-only' : 'release',
      config: relative(process.cwd(), configPath),
      files: summary,
    },
    null,
    2,
  ),
);
