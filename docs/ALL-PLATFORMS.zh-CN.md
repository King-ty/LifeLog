# 平台构建

需要 Node.js 22.13+、npm、Git；原生构建另需 Rust 与官方平台 SDK。先运行 `npm ci`。安装包、开发密钥和本机 SDK 路径不能加入源码。

| 目标 | 基础命令 | 原生前置条件 |
| --- | --- | --- |
| Web | `npm run dev`；`npm run build` | 浏览器；本地预览 `npm run start` |
| macOS | `npm run desktop:build` | macOS、Xcode／Command Line Tools、Rust；系统卡片另需完整 Xcode 与匹配签名 |
| Windows x64 | `npm run windows:build` | Windows 构建环境、MSVC C++ 工具、Windows SDK、Rust、WebView2 |
| Android arm64 | `npm run android:build` | JDK、Android SDK／NDK、Rust Android 目标；诊断 `mobile:doctor -- --target android` |
| iOS | `npm run ios:prepare`；`npm run ios:build -- --debug --target aarch64-sim --ci` | macOS、完整 Xcode、Simulator runtime、XcodeGen、CocoaPods、相关 Rust 目标；细节见下文 |
| HarmonyOS NEXT | `npm run harmony:prepare`，再用 DevEco 构建 `harmonyos` | DevEco Studio／官方 CLI、HarmonyOS SDK、目标设备签名与能力 |
| 独立 CLI | `npm run cli:build -- <target>` | Bun；支持目标以脚本列出的值为准；Git 同步需系统 Git |

macOS 最低 14，Android 最低 8（API 26），iOS 最低 16.4、系统小组件需 17+。鸿蒙工程目标和兼容 API 见 `harmonyos/build-profile.json5`，与 Android APK 是独立平台。

Tauri 生成项目位于 `src-tauri/gen`，前端分别位于 `dist`、`dist-desktop`、`dist-mobile`。鸿蒙打包资源位于 `harmonyos/entry/src/main/resources/rawfile/web`；这些均不跟踪。修改共享界面后重建对应前端，不能混用不同目标产物。

- [Android／iOS 宿主](../native/README.md)
- [iOS 构建和系统卡片](../native/ios/README.md)
- [Mac 系统卡片编译／签名](../native/macos-widgets/README.md)
- [鸿蒙工程](../harmonyos/README.md)
- [安装与迁移](INSTALL.zh-CN.md)
- [实际验证边界](STATUS.zh-CN.md)

普通 Web 构建不要求任何私人部署配置。可选 Sites 环境仅在明确设置 `TIMEFLOW_SITES=1` 时读取本机 `.openai/hosting.json`；从示例复制后自行填写配置。构建命令不会授予发布权限，不要将该文件或带部署标识的构建目录作为通用源码包上传。
