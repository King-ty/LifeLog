# iOS 模拟器测试手册

> 当前计时保留真实起止。短计时可继续、保留实际时长或放弃。下方早期记录里的整分钟对齐和补足一分钟只适用于当时版本。现行组件验收见[卡片机制](WIDGETS.zh-CN.md)。

iOS 端不提供公开安装包，也不做真机自动化验收；日常回归以 iOS 模拟器为主，验证 WKWebView 宿主、原生存储、Keychain 与小组件扩展打包。共享逻辑见 [Web 端测试手册](WEB-TESTING.zh-CN.md)。

## 按天存储和跨端回归

按[设备验收计划](DEVICE-ACCEPTANCE-PLAN.zh-CN.md)生成 D0，在名称以 `LifeLog QA` 开头、未登录个人账号的一次性模拟器中安装**本次提交构建**的应用。独立 XCUITest 工程只构建测试包，复用旧应用会测到旧的备份格式。

1. **BAK-01 至 04**　按下方独立 XCUITest 步骤选取 D0，检查导出后恢复、离线提示和导出的原数据。直接恢复、取消保存、错误输入与重新打开后逐条核对需要另测。
2. **DAY-01 至 03**　核对上海跨午夜分段，修改补记起点跨过 UTC 午夜，终止应用并重开。检查原日其余 4 条及新日的同一 ID。离线启停及删除后复测 ZIP 往返。可在测试 App Group 内只读核对日文件。
3. **SYN-09、AGT-04**　桌面 CLI 写入后通过专用分支同步到手机。手机修改时间再回传，核对 ID、时长和同日合并／冲突。另测小组件启停与应用重开的一致性。模拟器和真机分别记结果。

## 环境要求

`npm run mobile:doctor -- --target ios` 会逐项检查依赖，全部通过才能构建：

- 完整版 Xcode（不是 Command Line Tools），并用 `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` 指向它。
- **与 Xcode SDK 同版本的 iOS 模拟器运行时**。Tauri 的构建脚本要求两者严格一致，例如 Xcode 27.3 配 iOS 27.0 运行时会直接报 `Xcode Simulator SDK 27.3 is not installed`。缺运行时时执行：
  ```bash
  DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer \
    xcodebuild -downloadPlatform iOS
  ```
  运行时约 9 GB，下载中可能长时间停在某一百分比，属正常现象。
- XcodeGen、Ruby 3.4 + CocoaPods（建议用 mise 装在用户目录，不动系统 Ruby）。

## 构建与无界面运行

```bash
export PATH="/opt/homebrew/bin:$HOME/.local/bin:$HOME/.local/share/mise/installs/ruby/3.4/bin:$HOME/.cargo/bin:$PATH"
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer

npm run ios:prepare                                   # 生成 Xcode 工程
npm run ios:build -- --debug --target aarch64-sim --ci
```

产物位于 `src-tauri/gen/apple/build/arm64-sim/LifeLog.app`。不打开 Simulator.app 也能安装、启动、截图，不影响宿主机前台工作：

```bash
U="填入专用模拟器的 UDID"
xcrun simctl boot "$U"
xcrun simctl bootstatus "$U" -b
xcrun simctl install "$U" src-tauri/gen/apple/build/arm64-sim/LifeLog.app
xcrun simctl launch "$U" app.timeflow.mobile
xcrun simctl io "$U" screenshot /tmp/ios.png
```

## 自动化冒烟

`scripts/smoke-ios.mjs` 会向调试版模拟器包注入 `src-tauri/ios-smoke.js`，分 `start`／`resume`／`verify` 三个阶段真实启动 App 并重启，覆盖 WKWebView 渲染、原生存储、Keychain 读写与清理、同一计时跨重启后仍在 UTC 开始日文件中、短计时保留实际时长、首页日期控件边界和原生同步锁。

