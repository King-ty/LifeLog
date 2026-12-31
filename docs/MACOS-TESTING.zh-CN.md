# macOS 本机测试记录与方法

> 当前计时保留真实起止。短计时可继续、保留实际时长或放弃。下方早期记录里的整分钟对齐和补足一分钟只适用于当时版本。现行组件验收见[卡片机制](WIDGETS.zh-CN.md)。

记录 2026-12-24 至 12-25 在 Apple Silicon（macOS 27）上对 release 版 `LifeLog.app` 的测试方法、踩过的坑和结果，供后续回归复用。所有测试都在隔离的合成工作区进行，不触碰日用数据。

## 按天存储和 CLI 联测

按[设备验收计划](DEVICE-ACCEPTANCE-PLAN.zh-CN.md)准备 D0。用 `TIMEFLOW_DIR` 启动独立测试实例，命令行的 `--path` 指向同一空白目录。先在应用恢复 ZIP，再在授权范围内执行 `timeflow agent context`，核对时区和计时状态。

1. **DAY-01 至 03、BAK-01 至 04**　读取 `entries/2026/09/18.json`，核对 4 条。移动补记的起点跨过 UTC 午夜，重开后确认原 ID 仅在 19 日文件、18 日原有 4 条不变。删除、离线启停后再从 ZIP 恢复，核对 ID 与删除标记。
2. **AGT-01 至 03**　先验证拒绝建议时没有访问工作区。确认补记后原样重试一次，在应用刷新并核对只有一条阅读。预览修改后先在应用改同一字段，提交旧预览应失败，应用中的新值保留。
3. **SYN-09、AGT-04**　改用第二个独立目录和测试分支，验证合并、冲突和回传。共享同一目录的刷新只能证明本机互通。

[命令行与原生存储联测](benchmarks/README.md)用临时 Git 仓库，不启动桌面窗口。单列 Apple Silicon、Intel、实际窗口操作和 [Skill 对话](AGENT-SKILL.md)结果。

## 原则

- 始终用 `TIMEFLOW_DIR=<隔离目录>` 指向临时工作区（release 与 debug 都生效），路径含中文以覆盖编码问题。
- 机器上若已有日常使用的 LifeLog 实例在运行，先把测试 `.app` 复制到 `/tmp`，改 `CFBundleExecutable` 与 `CFBundleName` 为唯一名称（例如 `lifelog-e2e`）后重新本地签名 `codesign --force --deep --sign -`。两个同名进程会让 `System Events` 按名称解析时串台到日用实例。
- 测剪贴板（Cmd+C／Cmd+V）前用 AppleScript `set saved to the clipboard` 备份，`try … on error` 两条路径都恢复。
- 发送全局键盘事件前必须确认测试进程 `frontmost` 为真，否则按键会落入用户当前前台应用。
- 不抢占用户鼠标。优先使用辅助功能（AX）接口点击与读取；macOS 26+ 的状态栏菜单无法在不移动光标的前提下程序化点开（见下）。

## 自动化命令

```bash
# 一键回归（推荐）：Rust 单测 + CLI 冒烟 + debug 宿主构建 + 原生桥接冒烟，全程使用隔离工作区
npm run smoke:macos
# 已构建过 debug 宿主时可加 --skip-build；需要保留报告时加 --keep
```

也可以分步执行：

```bash
# Rust 单元测试
npm run desktop:test

# CLI 全流程冒烟（本机未装 Bun 时可用 Node 包装脚本代替独立可执行文件）
printf '#!/bin/sh\nexec node --experimental-strip-types "$PWD/cli/timeflow.mjs" "$@"\n' > /tmp/lifelog-cli
chmod +x /tmp/lifelog-cli
node scripts/smoke-cli.mjs /tmp/lifelog-cli

# 原生桥接冒烟（WKWebView + 真实钥匙串 + 菜单动作 + CLI 实时刷新）
npx tauri build --debug --no-bundle -- --locked
node scripts/smoke-desktop.mjs src-tauri/target/debug/timeflow-desktop /tmp/lifelog-cli /tmp/smoke-report

# 正式 .app（本地临时签名，未公证）
npx tauri build --bundles app -- --locked
open -n --env "TIMEFLOW_DIR=/tmp/qa-workspace" /tmp/LifeLog-E2E.app
```

