**[English](../en/BUILD.md)**

# 平台构建

所有图形端构建都会把共享 Rust 计算规则编译为 WebAssembly。安装稳定版 Rust，针对当前工具链运行一次 `rustup target add wasm32-unknown-unknown`。执行 `npm ci` 后，`npm run dev` 和 `npm run build` 都会自动编译模块。用 `npm run core:check` 对拍 TypeScript 的区间、时间与日期结果。编辑 Rust 后重启开发服务器。部署时复制整个 `dist-web` 目录，保留带哈希的 Wasm 文件，并将 `.wasm` 的响应类型设为 `application/wasm`。访问者只需要浏览器。

需要 Node.js 22.13+、npm 和 Git。原生构建另需 Rust 和官方平台 SDK。macOS、iOS、Android 和鸿蒙在构建 Git 模块时需要 Perl、Make 和 C 编译器。Linux 需要 OpenSSL 和 D-Bus 开发包及 pkg-config（Ubuntu 上为 `libssl-dev libdbus-1-dev pkg-config`）。先运行 `npm ci`。安装包、开发密钥和本机 SDK 路径不能加入源码。

| 目标           | 基础命令                                                                        | 原生前置条件                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web            | `npm run dev`；`npm run build`                                                  | 浏览器；本地预览 `npm run start`                                                                                                                                                      |
| macOS          | `npm run desktop:build`                                                         | macOS、Xcode／Command Line Tools、Rust；系统卡片另需完整 Xcode 与匹配签名                                                                                                             |
| Windows x64    | `npm run windows:build`                                                         | Windows 构建环境、MSVC C++ 工具、Windows SDK、Rust、WebView2；macOS 上可用 `cargo-xwin` 交叉编译做快速复测（见 [Windows 测试手册](../testing/WINDOWS.md)），正式安装包仍由 CI 产出 |
| Android arm64  | `npm run android:build`                                                         | JDK、Android SDK／NDK、Rust Android 目标；诊断 `npm run mobile:doctor -- --target android`                                                                                                    |
| iOS            | `npm run ios:prepare`；`npm run ios:build -- --debug --target aarch64-sim --ci` | macOS、完整 Xcode、Simulator runtime、XcodeGen、CocoaPods、相关 Rust 目标；见下方 iOS 指南                                                                                                 |
| HarmonyOS NEXT | `npm run harmony:prepare`，再用 DevEco 构建 `harmonyos`                         | DevEco Studio／官方 CLI、HarmonyOS SDK、目标设备签名与能力                                                                                                                            |
| 独立 CLI       | `npm run cli:build -- <target>`                                                 | Rust 与 C 编译工具链。Windows 使用 LLVM clang-cl 和 MSVC。Linux 需 pkg-config 和 D-Bus 开发头文件。                                                                                                                                   |

用 `npm run android:build -- --debug --apk` 构建调试 APK。构建和开发命令会为 arm64 选择 NDK 自带的 `llvm-ranlib`，首次构建无需手动指定。可用 `NDK_HOME` 固定 NDK 版本。显式设置的 `RANLIB` 优先。

ARM64 Android SDK 模拟器直接使用常规调试 APK。应用在模拟器加载原生库之前选择通用指令路径，真机维持自动识别处理器能力。冷启动和原生 Git 验收步骤见 [Android 测试手册](../testing/ANDROID.md)。

macOS 最低 14，Android 最低 8（API 26），iOS 最低 16.4、系统小组件需 17+。鸿蒙工程目标和兼容 API 见 `harmonyos/build-profile.json5`，与 Android APK 是独立平台。

Tauri 生成项目位于 `src-tauri/gen`，前端分别位于 `dist-web`、`dist-desktop`、`dist-mobile`。鸿蒙打包资源位于 `harmonyos/entry/src/main/resources/rawfile/web`；这些均不跟踪。修改共享界面后重建对应前端，不能混用不同目标产物。

