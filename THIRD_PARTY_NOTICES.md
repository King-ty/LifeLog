# 第三方依赖与素材声明

LifeLog 自有源码按根目录 MIT 许可证提供。下面是当前依赖元数据和随附声明的清单；第三方内容不因本项目使用 MIT 而改变许可证。本源码仓库不包含 node_modules、SDK、系统框架或安装包。

## 界面与图标

- LifeLog 档案纸页／时钟标志来自本项目的几何 SVG 构图，权威源为 `lib/brand.ts`；平台位图由生成脚本产生。未包含用户照片、私人截图或外部字体文件。
- 界面图标来自 Lucide（其许可证保留 Feather 的 MIT 归属）；对应原文见下表。
- UI 组件使用 shadcn／Base UI 等依赖；相关许可原文保留在 `third-party/notices`。
- Windows NSIS 模板的 Tauri 许可已在 `src-tauri/windows/TAURI-LICENSE-MIT` 中保留。

## 直接 npm 依赖

包括运行时和开发工具。版本取自锁定依赖实际安装的 package.json；许可证原文按包内文件复制，不修改作者归属。

| 包 | 版本 | 声明许可证 | 随附原文 |
| --- | --- | --- | --- |
| @base-ui/react | 1.7.0 | MIT | [LICENSE](third-party/notices/base-ui__react__LICENSE) |
| @cloudflare/vite-plugin | 1.37.1 | MIT | 包内未单列许可文件；发布元数据无对应提交标识，分发前需补核 |
| @cloudflare/workers-types | 4.20260515.1 | MIT OR Apache-2.0 | [上游许可](third-party/notices/cloudflare__workers-types__UPSTREAM-LICENSE)（[对应提交](https://github.com/cloudflare/workerd/blob/e8c16f4875b5228047f081beadbfe5d7aadb5b5d/LICENSE)） |
| @openai/sites-vite-plugin | 0.2.0 | MIT | [LICENSE](third-party/notices/openai__sites-vite-plugin__LICENSE) |
| @shadcn/react | 0.3.0 | MIT | [LICENSE.md](third-party/notices/shadcn__react__LICENSE.md) |
| @tailwindcss/postcss | 4.2.1 | MIT | [LICENSE](third-party/notices/tailwindcss__postcss__LICENSE) |
| @tauri-apps/api | 2.12.1 | Apache-2.0 OR MIT | [LICENSE-APACHE-2.0](third-party/notices/tauri-apps__api__LICENSE-APACHE-2.0) / [LICENSE-MIT](third-party/notices/tauri-apps__api__LICENSE-MIT) / [LICENSE.spdx](third-party/notices/tauri-apps__api__LICENSE.spdx) |
| @tauri-apps/cli | 2.12.1 | Apache-2.0 OR MIT | [LICENSE-APACHE-2.0](third-party/notices/tauri-apps__cli__LICENSE-APACHE-2.0) / [LICENSE-MIT](third-party/notices/tauri-apps__cli__LICENSE-MIT) |
| @tauri-apps/plugin-notification | 2.4.0 | MIT OR Apache-2.0 | [LICENSE.spdx](third-party/notices/tauri-apps__plugin-notification__LICENSE.spdx) |
| @types/node | 22.19.19 | MIT | [LICENSE](third-party/notices/types__node__LICENSE) |
| @types/react | 19.2.14 | MIT | [LICENSE](third-party/notices/types__react__LICENSE) |
| @types/react-dom | 19.2.3 | MIT | [LICENSE](third-party/notices/types__react-dom__LICENSE) |
| @vitejs/plugin-react | 6.0.2 | MIT | [LICENSE](third-party/notices/vitejs__plugin-react__LICENSE) |
| @vitejs/plugin-rsc | 0.5.26 | MIT | [上游许可](third-party/notices/vitejs__plugin-rsc__UPSTREAM-LICENSE)（[对应提交](https://github.com/vitejs/vite-plugin-react/blob/65d378fc4d9bd8d383dc7598817261b3bdcb0861/LICENSE)） |
| class-variance-authority | 0.7.1 | Apache-2.0 | [LICENSE](third-party/notices/class-variance-authority__LICENSE) |
| clsx | 2.1.1 | MIT | [license](third-party/notices/clsx__license) |
| cmdk | 1.1.1 | MIT | [LICENSE.md](third-party/notices/cmdk__LICENSE.md) |
| date-fns | 4.1.0 | MIT | [LICENSE.md](third-party/notices/date-fns__LICENSE.md) |
| embla-carousel-react | 8.5.2 | MIT | [上游许可](third-party/notices/embla-carousel-react__UPSTREAM-LICENSE)（[对应提交](https://github.com/davidjerleke/embla-carousel/blob/5ee3c4ed0251dc685198d0ac21dc3e754b865476/LICENSE)） |
| esbuild | 0.27.3 | MIT | [LICENSE.md](third-party/notices/esbuild__LICENSE.md) |
| fake-indexeddb | 6.2.5 | Apache-2.0 | [LICENSE](third-party/notices/fake-indexeddb__LICENSE) |
| i18next | 26.4.2 | MIT | [LICENSE](third-party/notices/i18next__LICENSE) |
| input-otp | 1.4.2 | MIT | [上游许可](third-party/notices/input-otp__UPSTREAM-LICENSE)（[对应提交](https://github.com/guilhermerodz/input-otp/blob/81ccdb48c010d800b24942aa231909f0c971b1ca/LICENSE)） |
| lucide-react | 1.31.0 | ISC | [LICENSE](third-party/notices/lucide-react__LICENSE) |
| oxfmt | 0.61.0 | MIT | [LICENSE](third-party/notices/oxfmt__LICENSE) |
| oxlint | 1.76.0 | MIT | [LICENSE](third-party/notices/oxlint__LICENSE) |
| oxlint-tsgolint | 7.0.2001 | MIT | [LICENSE](third-party/notices/oxlint-tsgolint__LICENSE) |
| react | 19.2.6 | MIT | [LICENSE](third-party/notices/react__LICENSE) |
| react-day-picker | 9.8.1 | MIT | [LICENSE](third-party/notices/react-day-picker__LICENSE) |
| react-dom | 19.2.6 | MIT | [LICENSE](third-party/notices/react-dom__LICENSE) |
| react-resizable-panels | 4.5.8 | MIT | [LICENSE.md](third-party/notices/react-resizable-panels__LICENSE.md) |
| react-server-dom-webpack | 19.2.6 | MIT | [LICENSE](third-party/notices/react-server-dom-webpack__LICENSE) |
| recharts | 3.8.0 | MIT | [LICENSE](third-party/notices/recharts__LICENSE) |
| shadcn | 4.18.0 | MIT | [LICENSE.md](third-party/notices/shadcn__LICENSE.md) |
| tailwind-merge | 3.6.0 | MIT | [LICENSE.md](third-party/notices/tailwind-merge__LICENSE.md) |
| tailwindcss | 4.2.1 | MIT | [LICENSE](third-party/notices/tailwindcss__LICENSE) |
| tw-animate-css | 1.4.0 | MIT | [LICENSE](third-party/notices/tw-animate-css__LICENSE) |
| typescript | 5.9.3 | Apache-2.0 | [LICENSE.txt](third-party/notices/typescript__LICENSE.txt) |
| vinext | 1.0.0-beta.5 | MIT | [LICENSE](third-party/notices/vinext__LICENSE) |
| vite | 8.0.13 | MIT | [LICENSE.md](third-party/notices/vite__LICENSE.md) |
| wrangler | 4.92.0 | MIT OR Apache-2.0 | 包内未单列许可文件；发布元数据无对应提交标识，分发前需补核 |

## 间接依赖与原生平台

`third-party/npm-dependencies.json` 记录 package-lock 中的版本、许可证、开发／可选标志；标志表示包管理器归类，不是最终打包分析。锁文件中也包含 MPL-2.0、LGPL、CC-BY 等许可，不能把全部依赖统称为 MIT。特别是 sharp/libvips、resvg/OG、lightningcss、caniuse-lite 等组件，需要结合实际分发内容处理其声明和要求。

Rust 依赖版本由各 Cargo.lock 锁定；`third-party/rust-dependencies.json` 记录本次从本机已下载的对应 crate 清单或 crates.io 对应版本取得的许可元数据；在线补齐的项记录来源 URL。Android 的 AndroidX、Material 等依赖由 Gradle 声明；Apple／华为／Android SDK 与系统框架的分发条件由各自提供方确定，SDK 不随源码公开。

本轮只准备源码，不提供安装包。每种二进制、服务器部署包和独立 CLI 的实际依赖、NOTICE、源码提供及再分发要求，需要在该产物发布前按实际内容再核对；本表不能替代逐产物的分发检查。
