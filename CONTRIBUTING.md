# 参与开发

LifeLog 使用 MIT 许可证；第三方依赖和随附的第三方文件保留各自许可。提交贡献表示你有权提供这些内容，并同意按本项目许可证提供。

## 开发

使用 Node.js 22.13+ 与 npm，运行 `npm ci`、`npm run dev`。原生构建需要 Rust 和对应 SDK，见 [平台构建](docs/ALL-PLATFORMS.zh-CN.md)。

从 `main` 创建 `feat/<topic>`、`fix/<topic>` 或 `docs/<topic>` 分支。提交只包含相关文件；PR 说明触发场景、修改后的行为和验证结果。不强推共享分支，不复制私有前身仓库的历史。

## 数据与隐私

源码仓库与个人记录仓库分开。只用合成记录复现问题，不提交备份、数据库、签名文件、设备标识、私人地址或访问令牌。截图、日志须先人工脱敏；`.gitignore` 不能清除已经提交的内容。建议在本仓库设置自己的 GitHub 隐私提交邮箱，而不是机器自动生成的地址。

## 检查

改动时间记录、同步、备份、CLI 或 Skill 后，按[设备验收计划](docs/DEVICE-ACCEPTANCE-PLAN.zh-CN.md)准备隔离样本，选取受影响平台复测。区分脚本检查、模型对话、模拟服务、模拟器和真机。只提交脱敏后的复现步骤和结论，个人数据与本机测试输出留在仓库之外。

单元测试位于 `tests/unit/`（公共测试数据在 `tests/fixtures/`），Playwright 端到端用例位于 `tests/e2e/`。应用变化运行 `npm run lint`、`npm run check`、`npm test`。界面核心流程变化另跑 `npm run test:ui`（需要本机安装 Chrome 或设置 `CHROME_PATH`，直接测试 `dist-web` 构建产物）和 `npm run test:e2e`（`tests/e2e/` 下的 Playwright 端到端用例，首次运行先执行 `npx playwright install chromium`；自动重新构建 `dist-web` 并用 Chromium 跑，CI 作为独立 `e2e` 任务执行；本机安装 WebKit／Firefox 后可用 `npm run test:e2e:all` 跨内核回归；用例约定与排错见 [Web 端测试与部署手册](docs/WEB-TESTING.zh-CN.md)）。发布候选运行 `npm run verify`，包括源码隐私模式、文档链接、类型、语言资源、平台边界、版本映射、共享测试、流程子集，以及 Web、桌面、Android、iOS、鸿蒙五种前端的构建和资源核验。修改 `src-tauri`／`native` 时运行 `npm run desktop:test`，CI 也会在原生代码变更时自动执行 Rust 单元测试。

CI 使用只读仓库权限，不需要个人记录仓库令牌、签名私钥或真实设备。自动检查通过不代表所有平台的实际通知、休眠和小组件交互均通过。不要为低风险文案修改增加镜像实现的测试；存储、恢复、时间边界和并发同步变化应补充有意义的回归。

## 代码约定

通过 `getPlatform()` 使用存储、通知、文件、凭据和生命周期能力；原生 SDK 调用留在 `lib/platform` 与宿主中。实体更新复用共享事务，不能绕过 CAS、备份或冲突保留。新增文案使用 `useI18n().tr`，补齐中英文资源，不翻译用户内容；见 [国际化](docs/I18N.zh-CN.md)。

版本同时更新 `release-candidate.json` 和平台版本映射，保持包名／数据路径兼容。不要只更新显示版本。资源生成后通过 `build:check` 校验。

## 反馈

使用 [Issue](https://github.com/King-ty/LifeLog/issues) 提供版本、平台、安装来源、复现步骤与期望结果。安全问题参见 [SECURITY.md](SECURITY.md)，不要公开提交可利用的私人信息。