要求：包必须是 **debug 模拟器构建**（冒烟代码受 `#[cfg(all(target_os = "ios", target_abi = "sim", debug_assertions))]` 控制），且必须使用**名称以 `LifeLog QA` 开头的专用模拟器**，避免污染日常数据：

```bash
U=$(xcrun simctl create "LifeLog QA iOS 27.3" "iPhone 17" com.apple.CoreSimulator.SimRuntime.iOS-27-3)
xcrun simctl boot "$U" && xcrun simctl bootstatus "$U" -b
node scripts/smoke-ios.mjs "$U" src-tauri/gen/apple/build/arm64-sim/LifeLog.app /tmp/ios-smoke-report
```

此脚本在空白工作区执行，也会检查原生快照接口。图形端的 ZIP 选择和恢复由下方独立 XCUITest 覆盖。

改动停止计时等交互流程后，记得同步更新 `src-tauri/ios-smoke.js` 与 `src-tauri/desktop-smoke.js`，否则冒烟会卡在旧交互上超时。

## 用独立 XCUITest 工程复测

模拟器界面的点击、滑动、长按都可以用 **XCUITest** 完成，它通过辅助功能接口驱动模拟器进程，**完全不移动宿主机鼠标指针**，适合在宿主机有人使用时跑验收。

关键是**不要**把 UI 测试 target 挂进 Tauri 生成的 Xcode 工程：`Build Rust Code` 脚本阶段依赖 `tauri ios build` 运行期间才有的本地选项服务，单独 `xcodebuild test` 会失败。改为在仓库 `native/ios-uitests/` 维护一个**独立的 UI 测试包**，不依赖 App target，直接用 `XCUIApplication(bundleIdentifier: "app.timeflow.mobile")` 驱动模拟器里已安装的 App，几秒即可编完：

```bash
node scripts/ios-uitest.mjs "$U"                    # 构建并运行，默认跳过覆盖工作区的导入测试
node scripts/ios-uitest.mjs "$U" --without-building # 复用上次构建，断网时也能跑
node scripts/ios-uitest.mjs "$U" --only testFiveTabsRender
```

现有用例：`testFiveTabsRender`（五标签页渲染）、`testCreateTimerRecord`（真实 UI 创建计时记录，可配合断网测离线补传，备注文案由 `LIFELOG_UITEST_NOTE` 覆盖）、`testTimerSurvivesBackgroundSuspension`（切后台 70 秒后计时不冻结）、`testImportBackupFromFiles`（从「文件」导入备份，**会覆盖工作区**，只在一次性 QA 模拟器上用 `--only` 单独跑）。

仅在中文的专用 QA 模拟器上运行导入测试。把 `D0.zip` 复制到「我的 iPhone」根目录并命名为 `LifeLog-UI-QA.zip`。先在应用内另建一条易辨认的合成记录。确保没有其他同名样本。运行 `node scripts/ios-uitest.mjs "$U" --only testImportBackupFromFiles`，测试会选择样本并点击「导出备份并恢复」。在结果附件中查看恢复预览与离线提示。另行打开导出的 ZIP 核对原记录，重启后核对 D0 的 4 条和离线状态。

SpringBoard 交互要点：用 `XCUIApplication(bundleIdentifier: "com.apple.springboard")` 操作主屏；长按空白处进入编辑模式后点「编辑 → 添加小组件」；小组件内容运行在扩展进程中，按 Home 返回后需等页面稳定再查找按钮（必要时跨页滑动查找）。

**离线与恢复**可用 [Web 测试中的模拟远端](WEB-TESTING.zh-CN.md) 验证断网、重新联网和补传。iOS 状态栏图标不能模拟真实断网。模拟器离线备份测试使用未连接同步仓库的独立应用容器。不要为了测试切断宿主机的网络。

### 预置合成数据

在全新、未配置个人账号的专用模拟器里创建工作区。通过 `xcrun simctl get_app_container "$U" app.timeflow.mobile groups` 查询 `group.app.timeflow.mobile`。写入合成场景前先停止该模拟器里的应用，核实路径属于本次模拟器，且工作区未连接远端。不要覆盖现有工作区，也不要用关闭自动同步代替隔离。工作区通过应用的备份接口导入，恢复前比较差异，恢复后核对条数和离线状态。

