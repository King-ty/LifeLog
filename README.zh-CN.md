**[English](README.md)**

# LifeLog

从记录时间开始，保存自己的生活。

LifeLog（原名 TimeFlow）用来记录时间、安排计划、回顾生活。数据保存在本地，离线也能使用。你可以用自己的 Git 仓库跨设备同步。支持简体中文和英文，采用 [MIT 许可证](LICENSE)。

**[试用网页版](https://king-ty.github.io/LifeLog/) · [下载安装包](https://github.com/King-ty/LifeLog/releases) · [华为应用市场](https://appgallery.huawei.com/app/C6917616652333600505)**

> **当前为 `main` 开发版**。本文和截图展示面向 v0.5.0 的开发进度。[最新正式版](https://github.com/King-ty/LifeLog/releases/latest) · [v0.4.1 发布说明](https://github.com/King-ty/LifeLog/releases/tag/v0.4.1)。v0.4.1 应用和同版网页使用 JSON 备份，日文件、ZIP 恢复和 Agent 协议需要新版。请先阅读[升级须知](docs/zh-CN/INSTALL.md)。

<p align="center">
  <a href="docs/screenshots/time-dial.png"><img src="docs/screenshots/time-dial.png" width="32%" alt="记录页的 24 小时时间盘，正在计时的晚间阅读已持续 27 分钟"></a>
  <a href="docs/screenshots/time-goals.png"><img src="docs/screenshots/time-goals.png" width="32%" alt="目标与习惯页，今天已阅读 57 分钟、运动 57 分钟"></a>
  <a href="docs/screenshots/daily-stats.png"><img src="docs/screenshots/daily-stats.png" width="32%" alt="时间分析页，按分类比较近七天每天的时间投入"></a>
</p>

<p align="center">记录时间 · 追踪目标 · 回顾投入</p>

<details>
<summary>查看桌面布局（深色模式）</summary>

![桌面深色布局，左侧查看时间盘，右侧计时并查看今晚的日程](docs/screenshots/desktop-dark.png)

以上截图均来自 Web 版，使用示例数据。

</details>

## 功能

- **时间记录**：开始／结束计时、补记、编辑、分类颜色与图标、多标签；重叠时提示并允许继续。
- **计划与投入**：待办的计划时间和截止时间、可选提醒、重复日程、日／周／月日历；从待办或日程计时，计划和真实投入分别保存。
- **长期任务与习惯**：周预算、完成／数量／时长目标、打卡／撤销、历史热力图、周对比；时长习惯关联真实记录。
- **生活回顾**：每日纯文字随手记、全局搜索、每日回顾、往年今日。
- **统计**：分类圆环、日时钟、趋势和堆叠图、时间分布、年度热力图、周期比较；从图表查看对应记录。
- **桌面入口**：Mac／Android／鸿蒙及 iOS 17+ 提供系统卡片；计时、日程、随记与习惯卡的可用范围受平台和签名方式影响。Mac 另有菜单栏与快捷小窗。
- **数据自由**：完整 ZIP 备份和恢复、CSV／TXT 导出、回收站、Git 同步与独立冲突列表。
- **CLI**：无图形界面也可记录、查询、管理待办／日程／习惯、分析、备份和 Git 同步。

当前不提供图片、WebDAV、内容端到端加密、Outlook 接入或多人权限管理。Git 数据仓库内是可读 JSON，不应视为加密存储；请使用私有仓库保存个人记录。

## 平台

默认跟随系统语言。桌面端从「数据与设置 → 界面语言」切换，手机端从「更多 → 语言与外观」切换。选择仅保存在本机。

macOS 安装包未经 Apple 公证，Windows 安装包未签名。安装前请查看[安装、校验与升级指南](docs/zh-CN/INSTALL.md)。iOS 暂不提供公开安装包。

| 平台              | 已有验证记录                                                                                                                           | 分发说明                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Web               | 浏览器与离线保存；桌面／移动布局                                                                                                       | 可本地运行，或部署到 GitHub Pages 等静态托管（见[平台说明](docs/zh-CN/BUILD.md)）                        |
| macOS 14+         | Apple Silicon 实测；通用构建支持 Intel                                                                                                 | 系统小组件需要匹配的 Apple 签名；公开包见 Release                                                                |
| Android 8+，arm64 | realme Android 16 真机与模拟器有验收记录                                                | realme 上勿从最近任务划掉 App，否则系统清空提醒；公开 APK 使用独立发布密钥                                       |
| Windows x64       | 云端安装／凭据／CLI 检查通过；Windows 11 虚拟机完成核心流程、通知、托盘与睡眠后计时验收 | 实体 x64 机器仍待用户反馈；未签名包可能触发 SmartScreen                                                          |
| HarmonyOS NEXT    | P70 实测，支持系统卡片与代理提醒                                                                                                       | 已在[华为应用市场](https://appgallery.huawei.com/app/C6917616652333600505)上架（0.4.1）；设备绑定调试 HAP 不公开 |
| iOS 16.4+         | iOS 27.3 模拟器三阶段自动化冒烟通过；iOS 17+ 系统小组件已编译，真机未验收                   | TestFlight／App Store 需 Apple 付费会员及签名审核                                                                |
| Linux             | CLI 优先                                                                                                                               | 桌面图形包尚未作为重点维护和验收                                                                                 |

上表包含早期版本的实测结果。更换数据格式前，请先核对共享仓库的所有设备。另见[变更记录](CHANGELOG.zh-CN.md)和[平台构建](docs/zh-CN/BUILD.md)。

## 本地开发

安装 Node.js 22.13+、npm，并通过 rustup 安装 Rust。原生应用构建还需要对应平台的 SDK。

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run dev
```

打开终端显示的网址。Web 使用 React、TypeScript 和 Vite 静态构建；桌面／Android／iOS 使用 Tauri，鸿蒙使用 ArkTS 原生宿主。共享时间计算、开放数据格式、事务、合并及业务界面。

```sh
npm run desktop:dev
npm run android:prepare
npm run android:build
npm run ios:prepare
npm run ios:build
npm run harmony:prepare
```

手机原生工具检查：`npm run mobile:doctor -- --target android`（也可选 `ios` 或 `harmonyos`）。SDK 许可、签名和设备权限由构建者配置；不将开发密钥放进源码。完整检查用 `npm run verify`，原生编译与真机验收另列。详见[参与开发与源码检查](CONTRIBUTING.zh-CN.md)。

## 当前源码的记录与小组件

本节描述源码中的改动。已部署的网页和已发布的安装包可能仍使用早期版本。

- 手机上先看计时、每日时间分布和即将开始的日程。「＋」可以并行开始另一项活动。「切换」会在同一时刻结束选中项并开始新活动，其他计时照常进行。时间盘支持查看重叠、补记空档和安排日程。
- 小、中、大计时卡片分别显示最多 1、2、4 项。置顶与活动模板绑定只影响当前设备。系统通知和小组件默认完整显示，可在「锁屏与桌面隐私」中分别调整。不同平台的操作与刷新限制见[系统卡片与提醒](docs/zh-CN/WIDGETS.md)。
- 计时保留实际起止时刻，先汇总再按分钟四舍五入。通勤 60 分钟，后半小时同时听英语，累计投入 90 分钟，实际覆盖 60 分钟。时间目标可按直接关联、分类或标签统计。

## 数据与 Git 同步

源码仓库与个人记录的数据仓库是两个不同的仓库。各端均可连接 GitHub 或 Gitee 仓库（网页端走托管接口，原生端优先走 Git）；桌面应用与 `lifelog` CLI 还可复用共享同步引擎，连接本机 Git 仓库文件夹或自建直连 Git 远端（SSH / HTTPS）。设置中有默认折叠的配置教程；Gitee 真实账号联测仍待完成。

- 本机先保存，打开应用、恢复网络及重要操作后自动同步；关闭应用或系统挂起时不持续执行网络同步。
- 首次上传先核对平台、仓库、分支和可见性。公开仓库中的记录和随记任何人都能读取。两端都有数据时，合并前可先导出 ZIP、直接继续或取消。
- 使用稳定 ID、软删除和共同基础版本做三方合并。无冲突变化自动合并；有冲突保留双方候选，可稍后在冲突列表逐项、逐字段选择或手动合并。
- 令牌不进入记录、备份和 Git 数据仓库。原生端使用平台安全存储；浏览器记住的令牌存在站点存储中，可随时清除。
- 隐私边界和权限用途见 [隐私说明](docs/zh-CN/PRIVACY.md)。请定期另存一份完整 ZIP 备份。

### 历史记录与备份

普通计时先在本机按需读写。图形端首次连接时优先下载近期和能定位的进行中记录，再补齐其余月份。CLI 默认浅拉取，仍可取得当前文件树里的所有年份。清理缓存会保留已下载的业务记录和待同步修改。[读写与同步原理](docs/zh-CN/ARCHITECTURE.md)

无需连接仓库即可使用「导出备份」和「恢复备份」。应用导出一个含分块 JSON 和校验清单的 ZIP。图形端恢复入口仅接受兼容的新版 ZIP。旧备份和逐条文件工作区的处理方法见[升级前检查](docs/zh-CN/INSTALL.md)。请先查看差异，再选择导出当前数据并恢复、直接恢复或取消。恢复后保持离线。需要同步时再主动重连。日常记录和普通同步不创建周期快照。

[安装 CLI](docs/zh-CN/INSTALL.md#cli) 后先检查可用命令。合并两套已有数据时需明确传入 `sync --merge-workspace`。替换数据前请先读[备份与恢复](docs/zh-CN/INSTALL.md#备份与恢复)。

时间记录按实际开始时刻的 UTC 日期存入 `entries/YYYY/MM/DD.json`。有记录的每一天写一个 JSON 数组，不设条数上限。切换显示时区不会搬动文件。旧版工作区请先[备份并核对所有连接设备](docs/zh-CN/INSTALL.md)。应用启动时询问是否转换本机数据，手动同步时另行确认 Git 分支转换。请通过应用或 CLI 删除已同步内容，使其他设备也能识别删除标记。首次保存活动模板会声明新能力，建议先升级使用同一仓库的设备。

## CLI

想在常用 Agent 里说“帮我补记昨晚的阅读”或“今天哪里没记”，可以[安装 LifeLog Skill](docs/zh-CN/AGENT-SKILL.md)。主动建议会先询问，写入沿用本机 CLI 和已有工作区。

LifeLog 原名 TimeFlow（旧构建使用 `timeflow` 命令）。当前命令行名为 `lifelog`（Windows 为 `lifelog.exe`），以单个可执行文件提供，复用桌面端存储与同步引擎。关闭桌面应用也能离线使用。v0.4.1 的 CLI 尚无 Agent 命令。自 0.5.0 起，macOS／Windows 图形安装包已自带 CLI，装好后即可在终端直接运行（macOS 在「数据与设置」中可查看或移除受管的 `~/.local/bin/lifelog` 链接，卸载会清理 PATH），同时提供 macOS／Linux／Windows 单装脚本，自动复用已有工作区与凭据。

支持本地自动化的版本可先运行 `lifelog agent help` 检查能力。通过[接口说明](docs/zh-CN/AGENT-CLI.md)查询时间、预览补记、提交已授权的变更，或在回执丢失时核对同一次请求。

以下示例在 macOS 或 Linux 的临时目录中试用，不读取日用数据。计时不足一分钟时，`--keep` 表示保留实际时长。Windows 也可以使用 `lifelog.exe` 并通过 `--path` 选择工作区。

```sh
(
  set -e
  demo="$(mktemp -d)"
  export TIMEFLOW_DIR="$demo/workspace"
  npm run cli -- init
  npm run cli -- start --text "阅读"
  npm run cli -- stop --keep --text "阅读并整理笔记"
  npm run cli -- list
  npm run cli -- report --week
  npm run cli -- note add --text "今天想到的小点子"
)
```

上述示例退出后，临时设置随之结束。默认目录为 `~/.local/share/timeflow`，可用 `TIMEFLOW_DIR` 或 `--path` 指定。桌面应用与 CLI 可以共用同一本机工作区，手机和浏览器各自存储。需要同步时请另行核对目标目录、自己的数据仓库和分支。同步复用共享引擎：可接入托管 GitHub/Gitee 仓库（令牌默认存系统钥匙串并与桌面端共用，Git 优先、API 回退照图形端），也可经 SSH 代理或 Git 凭据助手连接本机 Git 文件夹或自建仓库；切勿把令牌写入仓库地址，仅在获授权时传 `--yes`，并入其他工作区时加 `--merge-workspace`。

```sh
npm run cli -- remote set git@github.com:YOUR_NAME/my-life-data.git --branch main
npm run cli -- sync
npm run cli -- conflicts list
```

安装 Rust 和 C 编译工具链后，运行 `npm run cli:build -- <target>` 生成运行时不依赖 Node.js 的[独立 CLI](docs/zh-CN/BUILD.md)。

## 反馈与许可

使用中遇到问题，可提交 [Issue](https://github.com/King-ty/LifeLog/issues)，写明版本、系统、复现步骤和预期结果。公开 Issue 中不要上传访问令牌、个人完整备份、签名资料或带隐私的截图。安全问题请按[安全反馈指引](SECURITY.zh-CN.md)处理。

LifeLog 源码采用 MIT；第三方依赖遵循各自许可证，见 [依赖与素材声明](THIRD_PARTY_NOTICES.md)。欢迎提交改进，见 [CONTRIBUTING.md](CONTRIBUTING.zh-CN.md)。