## 真实 GUI 测试方法

优先用 JXA（`osascript -l JavaScript`）遍历 AX 树读取与点击，这样不需要抢占前台焦点或鼠标。需要看画面时，本机已有“屏幕录制”权限，可用 `screencapture -o -x -l <windowId> <file>` 只截目标窗口（窗口 ID 由 CoreGraphics 枚举获得），不打扰用户当前操作：

- **读取界面**：WKWebView 内容位于 `window → group → group → scroll area` 之下，递归读取 `AXButton`、`AXStaticText`、`AXTextField`、`AXTextArea`、`AXDisclosureTriangle` 的名称与值。界面重绘瞬间 AX 查询可能偶发取空，读取断言需重试。
- **点击**：`se.click(element)` 不要求窗口在前台。
- **键盘**：`open -a <app>` 切到前台后再 `se.keystroke`。系统处于中文输入法时字母会进拼音候选，用数字验证键盘通路，用 Cmd+A／Cmd+C／Cmd+V 验证编辑菜单。
- **窗口可见性**：JXA 对 `CGWindowListCopyWindowInfo` 返回的 CFArray 桥接不可靠；改用 Python `ctypes` 调 CoreGraphics／CoreFoundation 并 `CFPropertyListCreateData` 序列化为 plist 解析。`option=0` 含离屏窗口，`option=1` 仅屏幕上可见窗口，可据此验证 `--widget-background` 无窗启动。
- **菜单栏图标**：macOS 26+ 状态栏改由 `MenuBarAgent` 托管，应用自身不再有 `menu bar 2`，每个图标也不是独立 CGWindow。在 `MenuBarAgent` 的 AX 树中按 `help == "LifeLog · 时间记录与生活档案"` 可确认图标存在与坐标；主屏图标较多时新图标会被系统收进“显示隐藏菜单栏项目”。`AXPress` 与 `CGEventPostToPid`（发给 `MenuBarAgent` 或本应用）都无法展开菜单，只能全局点击或人工确认。
- **系统通知**：提醒中心 → 提醒设置 → “开启”会弹出系统授权框（需人工确认）。送达用系统日志确认：
  `log show --last 60s --predicate '(process == "NotificationCenter" OR process == "usernoted") AND eventMessage CONTAINS "app.timeflow.desktop"'`，关注 `Presenting … as banner`、`Playing notification sound`、`Adding notification to storage`。

## 踩过的坑

