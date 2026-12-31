# 发布状态

`0.4.1` 的平台编号见 [release-candidate.json](../release-candidate.json)。可下载的文件以[对应版本的发布页](https://github.com/King-ty/LifeLog/releases)为准。下表说明流水线的构建目标，源码主线、已部署网页、应用市场和安装包可能处于不同版本。

升级到按天存储前请阅读[安装与升级](INSTALL.zh-CN.md)。使用 Skill 前先运行 `timeflow agent help`，确认本机 CLI 返回协议版本 1。查阅[验证范围](STATUS.zh-CN.md)了解不同版本的测试结果。

公开源码采用 MIT；依赖和第三方素材遵循自身许可证。源码仓库和个人数据仓库分开，不导入开发者旧私有历史。

## 发布流水线

打 `v*` 标签会触发 `.github/workflows/release.yml`，自动构建并上传到对应 Release：

| 渠道             | 产物                                                | 签名状态                                         | 构建位置               |
| ---------------- | --------------------------------------------------- | ------------------------------------------------ | ---------------------- |
| Web              | GitHub Pages                                        | 无需签名                                         | 本地构建后推送部署仓库 |
| Windows x64      | `LifeLog_<版本>_x64-setup.exe`（NSIS）              | **未签名**（可能触发 SmartScreen）               | GitHub Actions         |
| 独立 CLI         | `timeflow-{linux,windows,macos}-*` 四平台单文件     | **未签名**                                       | GitHub Actions         |
| macOS 14+        | `LifeLog_<版本>_universal.dmg`（Intel＋Apple 芯片） | **ad-hoc 签名、未经 Apple 公证**，不含系统小组件 | GitHub Actions         |
| Android 8+ arm64 | `LifeLog-<版本>-android-arm64-release.apk`          | 项目自维护的发布密钥（附证书指纹）               | 维护者本地签名上传     |

所有产物统一附 `SHA256SUMS.txt`。Android 发布密钥保存在仓库之外（`chmod 600`），通过 `LIFELOG_RELEASE_KEYSTORE`、`LIFELOG_RELEASE_PASSWORD_FILE`、`LIFELOG_RELEASE_KEY_ALIAS` 传给 `scripts/sign-android-release.mjs`；脚本会拒绝调试签名、开发证书和版本不符的产物。

## 各平台边界

- **macOS**：当前没有付费 Apple 开发者账号，因此 DMG **未经 Apple 公证**，首次打开需按 [安装指南](INSTALL.zh-CN.md#macos) 放行；系统小组件依赖付费账号的 App Group，未公证包不包含它，可改用应用内快捷小窗。后续若开通 Developer ID，再补公证包与系统小组件。
- **Android**：使用项目自维护的发布密钥，同一密钥的后续版本可直接覆盖升级；早期自己编译的调试包签名不同，需先导出备份再迁移（见 [安装指南](INSTALL.zh-CN.md#android)）。
- **Windows**：说明 x64 与 WebView2 要求，未签名可能触发 SmartScreen。已在 Windows 11 虚拟机（ARM64 转译 x64）验收核心流程、通知、托盘与睡眠后计时，详见 [Windows 测试手册](WINDOWS-TESTING.zh-CN.md)；实体 x64 机器的表现仍待用户反馈。`v0.3.2` 已修复 `v0.3.1` 中 Windows 系统通知与 `timeflow://` 协议失效的问题，`v0.3.3` 进一步修复定时提醒排队失败（`0x803E0120`），建议 Windows 用户升级到 `v0.3.3` 及以上。
- **iOS**：需要 Apple Developer Program 与分发签名，且尚未完成 iPhone 真机验收，暂不提供；模拟器 `.app` 不可供手机安装。
- **HarmonyOS NEXT**：已启用华为发布证书与含代理提醒能力的发布 Profile，版本号对齐主版本号。鸿蒙系统不允许侧载发布签名的安装包，正式分发通过华为应用市场进行：**`0.4.1` 已于 2026-12-29 通过审核并正式上架**（[AppGallery](https://appgallery.huawei.com/app/C6917616652333600505)，APP ID `6917616652333600505`），安装方式见 [安装指南](INSTALL.zh-CN.md#harmonyos-next)；绑定开发设备的调试 HAP 不公开。

任何平台尚未满足分发条件时明确标注，不提供空包或把开发设备包称为通用安装包。安装和数据迁移见 [安装指南](INSTALL.zh-CN.md)。
