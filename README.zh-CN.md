**[English](README.md)**

# LifeLog

从记录时间开始，保存自己的生活。

LifeLog（原名 TimeFlow）用来记录时间、安排计划、回顾生活。数据保存在本地，离线也能使用。你可以用自己的 Git 仓库跨设备同步。支持简体中文和英文，采用 [MIT 许可证](LICENSE)。

**[试用网页版](https://king-ty.github.io/LifeLog/) · [下载安装包](https://github.com/King-ty/LifeLog/releases) · [华为应用市场](https://appgallery.huawei.com/app/C6917616652333600505)**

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

macOS 安装包未经 Apple 公证，Windows 安装包未签名。安装时如遇系统提示，请先查看[安装与迁移指南](docs/INSTALL.zh-CN.md)和[发布状态](docs/PUBLIC-RELEASE.zh-CN.md)。iOS 暂不提供公开安装包，设备调试包仅限调试使用。

| 平台              | 已有验证记录                                                                                                                           | 分发说明                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Web               | 浏览器与离线保存；桌面／移动布局                                                                                                       | 可本地运行，或部署到 GitHub Pages 等静态托管（见[平台说明](docs/ALL-PLATFORMS.zh-CN.md)）                        |
| macOS 14+         | Apple Silicon 实测；通用构建支持 Intel                                                                                                 | 系统小组件需要匹配的 Apple 签名；公开包见 Release                                                                |
| Android 8+，arm64 | realme Android 16 真机与模拟器全功能验收（见[测试记录](docs/ANDROID-TESTING.zh-CN.md)）                                                | realme 上勿从最近任务划掉 App，否则系统清空提醒；公开 APK 使用独立发布密钥                                       |
| Windows x64       | 云端安装／凭据／CLI 检查通过；Windows 11 虚拟机完成核心流程、通知、托盘与睡眠后计时验收（见[测试手册](docs/WINDOWS-TESTING.zh-CN.md)） | 实体 x64 机器仍待用户反馈；未签名包可能触发 SmartScreen                                                          |
| HarmonyOS NEXT    | P70 实测，支持系统卡片与代理提醒                                                                                                       | 已在[华为应用市场](https://appgallery.huawei.com/app/C6917616652333600505)上架（0.4.1）；设备绑定调试 HAP 不公开 |
| iOS 16.4+         | iOS 27.3 模拟器三阶段自动化冒烟通过；iOS 17+ 系统小组件已编译，真机未验收（见[测试手册](docs/IOS-TESTING.zh-CN.md)）                   | TestFlight／App Store 需 Apple 付费会员及签名审核                                                                |
| Linux             | CLI 优先                                                                                                                               | 桌面图形包尚未作为重点维护和验收                                                                                 |

上表包含早期版本的测试记录。新功能在各平台的实际覆盖范围见[完成状态](docs/STATUS.zh-CN.md)。要复测按天存储、ZIP 恢复、跨端同步或 Agent 补记，从[设备验收计划](docs/DEVICE-ACCEPTANCE-PLAN.zh-CN.md)生成合成样本并进入各平台手册。另见[变更记录](CHANGELOG.md)和[平台构建](docs/ALL-PLATFORMS.zh-CN.md)。

## 本地开发

需要 Node.js 22.13+ 和 npm；桌面／手机构建还需 Rust 与对应平台 SDK。

```sh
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

手机原生工具检查：`npm run mobile:doctor -- --target android`（也可选 `ios` 或 `harmonyos`）。SDK 许可、签名和设备权限由构建者配置；不将开发密钥放进源码。完整检查用 `npm run verify`，原生编译与真机验收另列。详见 [贡献指南](CONTRIBUTING.md)。源码导出与隐私检查见 [源码检查](docs/SOURCE-CHECKS.zh-CN.md)。

## 当前源码的记录与小组件

本节描述源码中的改动。已部署的网页和已发布的安装包可能仍使用早期版本。

- 手机上先看计时、每日时间分布和即将开始的日程。「＋」可以并行开始另一项活动。「切换」会在同一时刻结束选中项并开始新活动，其他计时照常进行。时间盘支持查看重叠、补记空档和安排日程。
- 小、中、大计时卡片分别显示最多 1、2、4 项。置顶与活动模板绑定只影响当前设备。系统通知和小组件默认完整显示，可在「锁屏与桌面隐私」中分别调整。不同平台的操作与刷新限制见[系统卡片与提醒](docs/WIDGETS.zh-CN.md)。
- 计时保留实际起止时刻，先汇总再按分钟四舍五入。通勤 60 分钟，后半小时同时听英语，累计投入 90 分钟，实际覆盖 60 分钟。时间目标可按直接关联、分类或标签统计。

## 数据与 Git 同步

源码仓库与个人记录的数据仓库是两个不同的仓库。图形界面可直接连接自己的 GitHub 或 Gitee 仓库，设置中有默认折叠的配置教程；Gitee 真实账号联测仍待完成。CLI 通过标准 Git 连接 GitHub、Gitee 或自建远端。

- 本机先保存，打开应用、恢复网络及重要操作后自动同步；关闭应用或系统挂起时不持续执行网络同步。
- 首次上传先核对平台、仓库、分支和可见性。公开仓库中的记录和随记任何人都能读取。两端都有数据时，合并前可先导出 ZIP、直接继续或取消。
- 使用稳定 ID、软删除和共同基础版本做三方合并。无冲突变化自动合并；有冲突保留双方候选，可稍后在冲突列表逐项、逐字段选择或手动合并。
- 令牌不进入记录、备份和 Git 数据仓库。原生端使用平台安全存储；浏览器记住的令牌存在站点存储中，可随时清除。
- 隐私边界和权限用途见 [隐私说明](docs/PRIVACY.zh-CN.md)。请定期另存一份完整 ZIP 备份。

### 历史记录与备份

普通计时先在本机按需读写。图形端首次连接时优先下载近期和能定位的进行中记录，再补齐其余月份。CLI 默认浅拉取，仍可取得当前文件树里的所有年份。清理缓存会保留已下载的业务记录和待同步修改。[读写与同步原理](docs/ARCHITECTURE.zh-CN.md) · [合成数据基准](docs/benchmarks/README.md)

无需连接仓库即可使用「导出备份」和「恢复备份」。应用导出一个含分块 JSON 和校验清单的 ZIP。图形端恢复入口仅接受兼容的新版 ZIP。旧备份和逐条文件工作区的处理方法见[升级前检查](docs/INSTALL.zh-CN.md)。请先查看差异，再选择导出当前数据并恢复、直接恢复或取消。恢复后保持离线。需要同步时再主动重连。日常记录和普通同步不创建周期快照。

CLI 使用 `export --format zip --output FILE.zip` 导出，使用 `import FILE.zip --replace --preview` 核对差异。合并两套已有数据时需明确传入 `sync --merge-workspace`。在合并、恢复、批量整理或目录迁移命令后加 `--backup BEFORE.zip` 即可先导出到新文件。

时间记录按实际开始时刻的 UTC 日期存入 `entries/YYYY/MM/DD.json`。有记录的每一天写一个 JSON 数组，不设条数上限。切换显示时区不会搬动文件。旧版逐条文件须先[离线转换并核对](docs/ENTRY-PATHS.md)，请同时升级所有连接设备。请通过应用或 CLI 删除已同步内容，使其他设备也能识别删除标记。首次保存活动模板会声明新能力，建议先升级使用同一仓库的设备。

## CLI

想在常用 Agent 里说“帮我补记昨晚的阅读”或“今天哪里没记”，可以[安装 LifeLog Skill](docs/AGENT-SKILL.md)。主动建议会先询问，写入沿用本机 CLI 和已有工作区。

Use the [LifeLog skill](docs/AGENT-SKILL.md#english) to record or review time from your agent. Proactive suggestions require consent. Changes use your local CLI and workspace.

支持本地自动化的版本可先运行 `timeflow agent help` 检查能力。通过[中英文接口说明](docs/AGENT-CLI.md)查询时间、预览补记、提交已授权的变更，或在回执丢失时核对同一次请求。

以下示例在 macOS 或 Linux 的临时目录中试用，不读取日用数据。计时不足一分钟时，`--keep` 表示保留实际时长。Windows 也可以使用 `timeflow.exe` 并通过 `--path` 选择工作区。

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
  npm run cli -- export --format zip --output "$demo/backup.zip"
  npm run cli -- import "$demo/backup.zip" --replace --preview
)
```

上述示例退出后，临时设置随之结束。默认目录为 `~/.local/share/timeflow`，可用 `TIMEFLOW_DIR` 或 `--path` 指定。桌面应用与 CLI 可以共用同一本机工作区，手机和浏览器各自存储。需要同步时请另行核对目标目录、自己的数据仓库和分支。CLI 需要 Git 及已配置的 SSH 或凭据助手。

```sh
npm run cli -- remote set git@github.com:YOUR_NAME/my-life-data.git --branch main
npm run cli -- sync
npm run cli -- conflicts list
```

用 `npm run cli:build` 可生成不依赖 Node.js 的 CLI 可执行文件（构建时需要 Bun）。

## 反馈与许可

使用中遇到问题，可提交 [Issue](https://github.com/King-ty/LifeLog/issues)，写明版本、系统、复现步骤和预期结果。公开 Issue 中不要上传访问令牌、个人完整备份、签名资料或带隐私的截图。

LifeLog 源码采用 MIT；第三方依赖遵循各自许可证，见 [依赖与素材声明](THIRD_PARTY_NOTICES.md)。欢迎提交改进，见 [CONTRIBUTING.md](CONTRIBUTING.md)。
