# macOS 本机测试记录与方法

记录 2026-12-24 在 Apple Silicon（macOS 27）上对 release 版 `LifeLog.app` 的测试方法、踩过的坑和结果，供后续回归复用。所有测试都在隔离的合成工作区进行，不触碰日用数据。

## 原则

- 始终用 `TIMEFLOW_DIR=<隔离目录>` 指向临时工作区（release 与 debug 都生效），路径含中文以覆盖编码问题。
- 机器上若已有日常使用的 LifeLog 实例在运行，先把测试 `.app` 复制到 `/tmp`，改 `CFBundleExecutable` 与 `CFBundleName` 为唯一名称（例如 `lifelog-e2e`）后重新本地签名 `codesign --force --deep --sign -`。两个同名进程会让 `System Events` 按名称解析时串台到日用实例。
- 测剪贴板（Cmd+C／Cmd+V）前用 AppleScript `set saved to the clipboard` 备份，`try … on error` 两条路径都恢复。
- 发送全局键盘事件前必须确认测试进程 `frontmost` 为真，否则按键会落入用户当前前台应用。
- 不抢占用户鼠标。优先使用辅助功能（AX）接口点击与读取；macOS 26+ 的状态栏菜单无法在不移动光标的前提下程序化点开（见下）。

## 自动化命令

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

## 真实 GUI 测试方法（无屏幕录制权限时）

Kimi Code 有“辅助功能”权限但没有“屏幕录制”权限，因此无法截图，改用 JXA（`osascript -l JavaScript`）遍历 AX 树完成接近人工的操作：

- **读取界面**：WKWebView 内容位于 `window → group → group → scroll area` 之下，递归读取 `AXButton`、`AXStaticText`、`AXTextField`、`AXTextArea`、`AXDisclosureTriangle` 的名称与值。界面重绘瞬间 AX 查询可能偶发取空，读取断言需重试。
- **点击**：`se.click(element)` 不要求窗口在前台。
- **键盘**：`open -a <app>` 切到前台后再 `se.keystroke`。系统处于中文输入法时字母会进拼音候选，用数字验证键盘通路，用 Cmd+A／Cmd+C／Cmd+V 验证编辑菜单。
- **窗口可见性**：JXA 对 `CGWindowListCopyWindowInfo` 返回的 CFArray 桥接不可靠；改用 Python `ctypes` 调 CoreGraphics／CoreFoundation 并 `CFPropertyListCreateData` 序列化为 plist 解析。`option=0` 含离屏窗口，`option=1` 仅屏幕上可见窗口，可据此验证 `--widget-background` 无窗启动。
- **菜单栏图标**：macOS 26+ 状态栏改由 `MenuBarAgent` 托管，应用自身不再有 `menu bar 2`，每个图标也不是独立 CGWindow。在 `MenuBarAgent` 的 AX 树中按 `help == "LifeLog · 时间记录与生活档案"` 可确认图标存在与坐标；主屏图标较多时新图标会被系统收进“显示隐藏菜单栏项目”。`AXPress` 与 `CGEventPostToPid`（发给 `MenuBarAgent` 或本应用）都无法展开菜单，只能全局点击或人工确认。
- **系统通知**：提醒中心 → 提醒设置 → “开启”会弹出系统授权框（需人工确认）。送达用系统日志确认：
  `log show --last 60s --predicate '(process == "NotificationCenter" OR process == "usernoted") AND eventMessage CONTAINS "app.timeflow.desktop"'`，关注 `Presenting … as banner`、`Playing notification sound`、`Adding notification to storage`。

## 踩过的坑

| 现象                                   | 原因                                                                        | 处理                                                |
| -------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------- |
| `cargo build` 后冒烟超时、窗口空白     | 直接 `cargo build` 在 debug 下连接 `devUrl`（127.0.0.1:1420）               | 改用 `npx tauri build --debug --no-bundle` 嵌入前端 |
| 本地 `npm run test:e2e` 全部停在启动页 | 上次运行残留的 `vite preview` 占用 4173，`reuseExistingServer` 复用了旧构建 | `lsof -ti :4173 \| xargs kill` 后重跑               |
| 读取到日用实例的窗口与托盘             | 两个可执行文件同名为 `timeflow-desktop`，AX 按名串台                        | 测试副本改 `CFBundleExecutable`                     |
| 打字时字母变成中文词                   | 系统中文输入法拦截字母与空格                                                | 用数字测键盘通路，不修改用户输入法                  |