| 现象                                                   | 原因                                                                                                                               | 处理                                                             |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `cargo build` 后冒烟超时、窗口空白                     | debug 构建（含 `tauri build --debug`）在 Tauri 2.12 下仍连接 `devUrl`（127.0.0.1:1420）                                            | 跑原生冒烟时同时起 1420 服务（`npm run smoke:macos` 已自动处理） |
| 本地 `npm run test:e2e` 全部停在启动页                 | 上次运行残留的 `vite preview` 占用 4173，`reuseExistingServer` 复用了旧构建                                                        | `lsof -ti :4173 \| xargs kill` 后重跑                            |
| 读取到日用实例的窗口与托盘                             | 两个可执行文件同名为 `timeflow-desktop`，AX 按名串台                                                                               | 测试副本改 `CFBundleExecutable`                                  |
| 打字时字母变成中文词                                   | 系统中文输入法拦截字母与空格                                                                                                       | 用数字测键盘通路，不修改用户输入法                               |
| 所有应用（含 Finder）的 AX 窗口数为 0                  | 电脑处于锁屏状态（`CGSSessionScreenIsLocked = true`）                                                                              | 请用户解锁后继续；权限本身仍在                                   |
| 只有测试应用的 AX 窗口数间歇变 0                       | macOS 27 下应用退到后台被遮挡后 AX 窗口列表会取空                                                                                  | `open -a <测试.app>` 唤起后重试（只切焦点不动鼠标）              |
| 下拉框（Base UI Select）展开后读不到选项               | WKWebView 未把弹层选项暴露给 AX，只能读到当前值                                                                                    | 需前台方向键＋回车，或改用 CLI 造数据后在界面操作                |
| AX 给 `type="number"` 输入框设值串到别的框             | WKWebView 下 AX 写值路由异常（曾把名称写成数字，一度误判为应用 bug）                                                               | 文本框可用 AX 设值；数字框改用 CLI 或真实键盘                    |
| 多行文本框 AX 设值与 Cmd+V 都不生效                    | AX 聚焦不进 WKWebView 的 DOM 焦点                                                                                                  | 用 CLI 写入数据，再在界面验证列表、搜索、回收站                  |
| 「数据与设置」的仓库／令牌框 AX 设值读回为空           | 受控输入框在 WKWebView 下拒绝 AX 写值                                                                                              | 涉及真实令牌时本就应由人工填写                                   |
| 通知授权突然从“已开启”变回“未开启”                     | 同包名的测试副本建了又删，LaunchServices 重新归属导致授权失效                                                                      | 同一时刻只保留一个同包名副本，删副本后重新点“开启”               |
| 日历页每次 AX 点击耗时约一分钟                         | 日／周视图含数百个半小时格节点，遍历整棵树很慢                                                                                     | 单次遍历直接点击；避免在月视图下频繁遍历                         |
| 替换二进制后启动白屏                                   | `cargo build --release` 不带正式资源协议，会去连 `devUrl` 并被导航守卫拦截                                                         | 必须 `npx tauri build --no-bundle` 后再替换二进制                |
| 聚焦搜索与小组件库出现十几个同名应用                   | 各仓库 `target/`、Xcode `DerivedData` 里的历史 `.app` 都被系统索引                                                                 | 删掉旧构建产物，并在构建目录放 `.metadata_never_index`           |
| 习惯卡片空白，日志报 `CHSErrorDomain 1103`             | 应用放在 `/tmp` 下，系统不索引其 `Metadata.appintents`                                                                             | 把测试包装进 `~/Applications` 后重新注册                         |
| 重装扩展后卡片不刷新，报 bundle version 不符           | 旧的 `LifeLogWidgets` 进程仍在运行                                                                                                 | `killall LifeLogWidgets` 让系统拉起新扩展                        |
| 卡片按钮点不动                                         | WidgetKit 按钮不响应 AXPress                                                                                                       | 必须真实鼠标点击；卡片无障碍树里按钮名也缺失标签                 |
| 主程序退出后点卡片按钮弹出主窗口                       | 沙盒扩展调用 `NSWorkspace.openApplication` 时，`arguments` 与 `environment` 会被系统静默剥掉，`--widget-background` 根本没传到宿主 | 宿主改为检查 App Group 收件箱里的新鲜请求来识别后台唤醒          |
| `smoke-desktop` 报 `exited before success: {"code":0}` | 正式版 `LifeLog.app` 正在运行，单实例插件吸收了测试启动                                                                            | 先退出正式版再跑 `npm run smoke:macos`（脚本已内置前置检查）     |

原生文件面板可自动化：保存面板以 `window.sheets[0]` 暴露 `Save As:` 与 `Save` 按钮；打开面板可切前台后用 `Cmd+Shift+G` 输入路径再回车。测完记得把导出文件移出用户“文稿”目录，并恢复剪贴板。

## 2026-12-24 验证结果

> 以下记录保留当时版本的备份格式、按钮名称和性能结果。当前图形端按本文开头的 ZIP 流程复测。

| 项目                                    | 结果                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| Rust 单元测试 / CLI 冒烟 / 原生桥接冒烟 | 28 项通过；中文路径、备份恢复、双客户端 Git 同步通过；5 项桥接检查通过               |
| 正式 `.app` 计时                        | 满 1 分钟直接结束并整分钟对齐；不足 1 分钟弹窗的继续／Esc／补足到 1 分钟／放弃均正确 |
| 键盘与编辑菜单                          | 真实键盘输入、Cmd+V 粘贴中文、Cmd+A + Cmd+C 复制通过                                 |
| 窗口与集成                              | 补记弹窗、快捷小窗（400×600）、点红灯隐藏、单实例唤起、CLI 改动数秒内自动刷新通过    |
| 退出守卫                                | 有草稿按 Cmd+Q 拦截 → 取消时二次确认 → 放弃后干净退出，`doctor` 通过                 |
| 系统通知                                | 授权后测试通知横幅弹出、播放声音并写入通知中心                                       |
| 小组件宿主                              | `--widget-background` 有实例时转发唤醒；无实例时可见窗口为 0                         |
| 菜单栏图标                              | 已确认创建（副屏可见，主屏在隐藏区）；菜单点击未自动化                               |

