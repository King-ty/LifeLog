# iOS 测试手册

> 计时保留实际时长。短计时可继续、保留或放弃。组件验收见[卡片机制](../zh-CN/WIDGETS.md)。

iOS 端不提供公开安装包，也不做真机自动化验收；日常回归以 iOS 模拟器为主，验证 WKWebView 宿主、原生存储、Keychain 与小组件扩展打包。共享逻辑见 [Web 端测试手册](WEB.md)。

## 按天存储和跨端回归

按[设备验收计划](ACCEPTANCE.md)生成 D0，在名称以 `LifeLog QA` 开头、未登录个人账号的一次性模拟器中安装**本次提交构建**的应用。独立 XCUITest 工程只构建测试包，复用旧应用会测到旧的备份格式。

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

还要在全新模拟器上测一次首次启动。保留默认通知权限，让启动时的提醒同步与凭据读写同时进行。核对测试凭据能在首次启动时读回、重启后仍存在，清除后再次重启无法读到。若只在首次启动超时，先确认阻塞阶段，并区分等待 WebView、通知回调和 Keychain 调用。凭据读取、写入和清除共享一条串行队列，提醒调度使用另一条。不要通过预先授予通知权限或加长冒烟超时来判定修复通过。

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

**离线与恢复**可用 [Web 测试中的模拟远端](WEB.md) 验证断网、重新联网和补传。iOS 状态栏图标不能模拟真实断网。模拟器离线备份测试使用未连接同步仓库的独立应用容器。不要为了测试切断宿主机的网络。

### 预置合成数据

在全新、未配置个人账号的专用模拟器里创建工作区。通过 `xcrun simctl get_app_container "$U" app.timeflow.mobile groups` 查询 `group.app.timeflow.mobile`。写入合成场景前先停止该模拟器里的应用，核实路径属于本次模拟器，且工作区未连接远端。不要覆盖现有工作区，也不要用关闭自动同步代替隔离。工作区通过应用的备份接口导入，恢复前比较差异，恢复后核对条数和离线状态。

## 用 DeviceHub 操作系统界面

Xcode 27 起原来的 `Simulator.app` 已由 `/Applications/Xcode.app/Contents/Applications/DeviceHub.app` 取代（旧路径不存在）。需要验证系统级界面（通知授权弹窗、存储到文件、小组件上屏）时：

1. 打开 DeviceHub，在左侧设备列表双击目标模拟器，出现独立设备窗口。
2. 用 `xcrun simctl io <UDID> screenshot` 取设备画面（1206×2622 像素），按窗口几何把设备像素换算成 Mac 屏幕坐标后用 CoreGraphics 事件点击／长按／拖拽。注意 DeviceHub 窗口被缩放或收起侧边栏后偏移量会变，点击前先读取一次窗口 `position`/`size`。
3. 常用系统动作可直接走菜单，比模拟手势稳定：`Controls → Home` 回主屏；搜索框输入可用 `System Events` 的 `keystroke` 直接打字。
4. 下拉通知中心要从屏幕左上角（时钟位置）慢速拖拽，速度太快不会触发。

### 在模拟器里填写表单的可靠做法

- **用共享剪贴板粘贴，不要逐字键入**：DeviceHub 菜单 `Edit → Use Shared Clipboard` 开启后，Mac 上 `pbcopy` 再点 `Edit → Send Clipboard`，随后在输入框按 `Cmd+V`。逐字 `keystroke` 会被模拟器里的中文输入法候选栏吞键或打乱焦点。
- **点击坐标按 DeviceHub 窗口截图量，不要按 `simctl` 截图换算**：两者在窗口缩放后容易偏差；点击前先截一次窗口确认目标像素，再除以 2 加上窗口 `position`。
- **每次点击输入框后页面会因键盘弹出而上滚**，不要连续盲点两次。
