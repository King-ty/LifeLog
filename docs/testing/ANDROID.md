# Android 测试手册

> 计时保留实际时长。短计时可继续、保留或放弃。组件验收见[卡片机制](../zh-CN/WIDGETS.md)。

本文区分**模拟器**与**真机**结果。通知可见性、厂商后台与省电策略、系统文件选择器体验和真实性能以真机为准。

## 2027-01-01 回归

在干净的 API 36 ARM64 SDK 模拟器上，常规调试包完成冷启动、短计时保留与放弃、补记、随记、私有测试分支与 macOS CLI 双向同步。两端 4 条记录的全部字段一致，包含编辑和删除标记。原生缓存的对象包索引命中对端提交，进程重启后无需重新输令牌。应用的系统文件选择器从预览执行「导出备份并恢复」，保护性 ZIP 可读取，重启后仍离线，恢复的 4 条记录与导入文件逐字段一致。独立测试包的 22 项启动、凭据、文件、边距和提醒用例通过。测试数据为合成数据，以上均为模拟器结果。

## 按天存储和跨端回归

按[设备验收计划](ACCEPTANCE.md)生成 D0。用 `adb -s "$serial"` 明确选定一次性模拟器或专用测试设备。先通过系统文件选择器恢复 ZIP。

1. **DAY-01 至 03、BAK-01 至 04**　验证跨午夜的两段各 30 分钟。修改补记起点跨过 UTC 午夜后重启应用，核对 ID 与原日其他记录。在离线状态启停计时，再导出并恢复到另一空白实例。另测选择与保存中途取消、损坏文件和删除标记。
2. **系统入口**　从小组件启动计时，冷启动应用，核对同一计时，结束后刷新卡片。记录系统入口与应用内操作各自的结果。
3. **SYN-09、AGT-04**　桌面 CLI 通过专用分支同步阅读记录。手机修改后回传，按 ID 核对两天时长。另测同日不同记录合并和同一字段冲突。手机不读取电脑目录。

若 ARM64 模拟器在 OpenSSL 探测处退出，按[原生构建说明](../../native/README.md)复测并记录构建选项。便携调试构建、常规安装包和真机分开验收。

## 构建与安装

```bash
export ANDROID_HOME=~/Library/Android/sdk
export JAVA_HOME=$(/usr/libexec/java_home)
export PATH="$HOME/.cargo/bin:$PATH"

# 同时准备工程与小组件，使用 NDK 归档工具，调试包可用于模拟器和真机
npm run android:build -- --debug --apk
# 产物：src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

ARM64 SDK 模拟器使用常规调试包。部分 ranchu 镜像报告 SVE2 却无法执行启动探测指令，应用在加载原生库之前仅对这类模拟器启用通用 CPU 路径。手机继续自动探测。连续强制停止并冷启动三次，每次都要确认进程存活且记录页能交互。下文的仪器测试另覆盖主界面加载前的原生库初始化。

Android 随包的 OpenSSL 禁用了标准文件读写，原生 Git 从内存加载平台系统证书。用隔离私有分支往返一条合成记录，另一端编辑该记录，重启后核对两端的日文件、稳定 ID 和删除标记。还要核实最新提交已出现在应用私有 Git 对象库中，单看“已同步”可能只验证了 API 回退。不要在设备日志里输出访问令牌、远端配置或完整路径。

**AGP 9 注意事项**：Tauri 2.12 生成的工程使用 AGP 9.x，默认启用新 DSL（`android.newDsl=true`）。`native/android/build.gradle.kts` 必须使用 `extensions.configure<LibraryExtension>` 而不是旧版 `android { sourceSets... }`，且任务闭包不能捕获脚本级引用（Gradle 9 配置缓存限制）。

## 模拟器自动化方法

```bash
# 启动并等待开机
$ANDROID_HOME/emulator/emulator -avd <AVD_NAME> -no-snapshot-save -no-boot-anim &
$ANDROID_HOME/platform-tools/adb shell getprop sys.boot_completed
```

### 隔离的卡片测试

只使用新建的 SDK 模拟器。先按上节编好目标架构的 debug APK，保留 Rust 库。下面的 [Gradle 初始化脚本](../../scripts/widget-emulator.gradle) 只为这次 debug 构建加上独立包名后缀。运行前令 `ANDROID_SERIAL` 指向该模拟器，确保未连接个人仓库，不使用 root。

```bash
set -e
serial="${ANDROID_SERIAL:?select a fresh SDK emulator}"
adb="$ANDROID_HOME/platform-tools/adb"
test "$("$adb" -s "$serial" shell getprop ro.kernel.qemu)" = 1
npm run android:prepare
(
  cd src-tauri/gen/android
  ./gradlew --no-configuration-cache --init-script ../../../scripts/widget-emulator.gradle \
    :app:assembleUniversalDebug :app:assembleUniversalDebugAndroidTest \
    -x :app:rustBuildUniversalDebug
)
out=src-tauri/gen/android/app/build/outputs/apk
"$adb" -s "$serial" install -t "$out/universal/debug/app-universal-debug.apk"
"$adb" -s "$serial" install -t "$out/androidTest/universal/debug/app-universal-debug-androidTest.apk"
runner=app.timeflow.mobile.habitwidgetqa65.test/androidx.test.runner.AndroidJUnitRunner
fixture=scripts/check-android-habit-widgets.mjs
"$adb" -s "$serial" shell am instrument -w -e class app.timeflow.mobile.NativeStartupTest "$runner"
```

两套用例各自从未写入数据的专用包开始。脚本会核对模拟器和包名，拒绝覆盖已存在的工作区。运行前不要先打开应用。只分享测试结果，保留设备输出和截图在本机。

**多计时和模板**用合成数据验证置顶、定向停止、过期按钮、并行启动和短计时。仪器测试报告应以 `OK` 结尾。

```bash
node --experimental-strip-types "$fixture" "$serial" seed-timers
"$adb" -s "$serial" shell am instrument -w -e class \
  app.timeflow.mobile.NativeWidgetTest,app.timeflow.mobile.TimerCardTest,app.timeflow.mobile.TimerBackgroundTest "$runner"