## 2026-12-31 模拟器复测

使用以 `6b3016e` 为基线的调试包和本轮测试脚本。三阶段冒烟、五个标签页、短计时保留、后台挂起 70 秒后结束计时和从系统「文件」恢复 ZIP 均通过。

先保留 1 条合成计时，再通过「导出备份并恢复」载入 D0。读回导出的 ZIP，原计时各字段一致。应用提示已离线，`entries/2026/09/18.json` 的 4 条记录与样本逐字段一致。重开后新增的两条测试记录保存在另一个 UTC 日文件中。此处仅报告模拟器结果，未在实体 iPhone 上运行。

## 验收记录（2026-12-26，iPhone 17 / iOS 27.3）

> 以下记录保留当时版本的备份格式、按钮名称和性能结果。当前图形端按本文开头的 ZIP 流程复测。

| 检查项           | 结果 | 说明                                                                                                                                                                                          |
| ---------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 构建与安装       | 通过 | `arm64-sim` 包一次构建成功，`simctl install` 正常                                                                                                                                             |
| 启动与首页渲染   | 通过 | 记录／计划／随记／统计／更多五个标签、计时卡片、时间轴、未记录时段正常                                                                                                                        |
| 原生存储初始化   | 通过 | App Group `group.app.timeflow.mobile` 内生成 `workspace/`（4 个默认分类、`manifest.json`、`state.json`）                                                                                      |
| 小组件扩展       | 通过 | `LifeLogWidgets.appex` 内嵌、`lifelog://` Scheme 注册、主程序发布快照；系统图库可见 6 张卡片，已添加到主屏并验证开始／结束计时                                                                |
| 自动化冒烟       | 通过 | `start`／`resume`／`verify` 三阶段全部通过                                                                                                                                                    |
| 五标签页走查     | 通过 | 冒烟 `verify` 阶段依次切换计划／随记／统计／更多／记录，校验 `aria-current` 切换、主区域渲染与无横向溢出                                                                                      |
| 本机备份闭环     | 通过 | 冒烟调用原生 `backups_create` → `backups_list` → `backups_read`，备份可解析且包含已保存记录                                                                                                   |
| 分享到文件导出   | 通过 | 本机历史备份点「导出」直接拉起「存储到文件」，保存后文件真实落在「我的 iPhone」（2,895 字节合法 `timeflow-backup` v1）                                                                        |
| 小组件上屏与交互 | 通过 | 主屏卡片点「开始计时」→ 按钮变为「结束计时」（不打开 App）；再点结束 → 自动补足到 1 分钟，卡片刷新为 `0:01 投入 · 未分类`                                                                     |
| 通知权限与投递   | 通过 | 系统弹窗「"LifeLog" 想给你发送通知」授权后显示「已开启」，测试通知真实进入通知中心                                                                                                            |
| GitHub 同步      | 通过 | 与测试仓库完成真实双向同步：下行拉到 Android／鸿蒙／Windows 的记录与习惯（`baselineHead` 与远端一致），上行推送本机补记并在远端核对 `createdOnDeviceId`；杀进程重启后凭据与「已同步」状态保持 |
| 真机与分发签名   | 未测 | 按当前策略不做真机验收，待用户反馈；免费 Apple ID 仅能自签 3 个 App 且 7 天过期，不能用于公开分发                                                                                             |

### 补充验收（2026-12-27，v0.3.2）

