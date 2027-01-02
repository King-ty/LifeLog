**[English](CONTRIBUTING.md)**

# 参与开发

LifeLog 使用 MIT 许可证；第三方依赖和随附的第三方文件保留各自许可。提交贡献表示你有权提供这些内容，并同意按本项目许可证提供。

## 开发

使用 Node.js 22.13+、npm 和 Rust。在仓库根目录运行 `rustup target add wasm32-unknown-unknown`、`npm ci` 和 `npm run dev`。原生 SDK 和分发要求见 [平台构建](docs/zh-CN/BUILD.md)。

从 `main` 创建 `feat/<topic>`、`fix/<topic>` 或 `docs/<topic>` 分支。提交只包含相关文件；PR 说明触发场景、修改后的行为和验证结果。不强推共享分支，不复制私有前身仓库的历史。

## 数据与隐私

源码仓库与个人记录仓库分开。只用合成记录复现问题，不提交备份、数据库、签名文件、设备标识、私人地址或访问令牌。截图、日志须先人工脱敏；`.gitignore` 不能清除已经提交的内容。建议在本仓库设置自己的 GitHub 隐私提交邮箱，而不是机器自动生成的地址。

## 文档同步

英文是默认入口。`docs/en/` 与 `docs/zh-CN/` 同名配对，根目录 README、CONTRIBUTING、CHANGELOG、SECURITY 与同名 `.zh-CN.md` 配对。新增、修改、移动和删除时在同一个 PR 同步两种语言，首行互链，优先链接同语言内容。`docs/testing/` 的验收、平台测试和性能手册仅用中文。不重复提交历史测试报告或性能日志。

运行 `npm run docs:check` 检查文件配对、语言入口和本地链接。PR 会比较两种语言的改动。纯单语拼写修正时，在 PR 正文单独写一行 `Docs-translation-reviewed:`，紧接具体原因。此声明仅用于另一版已核对且内容无需变更的情况。人工核对命令、版本、链接和风险提示。README 对应开发版，标清正式版差异，Release 使用对应标签下的文档。

## 检查

改动时间记录、同步、备份、CLI 或 Skill 后，按[设备验收计划](docs/testing/ACCEPTANCE.md)准备隔离样本，选取受影响平台复测。区分脚本检查、模型对话、模拟服务、模拟器和真机。只提交脱敏后的复现步骤和结论，个人数据与本机测试输出留在仓库之外。

单元测试位于 `tests/unit/`（公共测试数据在 `tests/fixtures/`），Playwright 端到端用例位于 `tests/e2e/`。应用变化运行 `npm run lint`、`npm run check`、`npm test`。界面核心流程变化另跑 `npm run test:ui`（需要本机安装 Chrome 或设置 `CHROME_PATH`，直接测试 `dist-web` 构建产物）和 `npm run test:e2e`（`tests/e2e/` 下的 Playwright 端到端用例，首次运行先执行 `npx playwright install chromium`；自动重新构建 `dist-web` 并用 Chromium 跑，CI 作为独立 `e2e` 任务执行；本机安装 WebKit／Firefox 后可用 `npm run test:e2e:all` 跨内核回归；用例约定与排错见 [Web 测试手册](docs/testing/WEB.md)）。发布候选运行 `npm run verify`，包括源码隐私模式、文档链接、类型、语言资源、平台边界、版本映射、共享测试、流程子集，以及 Web、桌面、Android、iOS、鸿蒙五种前端的构建和资源核验。修改 `src-tauri`／`native` 时运行 `npm run desktop:test`，CI 也会在原生代码变更时自动执行 Rust 单元测试。

CI 使用只读仓库权限，不需要个人记录仓库令牌、签名私钥或真实设备。自动检查通过不代表所有平台的实际通知、休眠和小组件交互均通过。不要为低风险文案修改增加镜像实现的测试；存储、恢复、时间边界和并发同步变化应补充有意义的回归。

## 代码约定

已替换的实现放在 `legacy/`，仅用于显式对照测试。生产代码和 CLI 元数据禁止导入该目录。运行 `npm run platform:check` 检查源码依赖。前端和小组件构建也会拒绝解析到该目录的模块。另用合成输入和预期结果保留独立回归用例，确保将来移除对照代码后仍可验证。