## 2026-12-24 验证结果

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

## 仍需人工或特定环境

- 菜单栏托盘菜单点击（图标较多时需先点“显示隐藏菜单栏项目”）。
- 真实合盖休眠后的计时状态（代码已有 `NSWorkspaceDidWakeNotification` 与 30 秒兜底自检）。
- macOS 小组件扩展编译：需要完整 Xcode（`xcodebuild`）及 Apple 开发者签名与 App Group；仅装 Command Line Tools 的机器无法构建。

## 附：HarmonyOS 真机测试（2026-12-24，Pura 70 / HarmonyOS 7.0）

本机已具备：DevEco Studio 26.0.0、HarmonyOS SDK（API 26）、`hdc`（`DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc`）、`hvigorw`、`ohpm`，`npm run mobile:doctor -- --target harmonyos` 通过。

### 签名与安装

1. 手机开启“开发者选项 → USB 调试”并授权本机，`hdc list targets` 确认设备；启动应用前手机须处于解锁状态（开发者模式下无法自动解锁）。
2. 执行 `npm run harmony:prepare` 生成前端与卡片资源，把 `harmonyos/` 复制到 `/tmp` 临时工程（排除 `build/`、`oh_modules/`、`.hvigor/`）。
3. 在 DevEco Studio 中打开临时工程 → 文件 → 项目结构 → 签名配置 → 勾选“自动生成签名文件”并登录华为账号。DevEco 的 Swing 界面不暴露给辅助功能，需屏幕录制权限截图配合点击；点击前先对目标窗口执行 `AXRaise`，否则点击会落到遮挡它的窗口上。
4. DevEco 只写入 `signingConfigs`，需在临时工程 `build-profile.json5` 的 `products[0]` 补上 `"signingConfig": "default"`，再命令行构建：`DEVECO_SDK_HOME=<DevEco-Studio.app>/Contents/sdk hvigorw --mode module -p product=default -p buildMode=debug assembleHap --no-daemon`。
5. 同一证书可 `hdc install -r <signed.hap>` 覆盖安装并保留数据；更换证书须先 `hdc uninstall`（会清空数据）。勿提交任何证书、私钥、profile 或设备标识。

### 真机自动化方法

- `uitest dumpLayout -p …` 导出 UI 树，ArkWeb 内的按钮、输入框、文字均带类型与坐标，可按文字定位后 `uitest uiInput click x y`。
- `uitest uiInput inputText x y 文本` 通过剪贴板注入：须先 `click` 聚焦弹出键盘再注入，否则会丢失。
- `snapshot_display -f …` 截图后 `hdc file recv` 拉回本地查看；`aa force-stop` 后重新 `aa start` 验证持久化。
- 抓日志用 `hilog -x -z N`（不加 `-x` 会阻塞）。

### 验证结果

| 项目             | 结果                                                                      |
| ---------------- | ------------------------------------------------------------------------- |
| 安装与首屏       | `versionCode 46` 安装启动正常，移动端布局、底部导航、安全区无溢出         |
| 计时核心         | 开始／秒表走动／不足 1 分钟弹窗三选项／继续／补足到 1 分钟／放弃均通过    |
| 移动端补足后编辑 | 补足到 1 分钟且描述为空时自动打开“编辑记录”（设计行为），中文输入保存正常 |
| 补记             | 默认时间紧接上一段之后，保存成功，统计页合计正确                          |
| 导航与随记       | 计划／随记／统计／更多渲染正常；键盘弹出布局正常；随记保存并列出          |
| 搜索与持久化     | 全局搜索命中；强制停止重启后记录与随记均保留；应用错误日志 0 条           |
| 系统通知         | 授权弹窗正常；修复槽位后即时测试通知进入通知中心并显示状态栏图标          |

本轮发现并修复：鸿蒙提醒误用静默渠道 `CONTENT_INFORMATION`，改为 `SERVICE_INFORMATION`（PR #46）。

已知平台限制：后台代理提醒 `publishReminder` 返回 `1700002`——华为对未通过管控的应用限制后台代理提醒（debug profile 的 `acls` 为空），需在 AppGallery Connect 申请相应权益后签发带 ACL 的 profile；应用已如实提示失败，无假成功。桌面服务卡片需用户在桌面长按添加，未自动化。
