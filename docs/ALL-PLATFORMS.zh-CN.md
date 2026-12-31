# 平台构建

需要 Node.js 22.13+、npm 和 Git。原生构建另需 Rust 和官方平台 SDK。macOS、iOS、Android 和鸿蒙在构建 Git 模块时需要 Perl、Make 和 C 编译器。Linux 需要 OpenSSL 开发包和 pkg-config。先运行 `npm ci`。安装包、开发密钥和本机 SDK 路径不能加入源码。

| 目标           | 基础命令                                                                        | 原生前置条件                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web            | `npm run dev`；`npm run build`                                                  | 浏览器；本地预览 `npm run start`                                                                                                                                                      |
| macOS          | `npm run desktop:build`                                                         | macOS、Xcode／Command Line Tools、Rust；系统卡片另需完整 Xcode 与匹配签名                                                                                                             |
| Windows x64    | `npm run windows:build`                                                         | Windows 构建环境、MSVC C++ 工具、Windows SDK、Rust、WebView2；macOS 上可用 `cargo-xwin` 交叉编译做快速复测（见 [Windows 测试手册](WINDOWS-TESTING.zh-CN.md)），正式安装包仍由 CI 产出 |
| Android arm64  | `npm run android:build`                                                         | JDK、Android SDK／NDK、Rust Android 目标；诊断 `mobile:doctor -- --target android`                                                                                                    |
| iOS            | `npm run ios:prepare`；`npm run ios:build -- --debug --target aarch64-sim --ci` | macOS、完整 Xcode、Simulator runtime、XcodeGen、CocoaPods、相关 Rust 目标；细节见下文                                                                                                 |
| HarmonyOS NEXT | `npm run harmony:prepare`，再用 DevEco 构建 `harmonyos`                         | DevEco Studio／官方 CLI、HarmonyOS SDK、目标设备签名与能力                                                                                                                            |
| 独立 CLI       | `npm run cli:build -- <target>`                                                 | Bun；支持目标以脚本列出的值为准；Git 同步需系统 Git                                                                                                                                   |

macOS 最低 14，Android 最低 8（API 26），iOS 最低 16.4、系统小组件需 17+。鸿蒙工程目标和兼容 API 见 `harmonyos/build-profile.json5`，与 Android APK 是独立平台。

Tauri 生成项目位于 `src-tauri/gen`，前端分别位于 `dist-web`、`dist-desktop`、`dist-mobile`。鸿蒙打包资源位于 `harmonyos/entry/src/main/resources/rawfile/web`；这些均不跟踪。修改共享界面后重建对应前端，不能混用不同目标产物。

CLI 单文件可选 `macos-arm64`、`macos-x64`、`linux-x64`、`windows-x64`，另可用 `npm run cli:build -- --node` 生成 Node 版。产物位于 `outputs/releases/<版本>/cli/`。同目录下的 `README.txt` 提供中英文试用命令，在空目录中操作。通过 [Skill 自检](AGENT-SKILL.md)确认当前客户端能找到 CLI，再单独验证工作区授权和读写。

- [Android／iOS 宿主](../native/README.md)
- [iOS 构建和系统卡片](../native/ios/README.md)
- [Mac 系统卡片编译／签名](../native/macos-widgets/README.md)
- [鸿蒙工程](../harmonyos/README.md)
- [安装与迁移](INSTALL.zh-CN.md)
- [实际验证边界](STATUS.zh-CN.md)
- [设备验收计划与合成样本](DEVICE-ACCEPTANCE-PLAN.zh-CN.md)
- [Android 测试记录](ANDROID-TESTING.zh-CN.md)
- [iOS 模拟器测试手册](IOS-TESTING.zh-CN.md)
- [Windows 虚拟机测试手册](WINDOWS-TESTING.zh-CN.md)
- [Web 端测试与部署手册](WEB-TESTING.zh-CN.md)
- [macOS 本机测试记录](MACOS-TESTING.zh-CN.md)
- [HarmonyOS 真机测试记录](HARMONYOS-TESTING.zh-CN.md)

Web 构建是纯静态单页应用（输出到 `dist-web`），可部署到 GitHub Pages 或任意静态托管，不依赖服务端。默认使用相对路径 `./`；部署到项目子路径（如 `https://<用户名>.github.io/<仓库名>/`）时设置 `TIMEFLOW_WEB_BASE=/<仓库名>/ npm run build`，离线缓存与图标会按所在目录解析。仓库设置中将 Pages 来源选为 GitHub Actions 后，可手动运行 `Deploy static web app to GitHub Pages` 工作流发布；该工作流只支持手动触发。

注意：同一 `*.github.io` 域名下的所有项目页共享浏览器存储（包括站点内记住的令牌）。公开使用时建议绑定独立域名，或不要在共享域名下勾选记住令牌。