通过 `getPlatform()` 使用存储、通知、文件、凭据和生命周期能力；原生 SDK 调用留在 `lib/platform` 与宿主中。实体更新复用共享事务，不能绕过 CAS、备份或冲突保留。新增文案使用 `useI18n().tr`，补齐中英文资源，不翻译用户内容。

版本同时更新 `release-candidate.json` 和平台版本映射，保持包名／数据路径兼容。不要只更新显示版本。资源生成后通过 `build:check` 校验。

## 反馈

使用 [Issue](https://github.com/King-ty/LifeLog/issues) 提供版本、平台、安装来源、复现步骤与期望结果。安全问题参见 [安全指引](SECURITY.zh-CN.md)，不要公开提交可利用的私人信息。

## 国际化

支持简体中文与英文，默认跟随系统；可在数据与设置中手动选择。偏好保存在本设备，不随工作区同步。语言切换不修改记录、计时开始点或时区。

资源在 `locales/zh-CN.ts`、`locales/en.ts`，共享 `lib/i18n` 的语言解析、翻译及格式化。中文文案同时作为消息键与兜底语言，随首屏打包；英文词典在界面需要英文时通过 `lib/i18n/load-locale.ts` 按需加载（网页版由 Service Worker 预缓存，离线可切换），加载失败时回退中文。CLI、小组件运行时与测试在启动时调用 `provideEnglishCatalog` 直接注册英文词典。React 文案通过 `useI18n().tr`；原生菜单使用同一资源生成标签。系统原生选择器与权限窗口的语言由系统决定。

中文原文也是键名时，在 `locales/zh-CN.ts` 中只写一次字符串。仅既有异名条目保留键和值的组合。同步补齐 `locales/en.ts` 中对应的英文，不要改变既有条目顺序。

- 分类、标签、记录和用户输入保持原文，不经过自动翻译。
- 动态文本用参数和复数规则，避免拼接不同语言的语序。
- 控制值使用稳定 ID，不能用译文作为业务判断。
- 新错误提供稳定代码和安全参数，在显示边界翻译；未知系统诊断保留原文。
- 不把翻译或用户内容拼入 HTML；无需联网下载语言包。

CLI 使用 `--lang en`／`--lang zh-CN`，或 `TIMEFLOW_LANG`。JSON 协议字段不随界面语言变化。日期仍使用 24 小时制，语言与时区是独立选择。

运行 `npm run i18n:check`、`npm run check` 和相关回归。添加语言需同时更新资源、解析、选择入口和 CLI，并检查小屏及长文本；不要用类型断言绕过缺失翻译。

## 源码检查与导出

`npm run privacy:check` 扫描当前跟踪文件和未忽略的新文件；`-- --committed` 只扫描 HEAD 文件树。检查常见令牌、私钥头、凭据 URL、个人主目录、部署标识及不应入库的签名／数据文件。输出只含路径、行号和规则，隐藏匹配值。

扫描有范围限制：它不能保证发现任意格式的秘密、自然语言私人内容或图片中的文字，也不扫描 GitHub 服务器附件和外部副本。提交前仍需人工审查。MIT／依赖许可证中的公开作者归属不等同私人凭据，不能因脱敏删除必要的第三方声明。

README 截图放在 `docs/screenshots/`。Web 和桌面构建会复制整个 `public/` 目录，因此请勿把文档图片放在那里。新增或替换截图时，只使用合成记录，人工核对画面和图片元数据，再更新 [`reviewedScreenshots`](scripts/source-privacy.mjs) 中对应路径的 SHA-256。

`npm run verify` 包含上述检查和共享工程门禁。CI 的前置扫描在安装依赖前进行，仅授予只读仓库权限。新增文件、图片、日志和测试夹具都需保持可公开。

导出前确保 Git 工作区干净、目标父目录存在，目标目录不存在：

```sh
npm run source:export -- /path/to/new-source-export
```

导出器只取当前 Git 文件树，产生源码目录、ZIP、逐文件 SHA-256 清单和压缩包摘要。没有 `.git`、旧提交、作者身份、分支、标签、忽略文件或本机签名配置；拒绝符号链接、子模块及改变归档内容的 attributes。不要把整个开发目录压缩上传。

新仓库从独立源码开始，不合并私有前身历史。已经泄露的真实凭据需要撤销／轮换，删除文件不能使其失效。发布安装包时还要单独审查包内资源、日志、签名与第三方声明；源码检查不等于安装包发布许可。
