import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const targets = {
  'linux-x64': 'bun-linux-x64-baseline',
  'windows-x64': 'bun-windows-x64-baseline',
  'macos-arm64': 'bun-darwin-arm64',
  'macos-x64': 'bun-darwin-x64-baseline',
};
const NODE_BUNDLE = 'timeflow-cli-node.mjs';
const selected = process.argv.slice(2);
const compileTargets = selected.filter((arg) => arg !== '--node');
// No arguments builds every standalone target plus the Node bundle;
// `--node` alone builds only the Node bundle.
const withNodeBundle = selected.includes('--node') || !selected.length;
if (!selected.length) compileTargets.push(...Object.keys(targets));
for (const target of compileTargets)
  if (!(target in targets)) throw new Error(`Unsupported target ${target}`);
const bun = process.env.TIMEFLOW_BUN || 'bun';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const output = resolve('outputs/releases', version, 'cli');
await mkdir(output, { recursive: true });
const digestFile = async (file, name) => {
  const digest = createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
  await writeFile(file + '.sha256', `${digest}  ${name}\n`);
};
for (const target of compileTargets) {
  const name = `timeflow-${target}${target.startsWith('windows') ? '.exe' : ''}`;
  const file = join(output, name);
  const result = spawnSync(
    bun,
    [
      'build',
      '--compile',
      '--minify',
      `--target=${targets[target]}`,
      './cli/timeflow.mjs',
      '--outfile',
      file,
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error(`CLI build failed: ${target}`);
  await digestFile(file, name);
}
if (withNodeBundle) {
  // A ~0.5 MB alternative for users who already have Node.js 22 or later.
  const file = join(output, NODE_BUNDLE);
  const result = spawnSync(
    bun,
    [
      'build',
      '--target=node',
      '--minify',
      './cli/timeflow.mjs',
      '--outfile',
      file,
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error('CLI Node bundle build failed');
  await digestFile(file, NODE_BUNDLE);
}
await writeFile(
  join(output, 'README.txt'),
  `LifeLog ${version}\n\nThe timeflow-* executables include their JavaScript runtime; ${NODE_BUNDLE} is a ~0.5 MB bundle for users who already have Node.js 22 or later (run: node ${NODE_BUNDLE} <command>). Git is required only for repository sync.\nLinux x64 supports SSE4.2-capable Intel/AMD CPUs; macOS requires 13 or later.\nRename the matching executable to timeflow (timeflow.exe on Windows).\n\nQuick start:\n  timeflow init\n  timeflow start --text "Focus"\n  timeflow stop\n  timeflow report --week\n  timeflow help --lang en\n\nData defaults to ~/.local/share/timeflow, shared with the desktop app.\nUse --path or TIMEFLOW_DIR to select a separate workspace.\nNever put an access token in a repository URL or command line. Git uses your existing credential helper or SSH setup.\n\nCross-compilation does not by itself establish runtime acceptance. See docs/ALL-PLATFORMS.zh-CN.md for the tested matrix.\n`,
);
console.log(`CLI artifacts: ${output}`);
