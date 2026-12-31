**[English](../en/INSTALL.md)**

# 安装与升级

[下载安装包](https://github.com/King-ty/LifeLog/releases) · [命令行](#cli) · [备份与恢复](#备份与恢复) · [日文件迁移](#日文件迁移)

**打开已有数据前先核对版本。** [v0.4.1 正式版](https://github.com/King-ty/LifeLog/releases/tag/v0.4.1) 使用 JSON 备份和逐条文件，CLI 不支持 ZIP 恢复、`migrate-paths` 或 `agent`。本文还介绍 `main` 面向 v0.5.0 开发的功能。版本号相同时，请同时核对发布标签、构建提交和 CLI 帮助。

## 先保存数据

在「数据与设置」中导出备份，手机端从「更多 → 同步与数据」进入。将备份保存在应用外。保留原文件和旧工作区，在独立环境试恢复，核对记录、进行中的计时、关联和删除标记。不要把个人备份上传到公开 Issue。

| 手上有什么 | 升级前怎么处理 |
| --- | --- |
| 新版 ZIP 备份 | 在目标版本中用「恢复备份」先看差异。确认后恢复到空白测试实例，核对内容。恢复后处于离线状态，重连前核对仓库和分支 |
| 旧版单个 JSON 备份 | 图形端无法直接恢复。保留原文件，先用匹配的旧版在隔离环境试恢复。改扩展名或手动压缩无法生成新版 ZIP |
| 旧版每条记录一个文件的工作区 | 在旧版中完成下载、处理冲突与待确认的同步，再关闭其他写入端。共用同一仓库的所有设备升级后再一起使用 |

### 转换已有工作区

网页、桌面和手机端首次检测到旧格式时会提示「升级本机数据格式」。新建或已转换的工作区直接打开。

- 「暂不升级」保留原格式，暂不开放编辑。可以关闭应用或点「重新检查工作区」。网页仅检查时不会提升数据库版本。请保留原站点和浏览器配置。
- 「立即转换」会校验数据，保留本机保护副本，按开始时刻的 UTC 日期整理时间记录。原 ID、进行中的计时、时区、删除标记和未同步修改都会保留。旧版应用无法直接打开新格式。重开后请核对结果。内部保护副本不能代替保存在应用外的备份。
- 检查失败时保留工作区，关闭其他标签页或应用，必要时腾出空间再重试。在原版本中处理未完成的同步。如有重复 ID，先核对各份原始记录。不要清除站点数据。回退网页无法还原先前构建已经更改的数据库版本。

### 转换已连接的仓库

本机转换会暂停已连接工作区的自动同步，不写远端。点「立即同步」，核对仓库、分支、可见性和记录数。取消会保留原分支。「确认转换仓库」只整理远端已有记录，生成一次 Git 提交。分支有变化时需重新确认。合并或上传本机修改会另行询问。核对结果后可重新开启自动同步。

如果当前只能使用 Gitee API，请改用支持原生 Git 的客户端，或[通过 CLI 预览 Git 转换](#日文件迁移)。逐文件检查无法排除其他设备在转换期间新增记录。CLI 也可处理能直接访问的工作区目录，无法读取浏览器存储或转换旧 JSON 备份。

同平台、同包名、同签名的新版通常可以覆盖安装。安装本身不会转换数据。卸载可能删除应用私有数据、卡片配置和提醒权限。

## 校验下载

对照同一发布页 `SHA256SUMS.txt` 中对应文件的摘要。macOS 使用 `shasum -a 256 FILE`，Linux 使用 `sha256sum FILE`，Windows PowerShell 使用 `Get-FileHash FILE -Algorithm SHA256`。另外核实来源和签名状态，遵守设备管理策略。文件或发布来源异常时停止安装。

## macOS

最低 macOS 14。打开通用版 `LifeLog_<version>_universal.dmg`，将应用拖入「应用程序」。该版本兼容 Intel 和 Apple 芯片，采用 ad hoc 签名，未经 Apple 公证。核验来源和文件后，若系统允许，可在「隐私与安全性」中选择「仍要打开」。公开包不含系统小组件，可用菜单栏和快捷小窗。编译系统卡片需要[匹配的签名与 App Group](../../native/macos-widgets/README.md#sign-an-explicit-staging-app)。改名前 TimeFlow 的应用身份和数据目录保持不变。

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

## iOS

最低 iOS 16.4。公开安装入口应是 Release 中给出的 TestFlight 邀请或 App Store 页面。不要将模拟器 `.app`、未签名 IPA 或只绑定开发设备的包当作通用下载。

TestFlight／App Store 发布需要 Apple Developer Program、分发签名及相应审核；免费 Personal Team 仅供个人调试。入口尚未提供时，可自行用完整 Xcode 从源码构建和个人签名，或先使用自行部署的 Web 版。这不等于已发布可长期安装的 iOS 包。

## HarmonyOS NEXT

鸿蒙原生工程面向 HarmonyOS NEXT／5／6，Android APK 不能替代它。正式版已在华为应用市场上架：在鸿蒙设备的「应用市场」中搜索 **LifeLog** 即可安装，或打开 [AppGallery 页面](https://appgallery.huawei.com/app/C6917616652333600505)（桌面浏览器不渲染鸿蒙应用详情，请在鸿蒙设备上打开）。后续版本随应用市场审核更新。

绑定开发设备的调试 HAP 不能作为任意手机都可安装的公开包。源码构建者需自行配置开发签名及提醒等能力。

## CLI

根据平台下载 `timeflow-macos-arm64`、`timeflow-macos-x64`、`timeflow-linux-x64` 或 `timeflow-windows-x64.exe`。独立版本自带运行时，Mac 命令行工具要求 macOS 13+，Linux x64 需要 SSE4.2。

- macOS 或 Linux 将已核验的文件改名为 `timeflow`，执行 `chmod +x timeflow`，放入 PATH 中的目录。用 `command -v timeflow` 核对。
- Windows 改名为 `timeflow.exe`，将所在目录加入用户 PATH，重开终端，用 `Get-Command timeflow` 核对。
- 可选 Node 版要求 Node.js 22.13+，使用 `node timeflow-cli-node.mjs help`。也可[从源码构建](BUILD.md)。Agent 需要在 PATH 中找到 `timeflow` 命令。

先看 `timeflow help`。桌面端和 CLI 默认共用 `~/.local/share/timeflow`。可在每次调用时传入 `--path` 或设置 `TIMEFLOW_DIR` 选择目录。同步还需要 Git 和 SSH 或凭据助手。[使用 Agent](AGENT-SKILL.md) 前先运行 `timeflow agent help` 核对协议版本 1，再授权访问工作区。

## 备份与恢复

**不要用恢复命令试探版本。** v0.4.1 的 `--format zip` 可能写出 JSON，替换恢复时会忽略 `--preview`。只要文件内容是旧版能读取的 JSON，即使扩展名为 .zip，也可能直接覆盖当前工作区。

兼容版本使用「导出备份」与「恢复备份」。查看差异后可导出当前数据并恢复、直接恢复或取消。ZIP 内含可读 JSON 和校验清单。恢复后保持离线，核对数据与目标仓库后再手动重连。

兼容 CLI 可用 `timeflow --path DATA export --format zip --output FILE.zip` 导出到工作区之外的新文件。先在副本上试用。将下方目录和文件替换为实际路径。macOS 或 Linux 示例会先检查支持情况。使用 PowerShell 时，先在 `timeflow --lang en help` 中核对相同选项。

```sh
(
  set -e
  help="$(timeflow --lang en help)"
  for option in 'restore-review-v1' 'json|csv|zip' '--preview' '--expect-review'; do
    case "$help" in
      *"$option"*) ;;
      *) echo "Incompatible CLI / CLI 版本不兼容" >&2; exit 1 ;;
    esac
  done
  timeflow --path DATA import FILE.zip --replace --preview
)
```

仅当结果包含 `preview: true` 才继续核对差异。取消时直接停止。要确认替换，保持同一 CLI、目录和文件，把 `--preview` 换成 `--expect-review VERSION --backup BEFORE.zip`，填入原样返回的 `version` 和新的备份路径。如有变化，重新预览。

若明确选择「直接恢复」，只省略 `--backup BEFORE.zip`。导出失败会停止恢复。工作区替换会断开同步，不会改写远端。恢复本地快照时使用 `timeflow --path DATA backup restore ID --preview`，确认步骤相同。两类替换都必须先预览。未带 `--replace` 的文件导入仍是合并。CLI 拒绝未知选项。

## 日文件迁移

适用于能访问文件目录或已配置 Git 分支的进阶用户。不能用这些命令处理浏览器数据库、备份文件或应用沙盒。

### 预览

新版要求清单声明 `entry-days-v1`，日常读写不会转换旧目录。仅在旧版 `entries/YYYY/MM/<id>.json` 文件工作区上使用下列专用命令。先用旧端完成同步，解决冲突，关闭所有写入端并保留原始副本。先在副本上试跑。将 `DATA` 换成本机工作区目录。本机和已配置的 Git 分支是两个独立目标，各自预览、确认和核对。无远端时只处理本机。

```sh
timeflow --path DATA migrate-paths
timeflow --path DATA migrate-paths --git
```

查看 `moves` 中的新旧路径、`summary` 中的记录数、已删除数、计时器数和已结束的有效时长。若 `blocked` 为真，先核对 `duplicates` 中列出的所有版本。文件即便完全相同也不会自动删除。预览不写入记录或远端。

### 执行

用同一次预览的 `version` 替换 `VERSION`。以下例子针对 Git 分支。处理本机目录时，使用本机预览的版本并去掉 `--git`。

```sh
timeflow --path DATA migrate-paths --git --apply --expect-review VERSION
```

加上 `--backup BEFORE.zip` 可先导出逻辑数据，保存失败就停止。转换时在 `.timeflow-local/path-backups/` 保存反向路径表和摘要，`backup` 为其标识。请将路径表和预览结果保留在本机。工具在临时浅仓库向原分支添加普通子提交，分支或工作区变化后必须重新预览。本机会核对旧的合并基线并保留未同步修改。旧提交对应的文件路径已经变化，下一次同步会重新核对远端。再次预览应显示零个移动，核对各目标的记录数和时长后，再用新版客户端恢复同步。

### 回退

使用原执行结果的 `backup` 作为 `ID`。先预览反向操作，再用反向预览的版本确认。只有数据未变且能逐字节还原旧文件时才能回退。若旧文件曾手工调整排版，请保留原始副本。回退后需使用旧端。Git 历史保留。若异常中断后另有客户端改动文件，先保留工作区和反向路径表并核对变动，避免手动删除事务日志。

```sh
timeflow --path DATA migrate-paths --git --rollback ID
timeflow --path DATA migrate-paths --git --rollback ID --apply --expect-review REVERSE_VERSION
```