本轮修复：桌面冒烟脚本适配分钟级停止规则（PR #42）；模态弹窗打开时全局提示落入 `aria-hidden` 子树（PR #43）；macOS 通知授权 15 秒超时过短（PR #44）。

## 2026-12-25 全功能巡检

基于 `2028c48` 构建的 release `.app`（隔离副本 `lifelog-e2e`）与含中文路径的隔离工作区 `/tmp/macos-qa-工作区`，导入 D0 合成数据后逐项操作：

| 项目                 | 结果                                                                                                                                                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust 单测与 CLI 冒烟 | 28 项通过；中文路径、记录、分析、备份恢复、双客户端 Git 同步通过                                                                                                                                                                                           |
| D0 精确核对          | 180 分钟投入、165 分钟覆盖、15 分钟重叠、4 条记录；工作 60／休息 60／学习 30／生活 30 分钟，与预期一致                                                                                                                                                     |
| CLI → GUI 实时刷新   | CLI 补记 30 分钟后，时间分析自动显示 30 分钟／1 条记录；年度回顾 3 小时 30 分钟、3 天、5 片段、日均 1 小时 10 分钟全部精确                                                                                                                                 |
| 待办                 | 新建、完成、已完成列表、重新打开均通过                                                                                                                                                                                                                     |
| 日历                 | 日／周／月切换、新建日程、跳过与重新打开；CLI 创建的每日重复日程在周视图正确显示 3 个实例、带“每天”标记、跳过单次生效、编辑框含“修改范围”                                                                                                                  |
| 长期任务             | 新建成功；D0 长期任务显示本周 0／8 小时、累计 1／40 小时                                                                                                                                                                                                   |
| 习惯                 | 新建、周视图 7 天格子、打卡后变为“已达标”                                                                                                                                                                                                                  |
| 随记与全局搜索       | CLI 写入后界面可见、删除进回收站、从回收站恢复；全局搜索准确命中                                                                                                                                                                                           |
| 分类与标签           | 新建分类并落盘（分类文件 5 个）                                                                                                                                                                                                                            |
| 数据与设置           | 本机快照恢复弹窗可取消且数据不变；经系统保存面板导出完整 JSON（`timeflow-backup`，各集合数量正确、不含令牌）；导入截断 JSON 被拒绝并提示“备份文件不是有效的 JSON…本机记录没有变化”                                                                         |
| 通知与菜单栏（人工） | 测试通知横幅、声音、通知中心入库正常，点击通知可唤起应用；菜单栏图标菜单可正常弹出并使用                                                                                                                                                                   |
| 真实 GitHub 同步     | 用专用私有测试仓库与仅限该仓库的令牌：首次连接自动合并本机与远端（本机 1 条 + 远端 6 条 → 7 条，0 冲突）并推送新提交；完全退出重启后自动从系统钥匙串读回令牌并在启动时自动同步；工作区文件与导出备份均不含令牌；测试后点“清除已保存的令牌”确认钥匙串已清空 |

本轮发现并修复：时间分析页顶部「所有分类」「所有标签」筛选下拉在 WKWebView 下被压窄显示成「所有...」，改为按内容撑开并补充 WebKit 回归断言（PR #58）。

### 覆盖升级与定时提醒（同日补测）

