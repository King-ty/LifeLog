# 安装与升级

请从 [King-ty/LifeLog Releases](https://github.com/King-ty/LifeLog/releases) 下载对应版本列出的文件，并核对 `SHA256SUMS.txt` 和发布说明中的签名状态。各平台的签名情况与已知边界见 [发布状态](PUBLIC-RELEASE.zh-CN.md)；安装包存在不代表所有系统场景均已实测。

## 先保存数据

已有数据时，在「更多 → 数据与设置」导出备份，确认文件已保存到 App 以外的位置。新版恢复入口只读 ZIP。若仅有旧版 JSON 备份，请先用匹配的旧版恢复到隔离的工作区，保留原文件，原地升级后重新导出 ZIP。不要把备份上传到公开 Issue。

同平台、同包名、同签名的新版通常可以覆盖安装。遇到签名冲突先保留原 App，不要立即卸载；卸载可能删除应用私有数据、卡片配置和提醒权限。

## macOS

最低 macOS 14。下载通用版 `LifeLog_<版本>_universal.dmg`（同时支持 Apple 芯片与 Intel），将 App 拖入「应用程序」后再启动。

**当前 DMG 为 ad-hoc 签名、未经 Apple 公证**（项目尚未开通付费 Apple 开发者账号）。首次打开时系统会提示无法验证开发者，任选一种方式放行：

1. 双击被拦后，打开**系统设置 → 隐私与安全性**，在底部找到 LifeLog 并点**「仍要打开」**；或
2. 在终端执行 `xattr -dr com.apple.quarantine /Applications/LifeLog.app` 移除隔离属性。

请先核对下载文件的 SHA-256 与仓库来源，不要对来路不明的包执行上述操作。

该版本**不包含系统小组件**（WidgetKit 扩展与 App Group 需要付费账号的签名），请改用应用内的「快捷小窗」。有 Xcode 的开发者可用自己的免费 Apple ID 在本机签名一份带小组件的版本自用，步骤见 [`native/macos-widgets/README.md`](../native/macos-widgets/README.md#sign-an-explicit-staging-app)。后续若提供经 Developer ID 签名并公证的版本，会在 Release 中单独标注。

原 TimeFlow 改名后仍保留原应用身份和数据目录。若工作区还使用逐条记录文件，请先按[日文件转换说明](ENTRY-PATHS.md)处理。

## Android

公开 APK 目标为 Android 8+ 的 arm64 设备。下载后用系统安装器安装，若系统要求，仅对当前安装来源开启相应安装权限；不必开启 USB 调试。更新时使用同一项目 Release 的后续 APK。

**自己构建的调试包与后续公开 APK 如果签名不同，无法直接覆盖。** 这不是数据损坏，也不应通过修改签名校验绕过：

1. 在旧版导出完整 JSON，保存到手机文件或电脑，确认不是空文件；同时确认待同步内容已保存。
2. 在新公开版安装和导入的安排确定前继续保留旧版。确实需要更换时，只有备份已在 App 外可读后，才卸载旧调试版并安装公开版。
3. 导入备份，抽查原记录／习惯／随记；重新连接自己的数据仓库。导出备份不包含访问令牌，需要重新填写。
4. 重新添加桌面小组件；如需提醒，在提醒页按权限教程开启通知和闹钟／提醒权限。厂商的后台限制设置可按实际需要开启。

同一公开签名的后续更新无需重复以上迁移。发布签名的公开证书随 APK 一并提供（`android-release-certificate.pem`），其 SHA-256 指纹为：

```
19601d017e13151fa90cddb95b94798ca6409698d24e0891d01d2fbfce2f455e
```

私钥不对外提供。尚未办理 Play 商店上架；GitHub APK 与 Play 分发是不同渠道。

## Windows

提供 Intel／AMD x64 安装器，Windows 11 为主要目标。运行 `LifeLog_…_x64-setup.exe`，按安装向导操作。运行需要 WebView2；其安装结果及网络要求以安装器提示为准。

当前没有商业 Authenticode 证书，下载和运行时会出现两轮系统提示（Windows 11 + Edge 实测）：

1. **下载时**：Edge 会先把安装包扣住（下载目录里显示为 `未确认 ….crdownload`），提示「通常不会下载 LifeLog_…_x64-setup.exe。请在打开前确保信任…」。点 **查看更多 → 保留 → 仍然保留** 即可保存。
2. **运行时**：可能出现蓝色的「Windows 已保护你的电脑」，点 **更多信息 → 仍要运行**。

放行前请先核对仓库、版本与 `SHA256SUMS.txt` 校验值；不要为此关闭系统安全功能。若设备由单位或学校管理并开启了 Smart App Control 等策略，未签名程序可能被直接禁止运行且无放行选项。

Windows 云端已验证全新安装、WebView2、系统凭据、保存与旧版覆盖升级；Windows 11 虚拟机已验收核心流程、备份恢复、1 万条数据、通知与点击唤起、托盘、中文输入法、睡眠后计时与高缩放布局（见 [Windows 测试手册](WINDOWS-TESTING.zh-CN.md)），实体 x64 机器的表现仍欢迎反馈。

## iOS

最低 iOS 16.4。公开安装入口应是 Release 中给出的 TestFlight 邀请或 App Store 页面。不要将模拟器 `.app`、未签名 IPA 或只绑定开发设备的包当作通用下载。

TestFlight／App Store 发布需要 Apple Developer Program、分发签名及相应审核；免费 Personal Team 仅供个人调试。入口尚未提供时，可自行用完整 Xcode 从源码构建和个人签名，或先使用自行部署的 Web 版。这不等于已发布可长期安装的 iOS 包。

## HarmonyOS NEXT

鸿蒙原生工程面向 HarmonyOS NEXT／5／6，Android APK 不能替代它。正式版已在华为应用市场上架：在鸿蒙设备的「应用市场」中搜索 **LifeLog** 即可安装，或打开 [AppGallery 页面](https://appgallery.huawei.com/app/C6917616652333600505)（桌面浏览器不渲染鸿蒙应用详情，请在鸿蒙设备上打开）。后续版本随应用市场审核更新。

绑定开发设备的调试 HAP 不能作为任意手机都可安装的公开包。源码构建者需自行配置开发签名及提醒等能力。

## 校验下载

macOS／Linux：`shasum -a 256 下载文件`。Windows PowerShell：`Get-FileHash 下载文件 -Algorithm SHA256`。将结果与该 Release 的 `SHA256SUMS.txt` 或相应 `.sha256` 比较。校验值确认文件一致性，不代替系统签名验证。
