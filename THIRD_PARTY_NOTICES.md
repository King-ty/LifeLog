# 第三方依赖与素材声明

LifeLog 自有源码按根目录 MIT 许可证提供。下面是当前依赖元数据和随附声明的清单；第三方内容不因本项目使用 MIT 而改变许可证。本源码仓库不包含 node_modules、SDK、系统框架或安装包。

## 界面与图标

- LifeLog 档案纸页／时钟标志来自本项目的几何 SVG 构图，权威源为 `lib/brand.ts`；平台位图由生成脚本产生。未包含用户照片、私人截图或外部字体文件。
- 界面图标来自 Lucide（其许可证保留 Feather 的 MIT 归属）；对应原文见下表。
- UI 组件使用 shadcn／Base UI 等依赖；相关许可原文保留在 `third-party/notices`。
- Windows NSIS 模板的 Tauri 许可已在 `src-tauri/windows/TAURI-LICENSE-MIT` 中保留。

## npm 依赖与随附声明

包括运行时和开发工具。版本取自锁定依赖实际安装的 package.json；许可证原文按包内文件复制，不修改作者归属。

| 包 | 版本 | 声明许可证 | 随附原文 |
| --- | --- | --- | --- |
| @base-ui/react | 1.7.0 | MIT | [LICENSE](third-party/notices/base-ui__react__LICENSE) |
| @tailwindcss/postcss | 4.2.1 | MIT | [LICENSE](third-party/notices/tailwindcss__postcss__LICENSE) |
| @tauri-apps/api | 2.12.1 | Apache-2.0 OR MIT | [LICENSE-APACHE-2.0](third-party/notices/tauri-apps__api__LICENSE-APACHE-2.0) / [LICENSE-MIT](third-party/notices/tauri-apps__api__LICENSE-MIT) / [LICENSE.spdx](third-party/notices/tauri-apps__api__LICENSE.spdx) |
| @tauri-apps/cli | 2.12.1 | Apache-2.0 OR MIT | [LICENSE-APACHE-2.0](third-party/notices/tauri-apps__cli__LICENSE-APACHE-2.0) / [LICENSE-MIT](third-party/notices/tauri-apps__cli__LICENSE-MIT) |
| @tauri-apps/plugin-notification | 2.4.0 | MIT OR Apache-2.0 | [LICENSE.spdx](third-party/notices/tauri-apps__plugin-notification__LICENSE.spdx) |
| @types/node | 22.19.19 | MIT | [LICENSE](third-party/notices/types__node__LICENSE) |
| @types/react | 19.2.14 | MIT | [LICENSE](third-party/notices/types__react__LICENSE) |
| @types/react-dom | 19.2.3 | MIT | [LICENSE](third-party/notices/types__react-dom__LICENSE) |
| @vitejs/plugin-react | 6.0.2 | MIT | [LICENSE](third-party/notices/vitejs__plugin-react__LICENSE) |
| class-variance-authority | 0.7.1 | Apache-2.0 | [LICENSE](third-party/notices/class-variance-authority__LICENSE) |
| clsx | 2.1.1 | MIT | [license](third-party/notices/clsx__license) |
| date-fns | 4.1.0 | MIT | [LICENSE.md](third-party/notices/date-fns__LICENSE.md) |
| esbuild | 0.27.3 | MIT | [LICENSE.md](third-party/notices/esbuild__LICENSE.md) |
| fake-indexeddb | 6.2.5 | Apache-2.0 | [LICENSE](third-party/notices/fake-indexeddb__LICENSE) |
| i18next | 26.4.2 | MIT | [LICENSE](third-party/notices/i18next__LICENSE) |
| lucide-react | 1.31.0 | ISC | [LICENSE](third-party/notices/lucide-react__LICENSE) |
| oxfmt | 0.61.0 | MIT | [LICENSE](third-party/notices/oxfmt__LICENSE) |
| oxlint | 1.76.0 | MIT | [LICENSE](third-party/notices/oxlint__LICENSE) |
| oxlint-tsgolint | 7.0.2001 | MIT | [LICENSE](third-party/notices/oxlint-tsgolint__LICENSE) |
| react | 19.2.6 | MIT | [LICENSE](third-party/notices/react__LICENSE) |
| react-dom | 19.2.6 | MIT | [LICENSE](third-party/notices/react-dom__LICENSE) |
| shadcn | 4.18.0 | MIT | [LICENSE.md](third-party/notices/shadcn__LICENSE.md) |
| tailwind-merge | 3.6.0 | MIT | [LICENSE.md](third-party/notices/tailwind-merge__LICENSE.md) |
| tailwindcss | 4.2.1 | MIT | [LICENSE](third-party/notices/tailwindcss__LICENSE) |
| tw-animate-css | 1.4.0 | MIT | [LICENSE](third-party/notices/tw-animate-css__LICENSE) |
| typescript | 5.9.3 | Apache-2.0 | [LICENSE.txt](third-party/notices/typescript__LICENSE.txt) |
| vite | 8.0.13 | MIT | [LICENSE.md](third-party/notices/vite__LICENSE.md) |
| @playwright/test | 1.66.1 | Apache-2.0 | [LICENSE](third-party/notices/playwright__test__LICENSE) / [NOTICE](third-party/notices/playwright__test__NOTICE) |
| @zip.js/zip.js | 2.31.0 | BSD-3-Clause | [LICENSE](third-party/notices/zip.js__zip.js__LICENSE) |
| abort-controller | 3.0.0 | MIT | [LICENSE](third-party/notices/abort-controller__LICENSE) |
| buffer | 6.0.3 | MIT | [LICENSE](third-party/notices/buffer__LICENSE) |
| web-streams-polyfill | 4.2.0 | MIT | [LICENSE](third-party/notices/web-streams-polyfill__LICENSE) |
| base64-js | 1.5.1 | MIT | [LICENSE](third-party/notices/base64-js__LICENSE) |
| event-target-shim | 5.0.1 | MIT | [LICENSE](third-party/notices/event-target-shim__LICENSE) |
| ieee754 | 1.2.1 | BSD-3-Clause | [LICENSE](third-party/notices/ieee754__LICENSE) |

