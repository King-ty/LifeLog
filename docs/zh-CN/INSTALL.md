**[English](../en/INSTALL.md)**

# 安装与升级

[下载安装包](https://github.com/King-ty/LifeLog/releases) · [命令行](#cli) · [备份与恢复](#备份与恢复) · [日文件迁移](#日文件迁移)

**打开已有数据前先核对版本。** [v0.4.1 正式版](https://github.com/King-ty/LifeLog/releases/tag/v0.4.1) 使用 JSON 备份和逐条文件，CLI 不支持 ZIP 恢复、`migrate-paths` 或 `agent`。本文还介绍 `main` 面向 v0.5.0 开发的功能。版本号相同时，请同时核对发布标签、构建提交和 CLI 帮助。

## 先保存数据

在「数据与设置」中导出备份，手机端从「更多 → 同步与数据」进入。将备份保存在应用外。保留原文件和旧工作区，在独立环境试恢复，核对记录、进行中的计时、关联和删除标记。不要把个人备份上传到公开 Issue。

| 手上有什么 | 升级前怎么处理 |
| --- | --- |
| 新版 ZIP 备份 | 在目标版本中用「恢复备份」先看差异。确认后恢复到空白测试实例，核对内容。恢复后处于离线状态，重连前核对仓库和分支 |
| 旧版单个 JSON 备份 | 保留原文件。用 v0.5.0 命令行工具对副本执行 `lifelog convert-backup OLD.json --output NEW.zip`，在图形端或命令行预览并恢复生成的 ZIP。改扩展名或手动压缩无法完成转换 |
| 旧版每条记录一个文件的工作区 | 在旧版中完成下载、处理冲突与待确认的同步，再关闭其他写入端。共用同一仓库的所有设备升级后再一起使用 |

### 转换已有工作区

网页、桌面和手机端首次检测到旧格式时会提示「升级本机数据格式」。新建或已转换的工作区直接打开。

- 「暂不升级」保留原格式，暂不开放编辑。可以关闭应用或点「重新检查工作区」。网页仅检查时不会提升数据库版本。请保留原站点和浏览器配置。
- 「立即转换」会校验数据，保留本机保护副本，按开始时刻的 UTC 日期整理时间记录。原 ID、进行中的计时、时区、删除标记和未同步修改都会保留。旧版应用无法直接打开新格式。重开后请核对结果。内部保护副本不能代替保存在应用外的备份。
- 检查失败时保留工作区，关闭其他标签页或应用，必要时腾出空间再重试。在原版本中处理未完成的同步。如有重复 ID，先核对各份原始记录。不要清除站点数据。回退网页无法还原先前构建已经更改的数据库版本。

### 转换已连接的仓库

本机转换会暂停已连接工作区的自动同步，不写远端。点「立即同步」，核对仓库、分支、可见性和记录数。取消会保留原分支。「确认转换仓库」只整理远端已有记录，生成一次 Git 提交。分支有变化时需重新确认。合并或上传本机修改会另行询问。核对结果后可重新开启自动同步。

如果当前只能使用 Gitee API，请改用支持原生 Git 的客户端。逐文件检查无法排除其他设备在转换期间新增记录。请在图形端[升级工作区目录](#日文件迁移)或浏览器存储。CLI 仅转换已导出的 JSON 备份。

同平台、同包名、同签名的新版通常可以覆盖安装。安装本身不会转换数据。卸载可能删除应用私有数据、卡片配置和提醒权限。

## 校验下载

对照同一发布页 `SHA256SUMS.txt` 中对应文件的摘要。macOS 使用 `shasum -a 256 FILE`，Linux 使用 `sha256sum FILE`，Windows PowerShell 使用 `Get-FileHash FILE -Algorithm SHA256`。另外核实来源和签名状态，遵守设备管理策略。文件或发布来源异常时停止安装。

## macOS

最低 macOS 14。打开通用版 `LifeLog_<version>_universal.dmg`，将应用拖入「应用程序」。该版本兼容 Intel 和 Apple 芯片，采用 ad hoc 签名，未经 Apple 公证。核验来源和文件后，若系统允许，可在「隐私与安全性」中选择「仍要打开」。公开包不含系统小组件，可用菜单栏和快捷小窗。编译系统卡片需要[匹配的签名与 App Group](../../native/macos-widgets/README.md#sign-an-explicit-staging-app)。改名前 TimeFlow 的应用身份和数据目录保持不变。

安装包自带 `lifelog` 命令（及其宿主），与桌面端默认共用工作区和系统钥匙串。从「应用程序」打开应用后会建立受管链接 `~/.local/bin/lifelog`（不覆盖其他程序），并在未自行配置时向 zsh 配置追加带标记的 PATH 块（也可在设置 →「终端命令行（CLI）」查看、修复或移除；直接从 DMG 挂载运行时暂不建立）。macOS 拖放卸载不会触发脚本，卸载应用前可先在设置中移除终端入口，或删除该链接与 `# >>> lifelog-cli >>>` 标记块（不影响工作区数据）。设置 `LIFELOG_CLI_SETUP=off` 可关闭启动时自动配置。

## Android

下载 `LifeLog-<version>-android-arm64.apk`，适用于 Android 8+ 的 arm64 设备。下载后用系统安装器安装，若系统要求，仅对当前安装来源开启相应安装权限；不必开启 USB 调试。更新时使用同一项目 Release 的后续 APK。

**自己构建的调试包与后续公开 APK 如果签名不同，无法直接覆盖。** 这不是数据损坏，也不应通过修改签名校验绕过：

1. 在旧版导出完整备份，保存到手机文件或电脑，核对未同步的记录。
2. 用另一台测试设备或独立实例验证目标版本确实能恢复，再决定是否更换签名不同的安装包。仅有旧版 JSON 时请先按上表处理，保留原应用。
3. 在新应用恢复兼容的 ZIP，核对记录、习惯、随记与离线状态。需要同步时重新连接个人数据仓库。备份不包含访问令牌。
4. 重新添加桌面小组件；如需提醒，在提醒页按权限教程开启通知和闹钟／提醒权限。厂商的后台限制设置可按实际需要开启。

发布页不一定单独附带证书文件。使用 Android SDK 的 `apksigner verify --print-certs FILE.apk` 核验签名。v0.4.1 的签名证书 SHA-256 指纹如下。

```
19601d017e13151fa90cddb95b94798ca6409698d24e0891d01d2fbfce2f455e
```

## Windows

提供 Intel／AMD x64 安装器，Windows 11 为主要目标。运行 `LifeLog_<version>_x64-setup.exe`，按安装向导操作。运行需要 WebView2；其安装结果及网络要求以安装器提示为准。

当前没有商业 Authenticode 证书，下载和运行时会出现两轮系统提示（Windows 11 + Edge 实测）：

1. **下载时**：Edge 会先把安装包扣住（下载目录里显示为 `未确认 ….crdownload`），提示「通常不会下载 LifeLog_<version>_x64-setup.exe。请在打开前确保信任…」。点 **查看更多 → 保留 → 仍然保留** 即可保存。
2. **运行时**：可能出现蓝色的「Windows 已保护你的电脑」，点 **更多信息 → 仍要运行**。

放行前请先核对仓库、版本与 `SHA256SUMS.txt` 校验值；不要为此关闭系统安全功能。若设备由单位或学校管理并开启了 Smart App Control 等策略，未签名程序可能被直接禁止运行且无放行选项。

安装器同时附带 `lifelog` CLI 与宿主，并加入当前用户的 PATH（直接读写注册表、保留已有条目；新开的终端窗口生效）。卸载应用时自动移除该条目与捆绑文件；就地升级保留 PATH 条目。

## iOS

最低 iOS 16.4。公开安装入口应是 Release 中给出的 TestFlight 邀请或 App Store 页面。不要将模拟器 `.app`、未签名 IPA 或只绑定开发设备的包当作通用下载。

TestFlight／App Store 发布需要 Apple Developer Program、分发签名及相应审核；免费 Personal Team 仅供个人调试。入口尚未提供时，可自行用完整 Xcode 从源码构建和个人签名，或先使用自行部署的 Web 版。这不等于已发布可长期安装的 iOS 包。

## HarmonyOS NEXT

鸿蒙原生工程面向 HarmonyOS NEXT／5／6，Android APK 不能替代它。正式版已在华为应用市场上架：在鸿蒙设备的「应用市场」中搜索 **LifeLog** 即可安装，或打开 [AppGallery 页面](https://appgallery.huawei.com/app/C6917616652333600505)（桌面浏览器不渲染鸿蒙应用详情，请在鸿蒙设备上打开）。后续版本随应用市场审核更新。

绑定开发设备的调试 HAP 不能作为任意手机都可安装的公开包。源码构建者需自行配置开发签名及提醒等能力。

## CLI

macOS（通用版）与 Windows 图形安装包已自带 `lifelog` 命令（见上方对应章节）；Linux 以单独安装 CLI 为主。以下说明基于发行页产物的单独安装方式。

v0.5.0 的 CLI 通过轻量原生宿主复用图形端共享后端（文件存储、合并与同步引擎）。从发行页下载与平台匹配的 `lifelog-macos-arm64`、`lifelog-macos-x64`、`lifelog-linux-x64` 或 `lifelog-windows-x64.exe`，以及配套的 `lifelog-host-*` 宿主程序。独立版本自带运行时；Mac 命令行要求 macOS 13+，Linux x64 需要 SSE4.2。

单装脚本（推荐，macOS／Linux／Windows 均提供）会校验发行页 SHA-256，自动复用默认工作区与系统钥匙串，且不改动工作区数据或凭据：

- macOS / Linux：下载发行页 `lifelog-cli-install.sh`（同时核对发行页摘要）后运行 `bash lifelog-cli-install.sh`。默认安装到 `~/.local/bin`，在 zsh／bash／`.profile` 配置中写入可整段移除的受管 PATH 块（已自行配置或已被桌面应用托管时不重复写入）。常用选项：`--tag vX.Y.Z`、`--check`（预演）、`--dir DIR`、`--overwrite`（显式覆盖）；卸载用 `bash lifelog-cli-install.sh --uninstall`，仅删除哈希相符的自有文件与受管块，不覆盖桌面应用托管的链接或其他程序文件。
- Windows PowerShell：下载发行页 `lifelog-cli-install.ps1` 后运行 `powershell -ExecutionPolicy Bypass -File lifelog-cli-install.ps1`。默认安装到 `%LOCALAPPDATA%\LifeLog\cli-standalone`，与图形安装包自带的 CLI 目录相互独立；直接读写注册表管理当前用户 PATH（保留既有条目与 `REG_EXPAND_SZ`，图形端 CLI 已在 PATH 时默认跳过，可加 `-ForcePath`）；支持 `-Tag`、`-Check`、`-Dir`、`-Overwrite`、`-Uninstall`。新开终端生效。
- 也可手动安装：macOS 或 Linux 将校验后的可执行文件改名为 `lifelog`、宿主改名为 `lifelog-host` 放入同一目录，`chmod +x lifelog lifelog-host` 并加入 PATH，用 `command -v lifelog` 检查；Windows 改名为 `lifelog.exe` 与 `lifelog-host.exe`，把所在目录加入用户 PATH 并重新打开终端，用 `Get-Command lifelog` 检查。
- Agent 需要 PATH 中的 `lifelog` 命令。独立 CLI 无需预装 Node.js。开发者也可以[从源码运行](BUILD.md)。

先阅读 `lifelog help`。桌面应用与 CLI 默认使用 `~/.local/share/timeflow`，同一工作区路径共享存储、合并／同步引擎与系统钥匙串凭据；每次显式传入 `--path` 或设置 `TIMEFLOW_DIR` 可避免误用工作区。同步行为与图形端一致：托管 GitHub/Gitee 仓库（如 `lifelog remote set OWNER/REPO --token TOKEN`，默认记住于系统钥匙串并与桌面端复用；显式 `--remember false` 会清空该工作区已存令牌、仅持久化连接，令牌不落盘，后续 `sync` 用 `--token T` 或 `LIFELOG_SYNC_TOKEN` 按次传入（加 `sync --remember true` 才写入钥匙串），钥匙串已存令牌仍可用于未带令牌的 `sync`；传输失败时 Git 优先并可回退 API，认证或权限错误则直接报错不悄悄切换），也支持本机 Git 仓库文件夹或自建 SSH/HTTPS 地址（经 SSH 代理或 Git 凭据助手鉴权，直连与本地目标绝不回落托管接口）。终端中同步审阅会交互询问；仅在已获授权的非交互场景传 `--yes`，并入其他工作区时加 `--merge-workspace`。接入 [Agent](AGENT-SKILL.md) 前先确认 `lifelog agent help` 返回 protocol 1。

## 备份与恢复

当前构建导出 ZIP（按批流式写入，不覆盖既有文件），恢复采用预览加按批摘要确认（`r2-` 确认码）。v0.4.1 旧版单文件 JSON 备份不再直接导入；仅在明确请求时用 `lifelog convert-backup OLD.json --output NEW.zip` 经本机临时盘流式转换，再导入 ZIP。首次操作建议先对副本试用，并先用 `lifelog --lang en help` 核对能力。以下 macOS/Linux 示例预览替换导入（PowerShell 传入相同参数）：

```sh
(
  set -e
  help="$(lifelog --lang en help)"
  for option in '--preview' '--expect-review' 'convert-backup'; do
    case "$help" in
      *"$option"*) ;;
      *) echo "Incompatible CLI / CLI 版本不兼容" >&2; exit 1 ;;
    esac
  done
  lifelog --path DATA import FILE.zip --replace --preview
)
```

仅当结果含 `preview: true` 且 `version` 为 `r2-` 确认码时继续（旧确认码不受支持），审阅按批差异摘要。取消则到此停止；确认时在同一 CLI、工作区与文件下把 `--preview` 换成 `--expect-review r2-... --backup BEFORE.zip`，严格使用返回的 `version` 与新的备份路径（替换恢复必须携带该码；文件内容或本机状态变化都会使旧码失效，需要重新预览并确认）。

直接恢复只省略 `--backup BEFORE.zip`；导出失败会中止恢复。替换恢复会断开本机同步，不改动远端。恢复快照使用 `lifelog --path DATA backup restore ID --preview` 并按同样方式确认。不带 `--replace` 导入**同一工作区身份**的 ZIP 会分批合并（跨工作区身份的合并会被拒绝）。CLI 拒绝未知选项；同步冲突退出码为 6，存储忙退出码为 3。

## 检查应用外的文件修改

使用其他工具编辑本地 JSON 后，打开「数据与设置 → 本地存储 → 完整检查」或执行 `lifelog --path DATA check --json`。日常同步只核对分支和已知变更，可以跳过未改动的历史。完整检查会读取全部本机数据、计算容量，并在使用文件存储的客户端重建索引。如需核实上次同步版本，请保持仓库可访问。检查本身不会上传，之后再同步即可提交改动。若整份文件缺失，请先还原文件，再通过应用删除对应记录。

## 日文件迁移

早于 `entry-days-v1` 的旧格式工作区，经图形端共享启动转换流程（带预览与确认）升级；远端仓库布局转换经共享原生 Git 同步路径完成。命令行不再内置独立的旧格式转换或 JSON 紧凑化循环（此前开发版的 `migrate-paths` 与 `backup compact` 已随共享后端切换移除），遇到旧逐条布局时会给出明确指引并拒绝写入。需要旧工作区的可携带副本时，请在图形端导出归档。
