# Windows 测试手册

Windows 端与 macOS／Linux 共用同一套 Tauri 宿主和 React 界面，共享逻辑由 [Web 端测试](WEB.md) 覆盖；本文只记录 Windows 宿主差异的验证方法、在 Apple Silicon Mac 上用 UTM 搭建可复现测试环境的步骤。

## 按天存储和 CLI 联测

按[设备验收计划](ACCEPTANCE.md)准备 D0。使用独立的交互式 Windows 会话，退出该会话原有实例。从同一个 PowerShell 窗口启动测试程序和 CLI，避免任务栏快捷方式复用其他工作区。以下设置仅作用于当前进程及其子进程。

```powershell
$env:TIMEFLOW_DIR = Join-Path $env:TEMP ("LifeLog 验收 " + [guid]::NewGuid())
[Console]::OutputEncoding = $OutputEncoding = [Text.UTF8Encoding]::new($false)
.\timeflow.exe agent help
```

1. **DAY-01 至 03、BAK-01 至 04**　在应用中恢复 D0，核对 `entries\2026\09\18.json`。移时后关闭并重开，检查同一 ID 换日且其他记录完整。把 ZIP 另存到含中文和空格的路径，取消及损坏文件均须保留原数据。
2. **AGT-01 至 03**　按[接口说明](../zh-CN/AGENT-CLI.md)以 UTF-8 传递 JSON，核对授权、中文描述、回执及重复提交。应用修改后再提交旧预览应失败。关闭程序重开确认应用的修改仍在。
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

构建要点：

- **必须带 `--features tauri/custom-protocol`**。直接 `cargo xwin build` 不会走 Tauri CLI，缺这个 feature 时程序会去连 `devUrl`（`127.0.0.1:1420`）而不是加载内嵌前端，表现为**白屏**。
- 首次运行 `cargo-xwin` 会下载约 1.5 GB 的 MSVC CRT 与 Windows SDK，缓存在 `~/Library/Caches/cargo-xwin`，之后增量编译只需十几秒。
- 产物 `src-tauri/target/x86_64-pc-windows-msvc/release/timeflow-desktop.exe` 用 guest agent 的 `push` 覆盖 `%LOCALAPPDATA%\LifeLog\timeflow-desktop.exe` 后重启即可，无需重打包 NSIS。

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

## 环境排查

13. **不要用禁用网卡的方式模拟离线**：在客户机里禁用 NetKVM 网卡会让虚拟机直接崩溃重启。改用防火墙拦截出站 HTTPS，随时可撤销且只影响网络：
    ```powershell
    New-NetFirewallRule -DisplayName 'LifeLog QA Offline' -Direction Outbound -Protocol TCP -RemotePort 443 -Action Block
    Remove-NetFirewallRule -DisplayName 'LifeLog QA Offline'
    ```
14. **guest agent 执行 CLI 时要显式指定工作区**：`execute` 以 SYSTEM 身份运行，默认工作区路径与桌面用户不同，需加 `set TIMEFLOW_DIR=C:\Users\<用户名>\.local\share\timeflow&&`；CLI 的时间参数要写完整的 `YYYY-MM-DDTHH:mm`，与已有记录重叠时加 `--allow-overlap`。

### 凭据与同步

10. **计划任务启动会导致钥匙串写入失败**：用 `Register-ScheduledTask -LogonType Interactive` 拉起的进程没有完整登录会话，`credential_write` 会报 `Windows ERROR_NO_SUCH_LOGON_SESSION`。**测凭据和同步必须从桌面图标／开始菜单（Explorer）启动**。现已把底层系统错误附在提示里，便于一眼区分。
11. **UTM 共享网络会反复丢 IPv4 租约**：NAT 模式下虚拟机常在重启后甚至运行中失去 IPv4 地址，`ipconfig /renew` 只能临时恢复，表现为同步报「网络连接失败或请求超时」。改用**桥接模式**（`update configuration vm with {network interfaces:{{index:0, mode:bridged, host interface:"en0", hardware:"virtio-net-pci"}}}`）后稳定；若路由器下发的 DNS 不可用，再手动指定公共 DNS。
12. **多次强制关机会损坏 WebView2 缓存并导致所有网络请求失败**：界面（本地协议渲染）完全正常、`curl` 也通，但应用内 `fetch` 全部失败。关闭应用后删除 `%LOCALAPPDATA%\app.timeflow.desktop\EBWebView` 再重启即可恢复，同步随即成功。

## 从已发布版本升级

安装上一实际发布版本，用该版本的应用或配套 CLI 在专用目录建立已结束的记录、运行中的计时和一条随记。退出并保存副本后，覆盖安装候选版本，核对原 ID、内容、计时和离线恢复。确认测试中加载的 CLI 与安装包对应。仅用新版 CLI 预置数据，无法验证旧格式迁移。

### v0.4.1 自动验收

在 GitHub 的临时 Windows 运行器上运行 [Windows targeted check](../../.github/workflows/windows-check.yml)。查阅 [PowerShell 安装脚本](../../scripts/smoke-windows-upgrade.ps1)和 [WebView2 验收脚本](../../scripts/smoke-windows-upgrade.mjs)。该测试会安装和卸载应用，仅限专用运行器。

1. 先完成新版本的全新安装和卸载。校验 v0.4.1 原版安装包与配套 CLI 的 SHA-256，用旧版应用初始化临时工作区。
2. 用旧 CLI 按 Asia/Shanghai 写入 2 月 1 日早上两条已结束记录和一条随记。再启动一条计时，保持运行，核对三条记录最初各有一个文件。
3. 覆盖安装候选版本。通过 WebView2 先暂缓转换，核对旧文件没变化。重开并确认，两条已结束的记录应进入同一个 1 月 31 日 UTC 文件，计时记录应进入其开始时间对应的 UTC 日文件。核对 ID、全部字段、随记和工作区身份。
4. 再次启动应用后，用安装包自带 CLI 的 `status --json` 核对活动计时的原始 ID、起点及未结束状态。检查 `upgrade-release.json` 的 `runningTimerPreserved` 以及安装、卸载和 PATH 报告。