[元数据生成器](../../scripts/build-cli-contract.mjs)在构建时读取共用的帮助、协议和翻译。[独立 CLI](../../native/cli-host/src/standalone/main.rs) 将命令与共享后端编译成一个 Rust 可执行文件，不含脚本引擎。用 Cargo 直接构建 `standalone` 功能时，先执行 `node --experimental-strip-types scripts/build-cli-contract.mjs`。使用 npm 构建时会自动完成这一步。请在目标系统构建。macOS 通用包先运行 `rustup target add aarch64-apple-darwin x86_64-apple-darwin` 安装两种架构，再运行 `node scripts/bundle-gui-cli.mjs macos`。Windows 使用 `node scripts/bundle-gui-cli.mjs windows`。Debian 或 Ubuntu 需安装 `pkg-config` 和 `libdbus-1-dev` 用于系统钥匙串。

独立 CLI 可选 `macos-arm64`、`macos-x64`、`linux-x64`、`windows-x64`。从源码运行时，先执行 `cargo build --locked --manifest-path native/cli-host/Cargo.toml` 构建宿主，再运行 `npm run cli -- help`。原生代码变更后请重新构建宿主。源码 CLI 优先选择当前工程中修改时间较新的 debug 或 release 宿主。使用 `LIFELOG_HOST_BIN` 或 `--host-bin` 可明确指定宿主。独立 CLI 自带宿主。产物位于 `outputs/releases/<版本>/cli/`。同目录下的 `README.txt` 提供中英文试用命令，在空目录中操作。通过 [Skill 自检](AGENT-SKILL.md)确认当前客户端能找到 CLI，再单独验证工作区授权和读写。

- [Android／iOS 宿主](../../native/README.md)
- [iOS 构建和系统卡片](../../native/ios/README.md)
- [Mac 系统卡片编译／签名](../../native/macos-widgets/README.md)
- [鸿蒙工程](../../harmonyos/README.md)
- [安装与迁移](INSTALL.md)
- [设备验收与合成样本](../testing/ACCEPTANCE.md) · [性能复测](../testing/PERFORMANCE.md)
- [Web](../testing/WEB.md) · [macOS](../testing/MACOS.md) · [Windows](../testing/WINDOWS.md) · [Android](../testing/ANDROID.md) · [iOS](../testing/IOS.md) · [鸿蒙](../testing/HARMONYOS.md)

## Web 部署

构建输出是静态站点，默认资源基址为 `./`。部署到项目子路径时，将示例中的 `/LifeLog/` 换成实际路径。

```sh
TIMEFLOW_WEB_BASE=/LifeLog/ npm run build
npm run build:check -- dist-web
```

发布需要单独授权。使用本仓库的 GitHub Pages 时，选择 GitHub Actions 作为来源，手动触发 [Pages 工作流](../../.github/workflows/pages.yml)。它会使用仓库名设置基址。独立静态托管只发布已检查过的 `dist-web` 内容。独立 Pages 分支需要 `.nojekyll`。检查线上 `lifelog-build.json` 的 `buildId` 与产物一致，并在独立浏览器配置验证更新和离线重开。

同一来源的不同项目路径共享站点存储。请使用独立域名，或避免在共享来源记住令牌。部署前必须以当前线上版本创建数据，验证替换前端后可以继续使用。参见 [Web 升级回归](../testing/WEB.md#从已发布版本升级)。

## 发布维护

`release-candidate.json` 是平台版本映射的依据。发布候选先跑 `npm run verify`，另行执行原生构建与设备验收。按 [贡献规范](../../CONTRIBUTING.zh-CN.md) 区分已验收范围和待测项。

可在待验收分支上手动运行[发布工作流](../../.github/workflows/release.yml)，演练 Windows x64、macOS 通用包和 CLI 构建。手动运行会检查从 v0.4.1 覆盖升级 Windows，生成包含安装包、CLI、安装脚本、第三方声明和校验清单的临时工作流产物 `verified-packages`。仓库权限只读，跳过发布。只有推送与软件包版本一致的 `v*` 标签，才会启用单独的发布任务。Web 需独立部署。Android 在本地签名，上传前复核版本、证书与校验清单。密钥和密码文件留在仓库外，通过 `LIFELOG_RELEASE_KEYSTORE`、`LIFELOG_RELEASE_PASSWORD_FILE` 和 `LIFELOG_RELEASE_KEY_ALIAS` 提供给 [签名脚本](../../scripts/sign-android-release.mjs)。鸿蒙通过应用市场分发，iOS 需要签名与审核。发布说明必须双语，文档链接使用实际发布标签。检查 `SHA256SUMS.txt` 与该版实际附件一致。
