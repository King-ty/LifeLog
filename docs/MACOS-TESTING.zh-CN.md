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

- `uitest dumpLayout -p …` 导出 UI 树，ArkWeb 内的按钮、输入框、文字均带类型与坐标，可按文字定位后 `uitest uiInput click x y`。系统弹窗（文件选择器、权限框、控制中心）在应用的 `Web` 子树之外，读取时需遍历整棵树。
- `uitest uiInput inputText x y 文本` 通过剪贴板注入：须先 `click` 聚焦并等待约 2.5 秒让键盘完全弹出再注入，否则会丢失；只遍历 `Web` 子树可避免把系统剪贴板提示条误判为应用内容。
- 点击滚动页面中的按钮前，须等惯性滚动停止，并确认目标完整露出在底部导航上方（本机约 `y2 < 2360`），否则点击会落到底部导航上。
- 日期滚轮选择器可用慢速拖动步进：`uitest uiInput drag <列x> 2031 <列x> <1909|2153> 550` 约前进／后退一格，存在吸附惯性，需读回选中行校验。
- `snapshot_display -f …` 截图后 `hdc file recv` 拉回本地查看；`aa force-stop` 后重新 `aa start` 验证持久化；控制中心从右上角下滑（`swipe 1100 20 1100 1000`）可切换飞行模式，USB 调试不受影响。
- 抓日志用 `hilog -x` 再管道 `tail`／`grep`；`-x` 与 `-z` 不能同时使用（报 `CODE: -31` 且无输出），不加 `-x` 会阻塞。手机自动锁屏会阻断 `aa start` 与点击，长测试前建议调长休眠时间。

### 验证结果

| 项目             | 结果                                                                                                                                                                                                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 安装与首屏       | `versionCode 46` 安装启动正常，移动端布局、底部导航、安全区无溢出                                                                                                                                                                                                |
| 计时核心         | 开始／秒表走动／不足 1 分钟弹窗三选项／继续／补足到 1 分钟／放弃均通过                                                                                                                                                                                           |
| 移动端补足后编辑 | 补足到 1 分钟且描述为空时自动打开“编辑记录”（设计行为），中文输入保存正常                                                                                                                                                                                        |
| 计划四分区       | 待办新建与完成、日程新建与日／周／月视图、长期任务新建、习惯新建与打卡（0→1 次）及首页联动均通过                                                                                                                                                                 |
| 分类／统计／随记 | 新建分类（选色）并在记录中可选；统计六视图切换正常；随记保存、键盘布局正常                                                                                                                                                                                       |
| 记录整理         | 拆分（4→5）与撤销（5→4）、批量整理、合并异类记录被正确拒绝、删除进回收站与恢复均通过                                                                                                                                                                             |
| 语言与示例       | 中英文切换正常；进入／退出示例数据隔离正确，退出后示例提醒清空、真实数据完好                                                                                                                                                                                     |
| D0 精确核对      | 导入 `scripts/prepare-device-acceptance.mjs` 生成的 D0：3 小时投入、4 条记录、2 小时 45 分钟覆盖；分类工作 1 小时／休息 1 小时／学习 30 分钟／生活 30 分钟，与预期完全一致                                                                                       |
| 损坏备份拒绝     | 截断 JSON、结构错误、非法 UTF-8 三个样本均被拒绝，记录数不变                                                                                                                                                                                                     |
| 备份与恢复链     | 导入前保护备份经系统选择器保存并校验（含全部集合、不含令牌）；A→B→恢复 A（5→4 条）→自动留存恢复前备份→找回 B（4→5 条）通过                                                                                                                                       |
| 进程与后台       | 开始计时 → `aa force-stop` 确认进程结束 → 重启后同一计时与起点精确保留、无重复记录、随记持久化；退到后台再返回状态保持                                                                                                                                           |
| 网络与同步链路   | 合成无效令牌经鸿蒙网络桥请求 GitHub 返回 401，准确映射为“访问令牌无效或已过期，请更新令牌”                                                                                                                                                                       |
| 真机 Git 同步    | 使用专用私有测试仓库与仅限该仓库的 fine-grained 令牌：手机首次推送成功；Mac CLI 推送新记录 → 手机拉取合并两端记录齐全；`force-stop` 重启后凭据从 Asset Store 自动读回；连接令牌状态下导出的备份不含令牌值与 `token` 字段；并发编辑被拦截并提示“已在其他位置修改” |
| 桌面服务卡片     | 桌面添加卡片 → 点“开始计时”实时切换为“结束计时”且应用内确认计时开始 → 测试后移除卡片恢复桌面                                                                                                                                                                     |
| 系统通知         | 授权弹窗正常；修复槽位后即时测试通知进入通知中心并显示状态栏图标                                                                                                                                                                                                 |
| 后台代理提醒     | 使用含 `com.huawei.service.notification.agentreminder` 的调试 Profile 重签后，“1 分钟后测试提醒”注册成功（`VerifyCloudCapability success`），`aa force-stop` 强杀 App 后系统仍准点在通知中心弹出测试提醒                                                         |

本轮发现并修复：鸿蒙提醒误用静默渠道 `CONTENT_INFORMATION`，改为 `SERVICE_INFORMATION`（PR #46）；导入截断 JSON 时透出原生英文报错，改为本地化 `file.invalidJson` 提示（PR #48）。

### 后台代理提醒 `1700002` 排查结论

`ohos.permission.PUBLISH_AGENT_REMINDER` 在 SDK `PermissionDefinitions.json` 中为 `availableLevel: normal`、`provisionEnable: true`，**不在受限 ACL 列表**，而是由 Profile 内的 `app-services-capabilities["com.huawei.service.notification.agentreminder"]` 控制。DevEco 自动签名重建调试证书时，旧 Profile 因证书被删而失效，自动新建的 Profile 不含该能力，导致 `publishReminder` 返回 `1700002`。修复方式：确认「应用管理 → 开放能力管理 → 代理提醒」已审核通过后，在「开发者管理 → ID、证书和Profile → Profile」手动新建调试 Profile（选当前证书与设备），下载 `.p7b` 替换签名配置中的 `profile` 路径后重签安装。

已知限制与未自动化项：

- **真离线未复验**：华为手机开启飞行模式时默认保持 WLAN 连接，早先“飞行模式计时”实际未断网；需同时关闭 WLAN 与移动数据才是真离线。
- **同字段双端冲突的真机构造未稳定复现**：受息屏、系统保存框与编辑框内返回键等自动化干扰，未在真机完成；该逻辑由网页版 E2E（`tests/e2e/sync-conflicts.spec.ts` + 内存模拟远端）与 CLI 冲突测试覆盖。
