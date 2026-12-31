# Windows 虚拟机测试手册

Windows 端与 macOS／Linux 共用同一套 Tauri 宿主和 React 界面，共享逻辑由 [Web 端测试](WEB-TESTING.zh-CN.md) 覆盖；本文只记录 Windows 宿主差异的验证方法、在 Apple Silicon Mac 上用 UTM 搭建可复现测试环境的步骤，以及实际验收结果。

## 按天存储和 CLI 联测

按[设备验收计划](DEVICE-ACCEPTANCE-PLAN.zh-CN.md)准备 D0。使用独立的交互式 Windows 会话，退出该会话原有实例。从同一个 PowerShell 窗口启动测试程序和 CLI，避免任务栏快捷方式复用其他工作区。以下设置仅作用于当前进程及其子进程。

```powershell
$env:TIMEFLOW_DIR = Join-Path $env:TEMP ("LifeLog 验收 " + [guid]::NewGuid())
[Console]::OutputEncoding = $OutputEncoding = [Text.UTF8Encoding]::new($false)
.\timeflow.exe agent help
```

1. **DAY-01 至 03、BAK-01 至 04**　在应用中恢复 D0，核对 `entries\2026\09\18.json`。移时后关闭并重开，检查同一 ID 换日且其他记录完整。把 ZIP 另存到含中文和空格的路径，取消及损坏文件均须保留原数据。
2. **AGT-01 至 03**　按[接口说明](AGENT-CLI.md)以 UTF-8 传递 JSON，核对授权、中文描述、回执及重复提交。应用修改后再提交旧预览应失败。关闭程序重开确认应用的修改仍在。
3. **SYN-09、AGT-04**　从另一测试目录同步，同日不同 ID 都保留，同字段并发修改显示双方差异。回传时间修改后按 ID 核对。分别记录 x64 命令行、ARM 虚拟机转译和实体机结果。

## 测试环境

