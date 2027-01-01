import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import {
  buildCliExecutable,
  host,
  isWindowsTarget,
  targets,
} from './cli-build-core.mjs';

// Packages built from a release tag should continue to point at that tag.
const docsTag =
  process.env.LIFELOG_DOCS_TAG ||
  (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME);
const docsRef = docsTag ? encodeURIComponent(docsTag) : 'main';
const testHost = process.argv[2] === '--test-host';
const compileTargets = process.argv.slice(testHost ? 3 : 2);
if (!compileTargets.length) compileTargets.push(host);
for (const target of compileTargets)
  if (!Object.hasOwn(targets, target))
    throw new Error(`Unsupported target ${target}`);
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
  const name = `lifelog-${target}${isWindowsTarget(target) ? '.exe' : ''}`;
  const file = join(output, name);
  buildCliExecutable(target, file, { testHost });
  await digestFile(file, name);
}
await writeFile(
  join(output, 'README.txt'),
  `LifeLog ${version} · CLI

选择匹配系统的单个 lifelog-* 可执行文件，改名为 lifelog（Windows 为 lifelog.exe）后加入 PATH。
独立 CLI 直接运行 Rust 命令，无需安装 Node.js。
桌面应用和 CLI 默认共用 ~/.local/share/timeflow 与同一套存储/钥匙串凭据。可用 --path 或 TIMEFLOW_DIR 另选目录。

Rename the matching standalone binary to lifelog (lifelog.exe on Windows) and put it on PATH.
The standalone CLI runs Rust commands directly. You do not need to install Node.js.
The desktop app and CLI share ~/.local/share/timeflow and OS-keychain credentials by default. Override the directory with --path or TIMEFLOW_DIR.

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
  旧版单文件 JSON 备份（格式 v1）不再直接导入，请先运行 lifelog convert-backup 转为 ZIP。
  Shared sync engine (same as the GUI): hosted GitHub/Gitee (tokens in the OS keychain shared with the desktop app; Git-first with GUI-style API fallback) or local folders / self-hosted SSH/HTTPS Git URLs (SSH agent/credential helpers, never API-fallback). Never embed tokens in URLs.
  Replacement imports and snapshot restores need --preview first (r2- code); pass --yes for non-interactive approval only when authorized, and --merge-workspace when joining another workspace.
  Legacy JSON backups (format v1) are not imported directly; run lifelog convert-backup to convert them to ZIP first.

使用指南 · Guides
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/en/INSTALL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/en/AGENT-SKILL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/en/AGENT-CLI.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/zh-CN/INSTALL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/zh-CN/AGENT-SKILL.md
  https://github.com/King-ty/LifeLog/blob/${docsRef}/docs/zh-CN/AGENT-CLI.md
`,
);