| 检查项               | 结果 | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 双端真实冲突与收敛   | 通过 | 与 Windows 虚拟机对同一条记录制造离线／在线双改，Windows 侧解决为「保留本机版本」后推送；iOS 重启应用后自动拉到结果，两端 `conflicts: 0`、`baselineHead` 一致                                                                                                                                                                                                                                                                               |
| 定时提醒到点触发     | 通过 | CLI 排定 2 分钟后的日程 → 提醒中心显示「即将提醒 1」→ `simctl terminate` 终止应用 → 到点系统通知中心准时出现（标题与计划时间正确）                                                                                                                                                                                                                                                                                                          |
| 1 万条数据加载与响应 | 通过 | 直接向 App Group 工作区写入 1 万条合成记录（跨 2026-06～2026-12，共 39 MB 目录）后冷启动：正常进入首页、无白屏无报错、无误报「工作区正在写入」。**debug 模拟器包冷启动约 29 秒**（22 条记录基线 6.7 秒，即 1 万条额外约 22.6 秒）；读取路径为 O(n) 全量扫描＋序列化＋SHA-256，无算法瓶颈，偏慢来自未优化 debug 构建与模拟器文件系统开销（对照：Windows release 构建同样 1 万条首屏约 1.9 秒）。测后已从备份还原工作区                       |
| 真离线与自动补传     | 通过 | 短暂关闭宿主机 Wi-Fi 并用 `curl` 确认外网不可达 → 用 XCUITest 在界面内开始／结束计时并「补足到 1 分钟」生成记录 → 恢复联网后**立刻**查远端仍为 404 → **8 秒内自动补传成功**（未手动点同步），`conflicts: 0`、`baselineHead` 前进                                                                                                                                                                                                            |
| 其余小组件上屏与交互 | 通过 | 用 XCUITest 走完主屏编辑模式 →「添加小组件」→ 搜索 `LifeLog`：图库 6 页（统计与记录／日程／随记／今日习惯小＋中／单个习惯）中文名称与描述全部正确且预览渲染真实同步数据；把日程、随记、今日习惯、单个习惯添加到主屏后均在屏正常渲染。交互验证：「今日习惯 → 打卡」真实写入 `habit-logs`（3→4 条）且卡片刷新为 `1/2`、按钮变「已打卡」并出现「撤销」；「随记 → 写一条」唤起快捷记录页并聚焦随手记输入框；「日程 → 新建待办」直达新建待办表单 |
| 切后台挂起后计时     | 通过 | XCUITest 开始计时后按 Home 切后台 70 秒再 `activate()` 回前台：计时状态保留、未冻结，直接结束**不弹**「记录时间太短」，落盘为 2 分钟记录。iOS 锁屏与切后台走同一套应用挂起生命周期；实体锁屏按键仍待真机确认（`XCUIDevice.Button` 无 `.lock`，`simctl` 也无锁屏命令）                                                                                                                                                                       |
| 从备份文件导入恢复   | 通过 | 更多 →「同步与数据」→「导入备份」拉起系统文档选择器，从「我的 iPhone」选中此前导出的 1 条记录备份 →「备份并继续」→ 系统保存面板存出安全备份 `lifelog-real-before-import.json` → 工作区由 25 条精确还原为备份中的 1 条，且导入后自动断开同步（`linkedRemote: null`），不会误推远端。测后已从备份还原工作区                                                                                                                                   |
| 点击通知唤起提醒中心 | 受限 | 定时通知本身多次准时投递；代码链路完整（`TimeFlowPlugin.didReceive` 置 `openRequested` 并发 `timeflow-open-reminders`，前端在挂载／`pageshow`／事件三处调用 `takeOpen` 打开提醒中心）。但 iOS 27 模拟器的通知中心由独立远程进程渲染（辅助功能日志持续报 `kAXErrorServerNotFound`），XCUITest 合成的点击落在正确坐标上也不触发系统默认打开动作，故**点击唤起需真机确认**                                                                     |

### 本次发现并修复的问题

