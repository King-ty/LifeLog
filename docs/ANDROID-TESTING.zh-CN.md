# Android 测试记录与方法

本文区分**模拟器**与**真机**结果。通知可见性、厂商后台与省电策略、系统文件选择器体验和真实性能以真机为准。

## 构建与安装

```bash
export ANDROID_HOME=~/Library/Android/sdk
export JAVA_HOME=$(/usr/libexec/java_home)
export PATH="$HOME/.cargo/bin:$PATH"

# 首次或原生资源变更后执行（会生成 src-tauri/gen/android 并构建小组件 worker）
npm run android:prepare

# debug APK（模拟器与真机调试均可用）
npx tauri android build --debug --apk --target aarch64
# 产物：src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

**AGP 9 注意事项**：Tauri 2.12 生成的工程使用 AGP 9.x，默认启用新 DSL（`android.newDsl=true`）。`native/android/build.gradle.kts` 必须使用 `extensions.configure<LibraryExtension>` 而不是旧版 `android { sourceSets... }`，且任务闭包不能捕获脚本级引用（Gradle 9 配置缓存限制）。

## 模拟器自动化方法

```bash
# 启动并等待开机
$ANDROID_HOME/emulator/emulator -avd <AVD_NAME> -no-snapshot-save -no-boot-anim &
$ANDROID_HOME/platform-tools/adb shell getprop sys.boot_completed

# 原生 instrumented 测试（需排除 rustBuild，因为它要求 tauri CLI 在线；.so 已由上一步编好）
cd src-tauri/gen/android && ./gradlew :app:connectedUniversalDebugAndroidTest -x :app:rustBuildUniversalDebug

# 计时卡片端到端探针（仅限模拟器，需要 adb root）
$ANDROID_HOME/platform-tools/adb -s emulator-5554 root
node --experimental-strip-types scripts/check-android-widget.mjs emulator-5554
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

1. `adb push <file> /sdcard/Download/`（文件不会出现在「Recent」，需点左上角 `Show roots` → `Downloads`）
2. 用 `uiautomator dump` 找到文件名的 `bounds` 后点中心；找不到时先下滑列表
3. 保存框（保护文件／导出）点右下角 `SAVE`（约 `[812,2148][1043,2274]`）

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

## 2026-12-25 第一阶段：模拟器全功能巡检

环境：`LifeLog_PublicRelease_API36`（Pixel 7 / Android 16 / arm64 / 1080×2400），`0.2.0-preview.70` debug APK，隔离合成数据。

| 项目                                    | 结果                                                                                                                                                                                                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原生 instrumented 测试                  | **25 项通过**，0 个真失败；3 项 skipped（由独立探针脚本驱动），1 项因包名安全护栏按预期拒绝                                                                                                                                                           |
| 计时卡片探针 `check-android-widget.mjs` | 全部通过：分钟级对齐（`10:45:00Z → 10:46:00Z`）、重复点击幂等、杀进程后冷停止、过期 intent 拦截、原有记录不变、动态快捷方式注册、随记 intent 确认                                                                                                     |
| UX-03 界面语言                          | 更多 → 界面语言 → 简体中文，全站生效                                                                                                                                                                                                                  |
| REC-01 计时                             | 从 0 起跳；不足 1 分钟弹「继续计时／放弃记录／补足到 1 分钟」；放弃后活动记录为 0；再次计时补足到 1 分钟得到整分钟对齐记录并自动弹出编辑框                                                                                                            |
| REC-02 补记与重叠                       | 提示「与 2 条已有记录重叠 50 分钟」；未勾选时拦截并提示「请调整时间，或勾选“允许重叠记录”后保存」；勾选后保存 55 分钟                                                                                                                                 |
| UX-02 草稿保护                          | 有输入时取消弹出 `alertdialog`「放弃未保存的修改？」，点「继续编辑」完整保留输入                                                                                                                                                                      |
| PLAN-01 待办                            | 新建、完成、在「已完成」中重新打开均生效                                                                                                                                                                                                              |
| PROJ-01 长期任务                        | 新建成功；周预算留空表示不限制（`defaultWeeklyBudgetMinutes: null` 为设计如此）                                                                                                                                                                       |
| HABIT 习惯                              | 新建习惯并通过「记录进度 → 保存打卡」写入 `habit-logs`                                                                                                                                                                                                |
| NOTE-01 随记与搜索                      | 中文／英文／换行／emoji 原样保存；全局搜索准确命中                                                                                                                                                                                                    |
| UX-01 布局                              | 记录／计划／随记／统计／更多五页均无横向溢出（`scrollWidth == clientWidth == 412`）                                                                                                                                                                   |
| BAK-04 错误文件                         | `wrong-shape.json` 提示「不是受支持的 LifeLog 数据格式」；`truncated.json` 提示「备份文件不是有效的 JSON…本机记录没有变化」；两次文件数均保持 16 不变                                                                                                 |
| BAK-03 取消保护文件                     | 导入确认后取消系统保存框，提示「已取消文件操作，本机记录没有变化」，数据未替换                                                                                                                                                                        |
| BAK-01／03 导入 D0                      | 确认框准确列出 4 记录／1 待办／1 日程／1 随记；保存保护文件后完整导入（4 记录／1 待办／1 日程／1 随记／4 分类／2 标签）                                                                                                                               |
| REP-01 D0 统计核对                      | 2026-09-18～19（Asia/Shanghai）：已记录 **3 小时**（180 分钟）、**4 条**、覆盖 **2 小时 45 分钟**（165 分钟）、重叠 **15 分钟**；09/18 为 2.5 小时、09/19 为 30 分钟；分类 **工作 1 小时／休息 1 小时／学习 30 分钟／生活 30 分钟** —— 与预期逐项一致 |

### D10 大数据量（10,001 条记录／6.2 MB，debug 包）

| 指标                   | 实测                                | 说明                                                                   |
| ---------------------- | ----------------------------------- | ---------------------------------------------------------------------- |
| 导入（含保存保护文件） | 约 80 秒                            | 确认框解析 10,001 记录／1,000 待办／500 日程／200 随记正确             |
| 冷启动（3 次）         | 33.3 / 36.9 / 36.0 秒               | `workspace_read` 单次实测 25.5 秒（12,667 个文件／8.5 MB），为主要瓶颈 |
| 所有记录               | 2.9 秒（9,566 条）                  | 工作区尚未读完时进入会短暂显示 0 条                                    |
| 全局搜索               | 1.95 秒，命中 4,782 项              | 与鸿蒙真机（2.1 秒／4,784 项）相当                                     |
| 年度回顾               | 1.42 秒，累计 **1000 小时 15 分钟** | 与鸿蒙真机数值完全一致                                                 |
| 进程内存 PSS           | 140–188 MB                          | 明显低于鸿蒙真机（约 530 MB）                                          |

观察项：高负载读取期间曾出现一次「手机系统操作失败，请重试；本机记录已保留」提示，后续多次复现未再出现，留待真机阶段观察。冷启动偏慢与 debug 构建和模拟器虚拟 I/O 有关，真机 release 数据在第二阶段补测。

## 第二阶段（真机）待测项

- realme UI（ColorOS）后台保活、自启动、省电与勿扰下的提醒送达（NTF-02～05）
- 桌面小组件实际添加与交互（计时卡片、习惯卡片）
- 真离线（飞行模式＋关闭 WLAN）计时与恢复联网自动补传（REC-01／SYN-03）
- 真机 GitHub 同步、同字段冲突与删改冲突（SYN-01～08）
- 覆盖安装升级（UPG-01）
- 真机 release 包的 D10 冷启动与导入性能对照