| 项目                   | 结果                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 旧版覆盖升级（UPG-01） | 复制本机 `0.2.0-preview.64` 到 `/tmp`（同包名、同团队证书），用旧版界面建一条已结束记录（1 小时）和一条**进行中的计时**，完全退出后覆盖安装 `0.2.0-preview.70`：`workspaceId`、两条记录的 ID／说明／起点全部保留；新版界面正确接管进行中的计时并可正常结束（总计 1 小时 2 分钟），无重复记录；结束时间按新版规则对齐整分钟，起点保留旧版原值 |
| 定时提醒 · 托盘状态    | 关闭主窗口（AX 窗口数为 0、进程留在托盘）后，日程提醒在预定分钟准点弹出横幅、播放声音并写入通知中心                                                                                                                                                                                                                                          |
| 定时提醒 · 完全退出    | `pkill` 完全退出应用后，已登记的日程提醒仍准点弹出横幅、播放声音并写入通知中心（由系统 `UNCalendarNotificationTrigger` 托管，无需应用常驻）                                                                                                                                                                                                  |
| 合盖休眠后的计时       | 13:14:00 开始计时 → 拔掉外接屏后合盖，`pmset -g log` 确认 13:15:07 进入 `Clamshell Sleep`、13:19:08 `FullWake`（睡眠约 4 分钟）。唤醒后界面仍显示“正在记录 · 13:14 开始”且秒表读数与墙上时钟一致（睡眠时长正确计入）；结束后磁盘仅 1 条记录（ID 不变，`05:14:00Z → 05:20:00Z`，6 分钟），无重复记录                                          |

测合盖休眠前须确认未处于“合盖模式”：**连接外接显示器且接通电源时合盖不会休眠**（`system_profiler SPDisplaysDataType` 与 `pmset -g batt` 可预先检查），需先断开外接屏；用 `sysctl kern.sleeptime kern.waketime` 与 `pmset -g log` 核实确实发生过睡眠与唤醒。

### 系统小组件（WidgetKit）实测

用 `scripts/package-macos-widgets.py` 配合独立包名 `app.timeflow.desktop.qa`、URL scheme `lifelog-qa`、App Group `<TEAM_ID>.app.timeflow.desktop.qa.widgets` 与现有 Apple Development 证书构建隔离版 `LifeLog QA.app`（装入 `~/Applications`，工作区用 `TIMEFLOW_DIR=/tmp/widget-workspace` 隔离，不触碰日用数据），把 6 张卡片全部拖到桌面实测：

| 项目                       | 结果                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 6 张卡片数据展示           | 投入统计 1:30·工作、今日日程 16:00–17:00 进行中、今日习惯（中／小）喝水 0/8 杯、单个习惯 0/8 杯、随记全部与隔离工作区一致  |
| 卡片按钮 · 打卡与撤销      | 点「+ 1 杯」后卡片变 1/8 并出现「撤销」；点「撤销」后磁盘记录正确写入 `deletedAt` 墓碑；App Group 收件箱与回执文件自动清理 |
| 卡片链接 · 补记            | 点投入卡片「补记」正确唤起宿主并打开补记窗口                                                                               |
| 主程序完全退出后点卡片按钮 | 宿主被后台拉起，**无可见窗口**（AX 无进程窗口），打卡记录真实写入工作区，卡片刷新为 1/8 并出现「撤销」                     |

本轮发现并修复：**主程序退出后点小组件按钮会弹出主窗口且写入失败**。根因是 macOS App Sandbox 会静默丢弃 `NSWorkspace.openApplication` 的 `arguments` 和 `environment`（非沙盒进程实测两者均可正常传递），导致 `--widget-background` 与 `TIMEFLOW_DIR` 全部丢失，宿主以可见窗口打开默认工作区并返回「工作区已变化」。改为：宿主发布快照时把工作区路径一并写入 App Group；启动时若发现收件箱中有 20 秒内的新请求，即判定为小组件后台唤醒，自动隐藏窗口并打开对应工作区；同时忽略后台启动后 5 秒内系统自动补发的 `Reopen` 事件（之后的 Dock 点击仍正常显示窗口）。

已知待改进：卡片内按钮在无障碍树中均显示为笼统的「按钮」，缺少 `accessibilityLabel`，后续应补齐。

## 仍需人工或特定环境

- macOS 小组件扩展编译与签名：需要完整 Xcode（`xcodebuild`）、Apple 开发者证书与对应 Team ID 的 App Group；仅装 Command Line Tools 的机器无法构建。

## 其他平台

Web 端测试与部署见 [Web 端测试与部署手册](WEB-TESTING.zh-CN.md)；HarmonyOS 真机测试方法与验收结果见 [HarmonyOS 真机测试记录](HARMONYOS-TESTING.zh-CN.md)。