```

**习惯和快捷操作**在另一个干净的模拟器上完成上面的安装。`ready` 等到主应用发布三个习惯和完整操作后再退出。两个冷启动探针会分别等候一分钟以上，验证结束时刻、重复点击和旧操作。启动时应没有进行中的计时。

```bash
node --experimental-strip-types "$fixture" "$serial" seed
node --experimental-strip-types "$fixture" "$serial" ready
"$adb" -s "$serial" shell am instrument -w -e class app.timeflow.mobile.WidgetBackgroundTest "$runner"
node --experimental-strip-types "$fixture" "$serial"
node --experimental-strip-types scripts/check-android-widget.mjs "$serial"
```

### 用 CDP 驱动 WebView（推荐）

未启用无障碍服务时，Android WebView 不向 `uiautomator dump` 暴露子节点（只有 7 个空壳节点）。debug 包默认开启 WebView 远程调试，可直接用 CDP 读 DOM、点按钮、填表单：

```bash
PID=$(adb -s emulator-5554 shell pidof app.timeflow.mobile)
adb -s emulator-5554 forward tcp:9222 localabstract:webview_devtools_remote_$PID
```

然后 `import { connect, DOM } from './scripts/android-cdp.mjs'`。注意：Playwright 的 `connectOverCDP` 在 Android WebView 上会失败（不支持 `Browser.setDownloadBehavior`），因此使用这个轻量客户端。

### 系统文件选择器（SAF）

导入导出走系统 DocumentsUI，是原生界面，可用 `uiautomator dump` + `input tap` 驱动：

1. 用 `adb -s "$serial" push "$sample" /sdcard/Download/` 复制指定测试 ZIP，在「下载」中按完整文件名选取。
2. 按当前辅助功能树的文件名、按钮文字与位置操作。不要使用其他机型的固定坐标。
3. 在预览中选「导出备份并恢复」，然后从系统保存界面返回。核对取消提示、本机数据未改变、下载目录中未生成保护副本。
4. 在预览里选「重新比较」。确认差异和目标工作区后，重新选择「导出备份并恢复」并完成保存。逐项比较保护副本与原数据、恢复结果与输入文件。重启后再核对内容和离线状态。

## 踩过的坑

| 现象                                                      | 原因                                                        | 处理                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------ |
| `DefaultAndroidLibrarySourceSet_Decorated cannot be cast` | AGP 9 默认新 DSL，旧版 `android { sourceSets... }` 强转失败 | 改用 `extensions.configure<LibraryExtension>`                      |
| `cannot serialize Gradle script object references`        | Gradle 9 配置缓存禁止任务闭包引用脚本对象                   | 用 `layout.buildDirectory.file(...)` provider 并落到任务内局部变量 |
| `failed to read .tauri/cli-options-server.json`           | 单独跑 `gradlew` 时 Tauri rust 插件要求 CLI 在线            | 已编好 `.so` 时加 `-x :app:rustBuildUniversalDebug`                |
| `:app:connectedDebugAndroidTest` 报 ambiguous             | app 分 `arm`/`universal` 两个 flavor                        | 用 `:app:connectedUniversalDebugAndroidTest`                       |
| `WidgetBackgroundTest` 报 `Failed requirement`            | 测试内置安全护栏，只允许专用包名 `...habitwidgetqa65`       | 属预期拒绝，非缺陷                                                 |
| 跑完 instrumented 测试后应用消失                          | `connectedAndroidTest` 结束会卸载被测应用                   | 重新 `adb install`                                                 |
| `uiautomator dump` 只有 7 个空节点                        | 未开无障碍服务时 WebView 不暴露子树                         | 改用 CDP（见上）                                                   |
| 时间输入框显示 `12/25/2026, 6:49 PM`                      | 原生 `datetime-local` 跟随**系统**区域设置，不随应用语言    | 系统语言为英文时属预期，按 UX-03 单独记录                          |
| 补记保存后没有新记录                                      | 填了**未来**结束时间，被正确拒绝                            | 补记只能填已发生的时间                                             |

## 真机排查

| 现象                                         | 原因                                              | 处理                                                     |
| -------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------- |
| 提醒设置里点「关闭」反而把通知关了           | 弹窗内「关闭通知」开关与弹窗「关闭」按钮同名      | 已修复（PR #70）                                         |
| 只开通知权限后仍提示未开启                   | Android 16 还需单独授予「闹钟和提醒」（精确闹钟） | 按应用内提示跳转系统设置授权                             |
| 导入备份打不开 AOSP DocumentsUI              | realme 使用自家 `com.coloros.filemanager` 选择器  | 点「文件」→「下载」选择；保存时点「全部文件」→「保存」   |
| `requestPinAppWidget` 返回 `true` 却没加卡片 | realme 桌面静默忽略固定请求，不弹确认框也不绑定   | 只能从桌面手动添加；已记录为平台差异                     |
| release 包 `run-as` 与 CDP 均不可用          | 非 debuggable 构建的正常限制                      | 功能与数据用截图／`dumpsys` 核对；需要 CDP 时用 debug 包 |
| App 退到后台后 CDP 请求超时                  | WebView 挂起时不响应 DevTools                     | 调用前先 `am start` 把 App 切回前台                      |
