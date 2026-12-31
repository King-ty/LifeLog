# Android 测试记录与方法

> 当前计时保留真实起止。短计时可继续、保留实际时长或放弃。下方早期记录里的整分钟对齐和补足一分钟只适用于当时版本。现行组件验收见[卡片机制](WIDGETS.zh-CN.md)。

本文区分**模拟器**与**真机**结果。通知可见性、厂商后台与省电策略、系统文件选择器体验和真实性能以真机为准。

## 按天存储和跨端回归

按[设备验收计划](DEVICE-ACCEPTANCE-PLAN.zh-CN.md)生成 D0。用 `adb -s "$serial"` 明确选定一次性模拟器或专用测试设备。先通过系统文件选择器恢复 ZIP。

1. **DAY-01 至 03、BAK-01 至 04**　验证跨午夜的两段各 30 分钟。修改补记起点跨过 UTC 午夜后重启应用，核对 ID 与原日其他记录。在离线状态启停计时，再导出并恢复到另一空白实例。另测选择与保存中途取消、损坏文件和删除标记。
2. **系统入口**　从小组件启动计时，冷启动应用，核对同一计时，结束后刷新卡片。记录系统入口与应用内操作各自的结果。
3. **SYN-09、AGT-04**　桌面 CLI 通过专用分支同步阅读记录。手机修改后回传，按 ID 核对两天时长。另测同日不同记录合并和同一字段冲突。手机不读取电脑目录。