## CLI runtime / 命令行运行时

The standalone Rust CLI uses jiff for IANA time zones and ureq for HTTPS provider requests.

独立 Rust CLI 使用 jiff 处理 IANA 时区、ureq 访问托管服务的 HTTPS 接口。

- jiff [LICENSE-MIT](third-party/notices/jiff__LICENSE-MIT)
- ureq [LICENSE-MIT](third-party/notices/ureq__LICENSE-MIT)
- constant_time_eq [LICENSE-MIT0](third-party/notices/constant_time_eq__LICENSE-MIT0)
- icu_normalizer [LICENSE](third-party/notices/icu_normalizer__LICENSE)
- nix [LICENSE](third-party/notices/nix__LICENSE)
- typed-path [LICENSE-MIT](third-party/notices/typed-path__LICENSE-MIT)
- uuid [LICENSE-MIT](third-party/notices/uuid__LICENSE-MIT)
- zip [LICENSE](third-party/notices/zip__LICENSE)

## 间接依赖与原生平台

`third-party/npm-dependencies.json` 记录 package-lock 中的版本、许可证、开发／可选标志；标志表示包管理器归类，不是最终打包分析。锁文件中也包含 MPL-2.0、LGPL、CC-BY 等许可，不能把全部依赖统称为 MIT。特别是 sharp/libvips、resvg/OG、lightningcss、caniuse-lite 等组件，需要结合实际分发内容处理其声明和要求。

Rust 依赖版本由各 Cargo.lock 锁定；`third-party/rust-dependencies.json` 记录本次从本机已下载的对应 crate 清单或 crates.io 对应版本取得的许可元数据；在线补齐的项记录来源 URL。Android 的 AndroidX、Material 等依赖由 Gradle 声明；Apple／华为／Android SDK 与系统框架的分发条件由各自提供方确定，SDK 不随源码公开。

本轮只准备源码，不提供安装包。每种二进制、服务器部署包和独立 CLI 的实际依赖、NOTICE、源码提供及再分发要求，需要在该产物发布前按实际内容再核对；本表不能替代逐产物的分发检查。