| 项       | 配置                                                                                          |
| -------- | --------------------------------------------------------------------------------------------- |
| 宿主机   | macOS（Apple Silicon），UTM 4.7.5                                                             |
| 镜像     | CrystalFetch 下载的 Windows 11 ARM64 中文版（`26100.4349`）                                   |
| 虚拟机   | QEMU `virt` + HVF 加速，6 GB 内存、4 核、64 GB NVMe 稀疏盘、UEFI 启动、**TPM 2.0 开启**       |
| 被测包   | Release 的 `LifeLog_<版本>_x64-setup.exe`（x64 包在 ARM64 上经 Prism 转译运行）               |
| 增强工具 | [UTM Guest Tools](https://getutm.app/downloads/utm-guest-tools-latest.iso)（网卡／显示／QGA） |

Windows 11 24H2 起安装程序强制检查 TPM 2.0，建机时必须打开，否则无法进入安装流程。

## 搭建与免鼠标驱动

UTM 提供完整的 AppleScript 接口，建机、发按键、点击、执行客户机命令都可以脚本完成，**不需要抢宿主机鼠标或切前台**：

```applescript
tell application "UTM"
  set vm to make new virtual machine with properties {backend:qemu, configuration:{¬
    name:"LifeLog QA Windows 11", architecture:"aarch64", machine:"virt", ¬
    memory:6144, cpu cores:4, hypervisor:true, uefi:true, ¬
    drives:{{removable:false, interface:NVMe, guest size:65536}}, ¬
    network interfaces:{{mode:shared, hardware:"virtio-net-pci"}}, ¬
    displays:{{hardware:"virtio-ramfb", dynamic resolution:true}}}}
  input scan code vm codes {28, 156}          -- 回车
  input keystroke vm text "ipconfig"          -- 输入文本
  input mouse click vm at {899, 430}          -- 客户机绝对坐标点击
end tell
```

AppleScript 建出来的虚拟机默认关闭 TPM，用 `export` → `plutil -replace QEMU.TPMDevice -bool true` → `delete` + `import` 打开。

### 踩过的坑

1. **光驱是空的、开机掉进 UEFI Shell**：AppleScript 的 `source` 参数不会生成 macOS 文件授权书签，导出的配置里没有 ISO 路径。解决：把 ISO 直接放进 `.utm/Data/` 目录，并把 `Drive` 里光驱项的 `ImageName` 设为该文件名，再重新导入。
2. **错过「按任意键从光盘启动」**：UEFI Shell 里执行 `FS0:\EFI\BOOT\BOOTAA64.EFI` 回车后，立刻连按几下空格（扫描码 `{57, 185}`）。
3. **装完首次重启卡在固件 logo**：CPU 满载但磁盘不再写入，强制 `stop vm by force` 再 `start` 即可正常进入初始化。
4. **家庭版强制联网登录微软账号**：在「让我们为你连接到网络」页按 Shift+F10 打开命令行，执行
   `reg add HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\OOBE /v BypassNRO /t REG_DWORD /d 1 /f` 后 `shutdown /r /t 0`，重启后该页会出现「我没有 Internet 连接」，可创建本地账号。注意先把输入法切到英文再发命令。
5. **没有网卡驱动**：Windows 11 ARM64 不内置 VirtIO 网卡驱动。把 `utm-guest-tools-latest.iso` 换进光驱（此时安装镜像已用不到，删掉可省约 5 GB），进桌面后运行其中的 `utm-guest-tools-*.exe`。
6. **NAT 下 DNS 不通但外网 IP 通**：`ping` 公网 IP 正常而域名解析失败时，在宿主机起 `python3 -m http.server 8765 --bind 0.0.0.0`，客户机用 `curl.exe -o ... http://192.168.64.1:8765/<文件>` 直接拉取安装包。
7. **guest agent 启动的 GUI 不可见**：`execute` 以 SYSTEM 身份在 Session 0 运行，窗口和托盘都看不到。要在用户会话里启动程序，用交互式计划任务：
   ```powershell
   $a = New-ScheduledTaskAction -Execute "$env:LOCALAPPDATA\LifeLog\timeflow-desktop.exe"
   $p = New-ScheduledTaskPrincipal -UserId '<本地用户名>' -LogonType Interactive -RunLevel Highest
   Register-ScheduledTask -TaskName 'LaunchLifeLog' -Action $a -Principal $p -Force
   Start-ScheduledTask -TaskName 'LaunchLifeLog'
   ```
8. **宿主机锁屏时截不到虚拟机窗口**：改用客户机内部截屏——用 `push` 推入一段调用 `Graphics.CopyFromScreen` 的 PowerShell，借交互式计划任务在用户会话里运行，再用 `pull` 取回 PNG。两个细节：`pull` 不会覆盖非空的本地文件（先删再建空文件）；`Add-Type` 在转译下首次编译要数秒，需轮询等文件生成。
9. **原生弹出菜单会被截屏脚本冲掉**：计划任务直接启动 `powershell.exe` 会弹出控制台抢走焦点，导致托盘菜单瞬间关闭。改由 GUI 子系统的 `wscript.exe` 启动隐藏 PowerShell（`sh.Run "...", 0, True`），且截屏脚本不要再调用 `SetForegroundWindow`，即可拍到托盘菜单。另外托盘左键即弹出菜单，点溢出箭头前先确认菜单当前是开还是关，避免把它点关。

## 验收记录（2026-12-26，v0.3.1）

> 以下记录保留当时版本的备份格式、按钮名称和性能结果。当前图形端按本文开头的 ZIP 流程复测。

| 检查项           | 结果   | 说明                                                                                                                                       |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 安装             | 通过   | `LifeLog_0.3.1_x64-setup.exe` 安装到 `%LOCALAPPDATA%\LifeLog`，开始菜单与桌面快捷方式均生成，AUMID 为 `app.timeflow.desktop`               |
| 启动与中文界面   | 通过   | 今天／所有记录／待办／日历／每日随手记／长期任务／习惯／时间分析／数据与设置／提醒中心均正常渲染，统计数字与图表随记录正确更新             |
| 计时与短计时拦截 | 通过   | 开始计时正常；同一分钟内停止弹出「记录时间太短」，时钟冻结，「放弃记录」正常归零                                                           |
| 补记             | 通过   | 自动选中未记录时段，中文输入与分类选择正常，保存后列表正确                                                                                 |
| 本地存储持久化   | 通过   | `taskkill /f` 强杀进程后重启，全部记录完好                                                                                                 |
| 中文输入法       | 通过   | WebView2 中微软拼音中英文切换、候选上屏正常                                                                                                |
| 睡眠后计时       | 通过   | 挂起虚拟机 76 秒后恢复，计时从 00:00:12 继续到 00:01:17，未冻结未归零                                                                      |
| 系统托盘         | 通过   | 关闭主窗口后留在托盘；左键图标弹出全中文菜单（打开／快捷记录小窗／开始与结束计时／补记／同步／退出）；「打开 LifeLog」可原样唤回窗口       |
| 系统通知         | 通过   | 修复后：提醒中心无报错，可开启本机通知，测试通知成功进入 Windows 通知中心，点击通知可唤起应用并自动打开提醒中心                            |
| 备份导出与恢复   | 通过   | 导出完整 JSON → 导入空备份清零 → 再导入原备份，6 条有效记录与 1 条删除标记完整还原；导入前会强制先保存一份安全备份                         |
| 1 万条数据       | 通过   | 5.08 MB／1 万条备份导入成功；所有记录分页正常（每页 100 行）、时间分析统计正确、各页切换 1.2 秒内稳定无横向溢出、页面重载首屏约 1.9 秒     |
| 高 DPI 缩放      | 通过   | 以 1.25x／1.5x 设备像素比渲染，今天／所有记录／待办／时间分析／数据与设置均无横向溢出；1.5x 下窗口有效宽度收窄时自动切换窄屏布局           |
| SmartScreen 拦截 | 已记录 | Edge 下载未签名安装包时扣为 `未确认 ….crdownload`，提示「通常不会下载…」，需「查看更多 → 保留 → 仍然保留」；放行步骤已写入安装指南         |
| GitHub 同步      | 通过   | 桥接网络下与测试仓库完成真实双向同步：下行拉取（`autoFailures: 0`、`baselineHead` 已记录），上行推送本机新建记录并在远端核对设备 ID 与内容 |

### 本地交叉编译与热替换复测

不必等 CI 出包，Apple Silicon Mac 上可以直接编出 Windows x64 可执行文件并推进虚拟机覆盖测试，一轮约 40 秒：

```bash
brew install llvm lld cargo-xwin
export PATH="/opt/homebrew/opt/llvm/bin:/opt/homebrew/opt/lld/bin:$HOME/.cargo/bin:$PATH"
export RC_x86_64_pc_windows_msvc=/opt/homebrew/opt/llvm/bin/llvm-rc

npm run desktop:web:build
cargo xwin build --release --target x86_64-pc-windows-msvc \
  --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
```

两个要点：

- **必须带 `--features tauri/custom-protocol`**。直接 `cargo xwin build` 不会走 Tauri CLI，缺这个 feature 时程序会去连 `devUrl`（`127.0.0.1:1420`）而不是加载内嵌前端，表现为**白屏**。
- 首次运行 `cargo-xwin` 会下载约 1.5 GB 的 MSVC CRT 与 Windows SDK，缓存在 `~/Library/Caches/cargo-xwin`，之后增量编译只需十几秒。
- 产物 `src-tauri/target/x86_64-pc-windows-msvc/release/timeflow-desktop.exe` 用 guest agent 的 `push` 覆盖 `%LOCALAPPDATA%\LifeLog\timeflow-desktop.exe` 后重启即可，无需重打包 NSIS。

### 本次发现并修复的两个 Windows 缺陷

**1. 系统通知完全不可用**

现象：干净安装的 Windows 11 上打开「提醒中心」立即提示「系统提醒操作失败，请检查 Windows 通知设置」，「本机通知」显示未开启，点击「开启通知」无反应，「立即发送测试通知」为禁用状态。

排查过程：开始菜单快捷方式 `LifeLog.lnk` 的 `System.AppUserModel.ID` 正确（`app.timeflow.desktop`），重启 Explorer 无效。为 `notifications_windows.rs` 补上 HRESULT 后拿到真实错误码 **`0x80070490`（ELEMENT_NOT_FOUND）**，进一步标记步骤后确认失败点是 **`ToastNotifier.Setting()`**——`CreateToastNotifierWithId` 本身是成功的。

根因：未打包桌面应用在第一次发出通知前，系统里还没有它的通知设置记录，`Setting()` 返回 `ELEMENT_NOT_FOUND` 而非默认值。原代码把它当作致命错误中断，导致整个通知功能被锁死。`notify-rust` 与 Tauri 官方通知插件都不调用 `Setting()`，而是直接 `Show()` 交给系统裁决。

修复（`src-tauri/src/notifications_windows.rs`、`src-tauri/src/notifications.rs`）：

- `Setting()` 失败时按「允许」处理，由 `Show()`／`AddToSchedule()` 真正把关。
- 错误文案附带 HRESULT，便于线上定位。
- 启动时调用 `SetCurrentProcessExplicitAppUserModelID("app.timeflow.desktop")`，符合微软对未打包桌面程序的要求。

**2. `timeflow://` 协议注册损坏，点击通知无法唤起提醒中心**

现象：点击通知中心里的 LifeLog 通知后，通知被清除、应用来到前台，但提醒中心没有打开；手动执行 `start timeflow://reminders` 同样无效。

根因：`src-tauri/windows/hooks.nsh` 用 NSIS **单引号**字符串写入注册表，而 NSIS 只在双引号字符串里展开 `$"` 转义，结果注册表里的启动命令变成字面量 `$"C:\...\timeflow-desktop.exe$" $"%1$"`，Windows 无法执行。

修复：改用双引号字符串并正确转义 `$\"`（含卸载前的比对值）。升级安装时 `POSTINSTALL` 会直接覆盖旧值，老用户可自愈。修复后 `timeflow://reminders` 可正常唤起应用并打开提醒中心。

### 用 Playwright 直接驱动 Windows 界面

坐标点击在滚动容器、下拉框上既慢又容易点偏。WebView2 支持通过环境变量开启远程调试端口，因此可以让宿主机上的 Playwright 直接接管虚拟机里的 LifeLog DOM（点击、滚动、断言、性能测量、模拟高 DPI），不改一行应用代码：

1. 用交互式计划任务启动应用前设置环境变量：
   ```powershell
   $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222'
   Start-Process "$env:LOCALAPPDATA\LifeLog\timeflow-desktop.exe"
   ```
2. WebView2 只监听 `127.0.0.1:9222`，在客户机内做一次端口转发并放行防火墙：
   ```powershell
   netsh interface portproxy add v4tov4 listenport=9223 listenaddress=0.0.0.0 connectport=9222 connectaddress=127.0.0.1
   New-NetFirewallRule -DisplayName 'LifeLog QA CDP' -Direction Inbound -LocalPort 9223 -Protocol TCP -Action Allow
   ```
3. 宿主机请求 `http://<客户机IP>:9223/json/version`（带 `Host: 127.0.0.1:9222`），把返回的 `webSocketDebuggerUrl` 主机端口改写成转发地址后交给 `chromium.connectOverCDP`。

限制：原生文件保存／打开对话框不属于 DOM，仍需用 `input keystroke` 输入完整路径并回车；此时 Playwright 的点击会因模态框阻塞而超时，属正常现象。

**3. 异常断电后残留写锁永久锁死启动**

现象：强制关闭虚拟机（等价于断电）后重启，应用停在启动页并提示「工作区正在写入，请稍后重试；若为无 PID 的残留锁，请确认无任务后移除 `.timeflow-local/write.lock`」。

根因：NTFS 异常断电会让刚创建的 `write.lock/pid` 变成 4 个 NUL 字节（目录项已落盘、数据页未落盘）。`lock_owner()` 解析不出合法 PID 返回 `None`，`reclaim_dead()` 直接放弃回收，于是锁**永远不会自动清理**，用户只能手动删除隐藏目录。

修复（`src-tauri/src/storage.rs`）：新增 `reclaim_unowned`，当锁目录里没有合法 PID 且目录与其中文件的时间戳都超过 30 秒宽限期时，判定为崩溃残留并在 `.reclaim` 标记保护下回收；刚创建的锁不会被误抢。已补回归测试覆盖「零字节 pid」「缺失 pid」「新鲜锁不动」。修复后在虚拟机中实测残留锁可自动恢复，1 万条记录完好。

**4. 1 万条数据下冷启动误报「工作区正在写入」**

现象：导入 1 万条记录后，每次冷启动界面都会弹出并常驻红色错误条「工作区正在写入…」，但应用实际已正常加载。

根因：桌面端 `WRITE_LOCK_TIMEOUT` 只有 2 秒，而大数据量下启动备份／提交合法持锁超过 2 秒，并发读取超时后被当成错误展示。移动端早已因同样原因放宽到 10 秒，桌面端数据量上来后同样会遇到。

修复：桌面端与移动端统一为 10 秒。修复后 1 万条数据冷启动不再出现误报。

## 补充验收（2026-12-27，v0.3.2 ＋ 定时通知修复）

| 检查项                 | 结果 | 说明                                                                                                                                                                                                                                                     |
| ---------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 真离线记录与自动补传   | 通过 | 用防火墙规则拦截出站 443（客户机内 `curl` 返回失败）→ 离线新建并保存记录（远端确认 404）→ 删除规则后 **20 秒内自动补传**成功，全程未手动点同步                                                                                                           |
| 双端真实冲突与解决     | 通过 | Windows 离线改记录为 `Conflict from Windows`，iOS 模拟器在线改为 `Conflict from iOS` 并推送 → Windows 恢复联网后约 60 秒出现冲突（侧栏红标 `1`，对比页并排展示两版）→ 选「保留本机版本」并确认 → 远端更新为本机版本，iOS 重启后收敛，两端 `conflicts: 0` |
| 定时提醒到点触发与唤起 | 通过 | 用 CLI 排定 2 分钟后的日程 → 提醒中心显示「已交给系统 1 条提醒」→ `taskkill /f` 结束全部进程 → 到点通知中心准时出现 → 点击通知冷启动应用并直达「提醒中心」                                                                                               |

### 本轮发现并修复的问题

**5. 定时提醒全部排队失败（`0x803E0120`）**

现象：提醒中心显示「系统提醒排队失败」「已交给系统 0 条提醒」，即时测试通知正常，但到点不会弹出任何系统通知。

根因：Windows 要求 `ScheduledToastNotification.Id` **不超过 15 个字符**（与 `ToastNotification` 的 16 字符上限不同），原代码统一截断到 16 位，导致 `AddToSchedule()` 抛出 `0x803E0120`（"用于计划通知的开发人员 ID 的大小过大"）。用 PowerShell 对照实验确认：16 位必失败、15 位成功。

修复（`src-tauri/src/notifications_windows.rs`）：`short_id()` 截断改为 15 位，排队失败文案附带 `0x{:08X}` 错误码，并补单元测试 `scheduled_toast_ids_fit_the_windows_limit`。修复后按上表实测到点弹出并点击唤起通过。

### 本轮补充的环境坑

13. **不要用禁用网卡的方式模拟离线**：在客户机里禁用 NetKVM 网卡会让虚拟机直接崩溃重启。改用防火墙拦截出站 HTTPS，随时可撤销且只影响网络：
    ```powershell
    New-NetFirewallRule -DisplayName 'LifeLog QA Offline' -Direction Outbound -Protocol TCP -RemotePort 443 -Action Block
    Remove-NetFirewallRule -DisplayName 'LifeLog QA Offline'
    ```
14. **guest agent 执行 CLI 时要显式指定工作区**：`execute` 以 SYSTEM 身份运行，默认工作区路径与桌面用户不同，需加 `set TIMEFLOW_DIR=C:\Users\<用户名>\.local\share\timeflow&&`；CLI 的时间参数要写完整的 `YYYY-MM-DDTHH:mm`，与已有记录重叠时加 `--allow-overlap`。

### 测试环境另外三条坑（影响凭据与同步）

10. **计划任务启动会导致钥匙串写入失败**：用 `Register-ScheduledTask -LogonType Interactive` 拉起的进程没有完整登录会话，`credential_write` 会报 `Windows ERROR_NO_SUCH_LOGON_SESSION`。**测凭据和同步必须从桌面图标／开始菜单（Explorer）启动**。现已把底层系统错误附在提示里，便于一眼区分。
11. **UTM 共享网络会反复丢 IPv4 租约**：NAT 模式下虚拟机常在重启后甚至运行中失去 IPv4 地址，`ipconfig /renew` 只能临时恢复，表现为同步报「网络连接失败或请求超时」。改用**桥接模式**（`update configuration vm with {network interfaces:{{index:0, mode:bridged, host interface:"en0", hardware:"virtio-net-pci"}}}`）后稳定；若路由器下发的 DNS 不可用，再手动指定公共 DNS。
12. **多次强制关机会损坏 WebView2 缓存并导致所有网络请求失败**：界面（本地协议渲染）完全正常、`curl` 也通，但应用内 `fetch` 全部失败。关闭应用后删除 `%LOCALAPPDATA%\app.timeflow.desktop\EBWebView` 再重启即可恢复，同步随即成功。