若 ARM64 模拟器在 OpenSSL 探测处退出，按[原生构建说明](../native/README.md)复测并记录构建选项。便携调试构建、常规安装包和真机分开验收。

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
```

### 隔离的卡片测试

只使用新建的 SDK 模拟器。先按上节编好目标架构的 debug APK，保留 Rust 库。下面的 [Gradle 初始化脚本](../scripts/widget-emulator.gradle) 只为这次 debug 构建加上独立包名后缀。运行前令 `ANDROID_SERIAL` 指向该模拟器，确保未连接个人仓库，不使用 root。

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
3. 先取消保存，确认当前记录不变。再点「导出备份并恢复」并完成保存，核对导出内容和恢复后的离线状态。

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

> 以下记录保留当时版本的备份格式、按钮名称和性能结果。当前图形端按本文开头的 ZIP 流程复测。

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

## 2026-12-25 第二阶段：realme 真机验收

环境：realme RMX3850（Android 16 / realme UI V16.0.0 / 1264×2780）。为不触碰日用版 `app.timeflow.mobile`（`0.2.0-preview.67`），构建并排安装的隔离包 `app.timeflow.mobile.qa`（桌面名 `LifeLog QA`）：仅修改 gitignore 内的 `src-tauri/gen/android/app/build.gradle.kts` 的 `applicationId` 与 `strings.xml` 的 `app_name`，仓库源码不变。release 包用 `node scripts/sign-android-preview.mjs <unsigned.apk>` 以仓库外 debug 密钥签名，与 debug 包同密钥，可直接覆盖升级。

| 项目                                   | 结果                                                                                                                                                                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 隔离安装与日用版保护                   | `LifeLog QA` 与日用版并存；日用版 `versionName`、`firstInstallTime`、`lastUpdateTime` 均未变化                                                                                                                                                 |
| NTF-01 通知与精确闹钟权限              | Android 16 新装应用默认**不授予** `SCHEDULE_EXACT_ALARM`（AppOp 为 `default`），仅授予 `POST_NOTIFICATIONS` 不足以排提醒；按提示跳转系统设置授权后两项均为允许，测试通知真实进入通知栏（渠道 `timeflow-reminders`，importance=3）              |
| NTF-02 返回桌面 + 锁屏                 | 排定 3 分钟后提醒，按 Home 回桌面并息屏（`stopped=false`、`Dozing`），**准点送达**（通知栏出现 `tag=timeflow.<hash>`，带 3 个操作按钮）                                                                                                        |
| NTF-05 从最近任务划掉 + 锁屏           | **不送达**。realme UI 把「划掉」执行为**强制停止**（`dumpsys package` 显示 `stopped=true`），系统直接清空该应用全部闹钟（`dumpsys alarm` 中条目消失）。这与原生 Android「划掉保留闹钟」不同，属平台策略；需提醒可靠时不要把 App 从最近任务划掉 |
| UPG-01 覆盖升级                        | debug 版建 7 条待办并开启提醒后，直接 `adb install -r` 覆盖安装 release 版：7 条待办与提醒标记完整保留，`POST_NOTIFICATIONS` 与 `SCHEDULE_EXACT_ALARM` 均保持允许                                                                              |
| D10 导入（10,001 条／6.2 MB，release） | 经 realme 文件管理器（`com.coloros.filemanager`）导入，约 1.2 秒返回应用，确认框统计 10001 记录／1000 待办／500 日程／200 随记正确                                                                                                             |
| D10 冷启动（release，3 次）            | **3.04 / 2.97 / 3.06 秒**（首屏可用），PSS 138 MB。与鸿蒙真机（≤3.6 秒）同量级；模拟器 debug 的 33–37 秒系虚拟 I/O 与 debug 构建所致，真机无此问题                                                                                             |
| D10 年度回顾（release）                | 累计投入 **1000 小时 15 分钟**、有投入天数 **244**、记录片段 **1,599**、日均 **4 小时 5 分钟**，与鸿蒙真机及 Android 模拟器三端完全一致                                                                                                        |

### 小工作区下的同步、离线与冲突（12-25～26 补测）

前面用 D10（10,001 条）测同步暴露出大数据量下的写锁争用（见下），因此换回小工作区（远端 41 个文件）重测同步链路：

| 项目                    | 结果                                                                                                                                                                                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SYN-01 首次连接与合并   | 连接 `main` 分支后自动拉取合并远端 41 个文件（14 记录／1 待办／6 日程／4 随记），无冲突                                                                                                                                                                                          |
| REC-01 真离线计时       | 飞行模式＋关闭 WLAN＋关闭移动数据（`ping 223.5.5.5` 返回 `Network is unreachable`）后开始计时并填说明，退后台返回后 ID、起点、说明全部保留；补足到 1 分钟结束，状态显示「待同步」                                                                                                |
| SYN-03 恢复联网自动补传 | 仅重新打开 WLAN 并切回前台（**不点手动同步**），**5 秒内**自动推送，单个提交同时包含离线计时（同一 ID）与两条离线随记                                                                                                                                                            |
| SYN-04 双端同字段冲突   | Mac CLI 与手机分别修改同一条随记内容 → 冲突列表标「差异：内容」，详情提供「逐字段合并」；选「保留本机版本」推送后，Mac CLI 收敛为手机内容                                                                                                                                        |
| SYN-05 双端删改冲突     | Mac CLI 删除、手机编辑同一条随记 → 冲突列表标「差异：删除时间 · 内容」，详情**禁用逐字段合并**并提示需选完整版本；选「保留仓库版本」后两端 `deletedAt` 一致，手机端编辑内容未复活                                                                                                |
| 桌面小组件（4 张）      | 单习惯卡片点「打卡」→ `habit-logs` 0→1 条、两张习惯卡片出现「撤销」；计时卡片点「开始计时」→ 记录数 253→254、按钮切为「结束计时」；再点「结束计时」→ 按钮切回、进行中记录归 0、无重复记录                                                                                        |
| SYN-08 重复同步无空提交 | 推送新改动后记下远端 SHA `c347fcf`，连续点 3 次「立即同步」，远端 SHA 始终不变                                                                                                                                                                                                   |
| SYN-07 清除令牌         | 点「清除已保存的令牌」后 `credential_read` 返回 `null`；再点「立即同步」明确提示「请填写令牌并保存连接」，本机 53 个文件无丢失                                                                                                                                                   |
| PLAN-02 重复日程        | 建「每天」系列后周视图显示 3 个实例；跳过单次 → 详情显示「已跳过」、周视图剩 2 个、系列仍为 `daily`；单次改名 → 系列标题不变，日历同时显示「已跳过」「单次修改」「正常」三种状态                                                                                                 |
| NTF-04 删除提醒         | 排定 3 分钟后提醒并确认闹钟已登记 → 删除该待办 → AlarmManager 条目立即归零；过点后通知栏无新提醒                                                                                                                                                                                 |
| NTF-03 重启后提醒       | **受平台限制**。诊断日志确认 `locked_boot`、`clock`、`boot` 三次都正确恢复并重新登记了闹钟，系统 AlarmManager 到点也消费了该条目，但 `ReminderReceiver` 未收到广播（无 `received` 事件）：realme UI 拦截未加入自启动白名单应用的后台广播。需在系统设置中允许「自启动／后台运行」 |
| NTF-04 提醒改期         | 把待办提醒从 23:47 改到 00:13：诊断日志确认旧闹钟 `cancelled (reconcile)`、新闹钟 `scheduled`，最终只在新时间送达一次，旧时间未响。实测非电池白名单应用息屏时 `setExactAndAllowWhileIdle` 有 2～4 分钟系统合批延迟                                                               |
| BAK-02 应用内历史快照   | A（2 条随记）→ 立即创建备份 → 改 B（3 条含「状态B」）→ 恢复快照 A（回到 2 条、仓库按设计断开）→ 从恢复前自动保存的快照找回 B（回到 3 条含「状态B」）                                                                                                                             |
| SYN-06 恢复后重连       | 恢复后界面显示「可重新连接之前的仓库」并预填 `owner/repo/branch`；点「重新连接并同步」后在原历史之上产生增量提交（远端 55→56 个文件，仅新增本机新改动），未整库覆盖、0 冲突                                                                                                      |
| 小组件补充              | 计时卡片「补记」真机点通（`app.timeflow.MANUAL` 唤起并打开补记弹窗）；随记卡片「写一条」由模拟器探针 `noteIntent: acknowledged` 覆盖                                                                                                                                             |

### 本轮发现并修复的问题

1. **Android 构建在 AGP 9 下失败**：改用 `extensions.configure<LibraryExtension>` 并把 worker 校验改为配置缓存兼容任务（PR #69）。
2. **提醒设置弹窗内两个同名「关闭」按钮**：主开关改为「开启通知／关闭通知」，其余开关补 `aria-label` 并加 E2E 断言（PR #70）。
3. **写锁超时被吞成「手机系统操作失败」**：D10 首次同步约 200 项／分钟（12,661 项需近 1 小时），`state.json` 涨到 29.8 MB，期间写锁频繁超过 2 秒等待，导致「从仓库载入已有工作区」与小组件「开始计时」失败；而 `lib/platform/mobile.ts` 把 Rust 的锁超时提示统一改写成了笼统的「手机系统操作失败」，且 `TimeFlowPlugin` 的 `catch` 未打日志。修复：新增稳定错误码 `storage.locked` 并在移动端透传、移动端写锁等待放宽到 10 秒、原生插件失败时输出 `Log.w`、补齐该提示的英文翻译。

### 真机踩坑补充

| 现象                                         | 原因                                              | 处理                                                     |
| -------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------- |
| 提醒设置里点「关闭」反而把通知关了           | 弹窗内「关闭通知」开关与弹窗「关闭」按钮同名      | 已修复（PR #70）                                         |
| 只开通知权限后仍提示未开启                   | Android 16 还需单独授予「闹钟和提醒」（精确闹钟） | 按应用内提示跳转系统设置授权                             |
| 导入备份打不开 AOSP DocumentsUI              | realme 使用自家 `com.coloros.filemanager` 选择器  | 点「文件」→「下载」选择；保存时点「全部文件」→「保存」   |
| `requestPinAppWidget` 返回 `true` 却没加卡片 | realme 桌面静默忽略固定请求，不弹确认框也不绑定   | 只能从桌面手动添加；已记录为平台差异                     |
| release 包 `run-as` 与 CDP 均不可用          | 非 debuggable 构建的正常限制                      | 功能与数据用截图／`dumpsys` 核对；需要 CDP 时用 debug 包 |
| App 退到后台后 CDP 请求超时                  | WebView 挂起时不响应 DevTools                     | 调用前先 `am start` 把 App 切回前台                      |