1. **`src-tauri/ios-smoke.js` 漏改短计时弹窗**：「不足 1 分钟弹窗」上线后，脚本点击「结束计时」仍直接等待记录保存，实际弹出的是「记录时间太短」对话框，导致 `resume` 阶段超时失败。已补上与 `desktop-smoke.js` 一致的「补足到 1 分钟」处理，并兼容已满 1 分钟直接结束的情况。
2. **WebKit 下分类下拉文字被截断**：iPhone 宽度下首页计时卡片的分类下拉把「未分类」显示成「未…」（Chromium 正常）。用 Playwright WebKit 复现并定位：`SelectTrigger` 给 `[data-slot=select-value]` 同时加了 `display: flex` 和 `-webkit-line-clamp: 1`，WebKit 会把内部 `.picker-option` 压到内容宽度以下。修复为 `app/globals.css` 的 `.picker-option` 增加 `flex: 1`，并在 `tests/e2e/i18n-mobile.spec.ts` 补了不截断断言（已做反向验证：还原修复后 WebKit 用例失败）。该修复同样惠及 macOS 与 iOS 的 WKWebView 宿主。

## 用 DeviceHub 操作系统界面

Xcode 27 起原来的 `Simulator.app` 已由 `/Applications/Xcode.app/Contents/Applications/DeviceHub.app` 取代（旧路径不存在）。需要验证系统级界面（通知授权弹窗、存储到文件、小组件上屏）时：

1. 打开 DeviceHub，在左侧设备列表双击目标模拟器，出现独立设备窗口。
2. 用 `xcrun simctl io <UDID> screenshot` 取设备画面（1206×2622 像素），按窗口几何把设备像素换算成 Mac 屏幕坐标后用 CoreGraphics 事件点击／长按／拖拽。注意 DeviceHub 窗口被缩放或收起侧边栏后偏移量会变，点击前先读取一次窗口 `position`/`size`。
3. 常用系统动作可直接走菜单，比模拟手势稳定：`Controls → Home` 回主屏；搜索框输入可用 `System Events` 的 `keystroke` 直接打字。
4. 下拉通知中心要从屏幕左上角（时钟位置）慢速拖拽，速度太快不会触发。

### 本轮发现并修复的问题（第二批）

3. **iOS 应用图标未生效**：主屏、通知中心与小组件图库中均显示白色网格占位图。根因是生成的 Xcode 工程缺少 `ASSETCATALOG_COMPILER_APPICON_NAME`，`actool` 只编译资产目录却不生成 `CFBundleIcons`。已在 `scripts/ios-project.mjs` 中补上该设置，产物现包含 `Assets.car`、`AppIcon60x60@2x.png` 与 `CFBundleIcons`。
4. **小组件图库名称与描述未本地化**：中文系统下选择页显示英文 `Statistics & record`。有两个叠加原因：一是 `scripts/ios-widgets-project.mjs` 把 `.lproj` 目录当普通源文件引用，XcodeGen 未生成变体组，导致 iOS 扩展包里根本没有 `Localizable.strings`；二是 Swift 侧用运行时 `Locale.current` 拼普通 `String`，系统图库解析不到。已改为直接引用 `Localizable.strings` 文件，并把 5 张卡片的名称与描述改为 `LocalizedStringResource`（带 `defaultValue` 兜底），中英文词条写入共用的 `native/macos-widgets/*.lproj/Localizable.strings`。iOS 扩展包已确认含中英文 `.lproj`，共用源码的 macOS 小组件同步重新编译通过。

### 在模拟器里填写表单的可靠做法

- **用共享剪贴板粘贴，不要逐字键入**：DeviceHub 菜单 `Edit → Use Shared Clipboard` 开启后，Mac 上 `pbcopy` 再点 `Edit → Send Clipboard`，随后在输入框按 `Cmd+V`。逐字 `keystroke` 会被模拟器里的中文输入法候选栏吞键或打乱焦点。
- **点击坐标按 DeviceHub 窗口截图量，不要按 `simctl` 截图换算**：两者在窗口缩放后容易偏差；点击前先截一次窗口确认目标像素，再除以 2 加上窗口 `position`。
- **每次点击输入框后页面会因键盘弹出而上滚**，不要连续盲点两次。
