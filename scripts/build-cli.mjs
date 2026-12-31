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
// Packages built from a release tag should continue to point at that tag.
const docsTag =
  process.env.LIFELOG_DOCS_TAG ||
  (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME);
const docsRef = docsTag ? encodeURIComponent(docsTag) : 'main';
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
  // Optional JavaScript bundle for users who already have Node.js.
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
  `LifeLog ${version} · CLI

选择与系统匹配的可执行文件，改名为 timeflow（Windows 为 timeflow.exe），放入 PATH。
独立可执行文件自带运行时。若使用可选的 ${NODE_BUNDLE}，请用 Node.js 22.13 或更高版本运行。
桌面应用和 CLI 默认共用 ~/.local/share/timeflow。可用 --path 或 TIMEFLOW_DIR 另选目录。

Rename the executable for your platform to timeflow (timeflow.exe on Windows) and add it to PATH.
Standalone executables include the runtime. The optional Node bundle runs with Node.js 22.13 or later
using node ${NODE_BUNDLE} <command>. Linux x64 requires SSE4.2. macOS requires version 13 or later.
The desktop app and CLI share ~/.local/share/timeflow by default. Use --path or TIMEFLOW_DIR to change it.

在新建的空目录中试用 · Try these commands in a new, empty folder

  timeflow agent help
  timeflow init --path ./lifelog-demo
  timeflow start --text "Focus" --path ./lifelog-demo
  timeflow stop --keep --path ./lifelog-demo
  timeflow report --week --path ./lifelog-demo
  timeflow list --path ./lifelog-demo

--keep 保留短计时的实际时长。主动补记须先询问用户。
--keep saves the actual duration of a short timer.
Ask for permission before acting on a proactive suggestion.

仓库同步需要 Git。请用凭据助手或 SSH，勿将令牌写入命令或仓库地址。
Git is required for sync. Use a credential helper or SSH. Keep tokens out of commands and URLs.

使用指南 · Guides
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/en/INSTALL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/en/AGENT-SKILL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/en/AGENT-CLI.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/zh-CN/INSTALL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/zh-CN/AGENT-SKILL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/zh-CN/AGENT-CLI.md
`,
);
console.log(`CLI artifacts: ${output}`);
