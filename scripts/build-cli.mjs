import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const targets = {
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
const hostTriplesFor = (target) => {
  if (process.platform === 'linux' && target === 'linux-x64') return null;
  if (process.platform === 'win32' && target === 'windows-x64') return null;
  if (process.platform === 'darwin' && target === 'macos-arm64') return null;
  if (process.platform === 'darwin' && target === 'macos-x64')
    return process.arch === 'x64' ? null : 'x86_64-apple-darwin';
  return targets[target].rust ?? hostTriples[target];
};
const NODE_BUNDLE = 'lifelog-cli-node.mjs';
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
const isWindows = (target) => target.startsWith('windows');
// Shared-backend builds pair every standalone CLI with its `lifelog-host`
// sidecar (file store, Git transport, keychain, ZIP spools) from cargo.
function buildHost(target) {
  const triple = hostTriplesFor(target);
  const cargo = process.env.CARGO || 'cargo';
  const manifest = 'native/cli-host/Cargo.toml';
  const args = ['build', '--release', '--locked', '--manifest-path', manifest];
  if (triple) args.push('--target', triple);
  const r = spawnSync(cargo, args, { stdio: 'inherit' });
  if (r.status !== 0)
    throw new Error(
      `lifelog-host build failed for ${target}${triple ? ` (target ${triple}; run rustup target add ${triple} if missing)` : ''}`,
    );
  const hostExe = isWindows(target) ? 'lifelog-host.exe' : 'lifelog-host';
  const dir = resolve(
    'native/cli-host/target',
    ...(triple ? [triple] : []),
    'release',
    hostExe,
  );
  if (!existsSync(dir))
    throw new Error(`Missing built host binary for ${target}`);
  return dir;
}
for (const target of compileTargets) {
  const name = `lifelog-${target}${isWindows(target) ? '.exe' : ''}`;
  const hostName = `lifelog-host-${target}${isWindows(target) ? '.exe' : ''}`;
  const file = join(output, name);
  const result = spawnSync(
    bun,
    [
      'build',
      '--compile',
      '--minify',
      `--target=${targets[target].bun}`,
      './cli/lifelog.mjs',
      '--outfile',
      file,
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error(`CLI build failed: ${target}`);
  const hostOut = join(output, hostName);
  await copyFile(buildHost(target), hostOut);
  await digestFile(file, name);
  await digestFile(hostOut, hostName);
}
if (withNodeBundle) {
  // Optional JavaScript bundle for users who already have Node.js (still needs lifelog-host).
  const file = join(output, NODE_BUNDLE);
  const result = spawnSync(
    bun,
    [
      'build',
      '--target=node',
      '--minify',
      './cli/lifelog.mjs',
      '--outfile',
      file,
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error(`CLI Node bundle build failed`);
  await digestFile(file, NODE_BUNDLE);
}
await writeFile(
  join(output, 'README.txt'),
  `LifeLog ${version} · CLI

选择与系统匹配的 lifelog-* 可执行文件（改名为 lifelog，Windows 为 lifelog.exe），并与对应的 lifelog-host-*（改名为 lifelog-host，Windows 为 lifelog-host.exe）放在同一目录后加入 PATH。
独立可执行文件自带运行时；若使用可选的 ${NODE_BUNDLE}，请用 Node.js 22.13+ 运行，同样需要同目录（或用 LIFELOG_HOST_BIN 指定）的 lifelog-host。
桌面应用和 CLI 默认共用 ~/.local/share/timeflow 与同一套存储/钥匙串凭据。可用 --path 或 TIMEFLOW_DIR 另选目录。

Keep lifelog-host (lifelog-host.exe on Windows) beside lifelog (renamed from the matching lifelog-*/lifelog-host-* files) in PATH.
Standalone executables include their runtime; the optional ${NODE_BUNDLE} runs with Node.js 22.13+ and also needs lifelog-host (in the same directory or via LIFELOG_HOST_BIN).
Linux x64 requires SSE4.2. macOS requires version 13 or later. The desktop app and CLI share ~/.local/share/timeflow, the shared storage and OS-keychain credentials by default; override with --path or TIMEFLOW_DIR.

在新建的空目录中试用 · Try these commands in a new, empty folder

  lifelog agent help
  lifelog init --path ./lifelog-demo
  lifelog start --text "Focus" --path ./lifelog-demo
  lifelog stop --keep --path ./lifelog-demo
  lifelog report --week --path ./lifelog-demo
  lifelog list --path ./lifelog-demo

--keep 保留短计时的实际时长。主动补记须先询问用户。
--keep saves the actual duration of a short timer. Ask for permission before acting on a proactive suggestion.

同步与恢复 · Sync & restore
  与图形端共用同步引擎：托管 GitHub/Gitee 仓库（令牌默认存系统钥匙串并与桌面端复用，Git 优先、API 回退照图形端），或本地文件夹、自建 SSH/HTTPS Git 地址（SSH 代理/凭据助手，不回落托管接口）。切勿把令牌写入仓库地址。
  替换式导入与快照恢复须先 --preview 查看分批摘要（r2- 确认码）；非交互同步确认加 --yes（仅在已获授权时使用），迁入其他工作区加 --merge-workspace。
  v0.4.x 旧版单文件 JSON 备份不再直接导入，请先运行 lifelog convert-backup 转为 ZIP。
  Shared sync engine (same as the GUI): hosted GitHub/Gitee (tokens in the OS keychain shared with the desktop app; Git-first with GUI-style API fallback) or local folders / self-hosted SSH/HTTPS Git URLs (SSH agent/credential helpers, never API-fallback). Never embed tokens in URLs.
  Replacement imports and snapshot restores need --preview first (r2- code); pass --yes for non-interactive approval only when authorized, and --merge-workspace when joining another workspace.
  Legacy v0.4.x single-JSON backups are not imported directly; run lifelog convert-backup to convert them to ZIP first.

使用指南 · Guides
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/en/INSTALL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/en/AGENT-SKILL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/en/AGENT-CLI.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/zh-CN/INSTALL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/zh-CN/AGENT-SKILL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/zh-CN/AGENT-CLI.md
`,
);
