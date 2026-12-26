# Windows 虚拟机测试手册

Windows 端与 macOS／Linux 共用同一套 Tauri 宿主和 React 界面，共享逻辑由 [Web 端测试](WEB-TESTING.zh-CN.md) 覆盖；本文只记录 Windows 宿主差异的验证方法、在 Apple Silicon Mac 上用 UTM 搭建可复现测试环境的步骤，以及实际验收结果。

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
   $a = New-ScheduledTaskAction -Execute 'C:\Users\qa\AppData\Local\LifeLog\timeflow-desktop.exe'
   $p = New-ScheduledTaskPrincipal -UserId 'qa' -LogonType Interactive -RunLevel Highest
   Register-ScheduledTask -TaskName 'LaunchLifeLog' -Action $a -Principal $p -Force
   Start-ScheduledTask -TaskName 'LaunchLifeLog'
   ```
8. **宿主机锁屏时截不到虚拟机窗口**：改用客户机内部截屏——用 `push` 推入一段调用 `Graphics.CopyFromScreen` 的 PowerShell，借交互式计划任务在用户会话里运行，再用 `pull` 取回 PNG。两个细节：`pull` 不会覆盖非空的本地文件（先删再建空文件）；`Add-Type` 在转译下首次编译要数秒，需轮询等文件生成。
9. **原生弹出菜单会被截屏脚本冲掉**：计划任务直接启动 `powershell.exe` 会弹出控制台抢走焦点，导致托盘菜单瞬间关闭。改由 GUI 子系统的 `wscript.exe` 启动隐藏 PowerShell（`sh.Run "...", 0, True`），且截屏脚本不要再调用 `SetForegroundWindow`，即可拍到托盘菜单。另外托盘左键即弹出菜单，点溢出箭头前先确认菜单当前是开还是关，避免把它点关。

## 验收记录（2026-12-26，v0.3.1）

| 检查项           | 结果     | 说明                                                                                                                                 |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 安装             | 通过     | `LifeLog_0.3.1_x64-setup.exe` 安装到 `%LOCALAPPDATA%\LifeLog`，开始菜单与桌面快捷方式均生成，AUMID 为 `app.timeflow.desktop`         |
| 启动与中文界面   | 通过     | 今天／所有记录／待办／日历／每日随手记／长期任务／习惯／时间分析／数据与设置／提醒中心均正常渲染，统计数字与图表随记录正确更新       |
| 计时与短计时拦截 | 通过     | 开始计时正常；同一分钟内停止弹出「记录时间太短」，时钟冻结，「放弃记录」正常归零                                                     |
| 补记             | 通过     | 自动选中未记录时段，中文输入与分类选择正常，保存后列表正确                                                                           |
| 本地存储持久化   | 通过     | `taskkill /f` 强杀进程后重启，全部记录完好                                                                                           |
| 中文输入法       | 通过     | WebView2 中微软拼音中英文切换、候选上屏正常                                                                                          |
| 睡眠后计时       | 通过     | 挂起虚拟机 76 秒后恢复，计时从 00:00:12 继续到 00:01:17，未冻结未归零                                                                |
| 系统托盘         | 通过     | 关闭主窗口后留在托盘；左键图标弹出全中文菜单（打开／快捷记录小窗／开始与结束计时／补记／同步／退出）；「打开 LifeLog」可原样唤回窗口 |
| 系统通知         | **失败** | 见下                                                                                                                                 |
| GitHub 同步      | 未测     | 虚拟机 DNS 未修复，且尚未配置测试令牌                                                                                                |

### 已知问题：Windows 系统通知不可用

现象：干净安装的 Windows 11 上打开「提醒中心」，立即提示「系统提醒操作失败，请检查 Windows 通知设置」，「本机通知」显示未开启，点击「开启通知」无反应，「立即发送测试通知」按钮为禁用状态。

已排除的原因：

- 开始菜单快捷方式 `LifeLog.lnk` 存在，且 `System.AppUserModel.ID` 正是 `app.timeflow.desktop`。
- 重启 Explorer 无效。
- 在客户机内用 PowerShell 直接调用同一批 WinRT 接口（`CreateToastNotifier`、`Setting`、`GetScheduledToastNotifications`、`History`、`GetHistory`），在 ARM64 STA、ARM64 MTA 与 x86 转译三种组合下**全部成功**。

代码层面发现两处缺陷并已修改（待 CI 出包后复测）：

1. `src-tauri/src/notifications_windows.rs` 原先丢弃了底层 `windows::core::Error`，只返回固定文案，线上无法定位；现已附带 HRESULT 错误码。
2. 程序启动时未调用 `SetCurrentProcessExplicitAppUserModelID("app.timeflow.desktop")`。微软文档要求未打包桌面程序必须显式声明进程 AUMID，才能使用该 ID 发送 toast 通知；现已在 `notifications::setup` 中注册。

复测时若仍失败，新文案中的 HRESULT 可直接定位失败的 WinRT 调用。
