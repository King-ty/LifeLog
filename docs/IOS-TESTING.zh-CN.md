# iOS 模拟器测试手册

iOS 端不提供公开安装包，也不做真机自动化验收；日常回归以 iOS 模拟器为主，验证 WKWebView 宿主、原生存储、Keychain 与小组件扩展打包。共享逻辑见 [Web 端测试手册](WEB-TESTING.zh-CN.md)。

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
U=<模拟器 UDID>
xcrun simctl boot "$U"
xcrun simctl bootstatus "$U" -b
xcrun simctl install "$U" src-tauri/gen/apple/build/arm64-sim/LifeLog.app
xcrun simctl launch "$U" app.timeflow.mobile
xcrun simctl io "$U" screenshot /tmp/ios.png
```

## 自动化冒烟

`scripts/smoke-ios.mjs` 会向调试版模拟器包注入 `src-tauri/ios-smoke.js`，分 `start`／`resume`／`verify` 三个阶段真实启动 App 并重启，覆盖 WKWebView 渲染、原生存储、Keychain 读写与清理、计时跨重启持久化、短计时补足、首页日期控件边界和原生同步锁。

要求：包必须是 **debug 模拟器构建**（冒烟代码受 `#[cfg(all(target_os = "ios", target_abi = "sim", debug_assertions))]` 控制），且必须使用**名称以 `LifeLog QA` 开头的专用模拟器**，避免污染日常数据：

```bash
U=$(xcrun simctl create "LifeLog QA iOS 27.3" "iPhone 17" com.apple.CoreSimulator.SimRuntime.iOS-27-3)
xcrun simctl boot "$U" && xcrun simctl bootstatus "$U" -b
node scripts/smoke-ios.mjs "$U" src-tauri/gen/apple/build/arm64-sim/LifeLog.app /tmp/ios-smoke-report
```

改动停止计时等交互流程后，记得同步更新 `src-tauri/ios-smoke.js` 与 `src-tauri/desktop-smoke.js`，否则冒烟会卡在旧交互上超时。

## 验收记录（2026-12-26，iPhone 17 / iOS 27.3）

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
