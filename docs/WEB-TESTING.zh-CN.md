# Web 端测试与部署手册

网页版是全部平台共享同一套 React 界面的“主战场”：共享逻辑、界面流程和双端同步规则都在这里自动化覆盖，原生端只需补宿主差异。本文记录三层测试的分工、写用例的约定、踩过的坑，以及部署到 GitHub Pages 的步骤。

## 按天存储和跨端回归

在新建的浏览器配置中按[设备验收计划](DEVICE-ACCEPTANCE-PLAN.zh-CN.md)恢复 D0。固定上海时区，从 2026 年 9 月 18 日开始核对。下面是待复测步骤。

1. **DAY-01 至 03**　断网刷新，核对跨午夜记录两天各 30 分钟。把 19 日凌晨补记的活动移到 08:30，重开后核对同一 ID、同日其他记录和删除标记。浏览器使用 IndexedDB。需要检查日文件时，在同步后的专用测试分支核对 `entries/2026/09/`。
2. **BAK-01 至 04**　取消一次下载确认，再实际下载并用另一独立配置恢复 ZIP。检查文件确已落盘、原数据可恢复，损坏文件不会替换工作区。
3. **SYN-09、AGT-04**　电脑 CLI 写入并同步后再让浏览器同步。用网页编辑阅读结束时间并回传，CLI 按 ID 查回。另测两端离线修改同一日的不同记录及同一字段。区分模拟服务与真实仓库的结果。

用以下命令复测离线、备份、首次下载、临时计时和冲突界面。跨设备实测和 Agent 对话另记。

```sh
npm run test:e2e:all -- tests/e2e/data-offline.spec.ts tests/e2e/restore-review.spec.ts tests/e2e/sync-conflicts.spec.ts tests/e2e/first-download.spec.ts tests/e2e/temporary-timers.spec.ts --workers=2
```

2026-12-31 在 `6b3016e` 的前端上复测了上述 5 个文件，Chromium、WebKit 和 Firefox 各通过 20 项。同步场景使用模拟远端。首次运行需先安装下方列出的浏览器。

## 三层测试的分工

| 层级         | 命令               | 位置                    | 适合验证                                                                                                  |
| ------------ | ------------------ | ----------------------- | --------------------------------------------------------------------------------------------------------- |
| 共享单元测试 | `npm test`         | `tests/unit/*.test.mjs` | 纯逻辑与协议：计时取整、重叠与拆分合并、备份解析与拒绝、三方合并与冲突、CLI、i18n 资源、平台边界          |
| 界面冒烟     | `npm run test:ui`  | `scripts/smoke-web.mjs` | 直接驱动无头 Chrome 打开 `dist-web`，零额外依赖；验证构建产物能启动、语言按需加载、新版本提示与刷新更新等 |
| 端到端       | `npm run test:e2e` | `tests/e2e/*.spec.ts`   | 真实浏览器完整操作流程：点击、表单、弹窗、导航、离线、模拟远端同步                                        |

选择原则：能用纯函数表达的逻辑放 `tests/unit`（快、定位准）；涉及渲染、焦点、弹窗层级、响应式布局或浏览器存储／Service Worker 的放 `tests/e2e`。改动共享界面后，至少跑 `npm run lint && npm run check && npm test` 和受影响的 E2E spec；发布候选跑 `npm run verify`。

```bash
# 首次运行安装浏览器
npx playwright install chromium

# 跑单个文件或按标题过滤
npx playwright test tests/e2e/plan-habits.spec.ts --project=chromium
npx playwright test tests/e2e/plan-habits.spec.ts --project=chromium -g "自动带出"

# 跨内核回归（需先 npx playwright install webkit firefox）
npm run test:e2e:all
```

CI 中每个 PR 在 Chromium 跑全部 E2E（独立 `e2e` 任务）；WebKit 与 Firefox 由 `Cross-browser web end-to-end tests` 工作流每周一及手动运行（WebKit 最接近 macOS／iOS 的 WKWebView 宿主）。

## 写 E2E 用例的约定

复用 `tests/e2e/helpers.ts`，不要各自造轮子：

- **固定时钟**：`openApp(page)` 用 `page.clock.install` 把“今天”固定为 `TEST_TODAY`（2026-09-21，周一上午 10:00，Asia/Shanghai），时钟自然走动。这样用例不受真实运行时刻影响（例如半夜跨日），每日重复日程也能铺满整周。
- **跨分钟边界**使用真实经过时长。用 `page.clock.setFixedTime` 固定起止，例如 10:15:58 到 10:16:03 只过了 5 秒，需要短计时确认。见 `parallel-timers.spec.ts`。
- **按可访问名称定位**：用 `getByRole('button' | 'combobox' | 'row', { name })`，名称写**界面实际显示文案**（`locales/zh-CN.ts` 的值），不是源码里的消息键——例如源码键 `记录关联任务` 在界面上是 `记录关联待办`。下拉选择器统一用 `pickOption(page, 触发名, 选项名)`。
- **可访问名优先于 CSS 类**：只在确无语义节点时（如 `.timer-clock`、`.project-card`）才用类名。
- **模拟远端同步**：用 `tests/e2e/fake-remote.ts` 的 `FakeRemote`，在内存中实现 GitHub／Gitee 接口（含真实 blob SHA-1 校验），通过 `remote.install(context)` 注入浏览器上下文；一个 `FakeRemote` 可挂多个隔离 context 模拟多台设备。需要阻断 Service Worker 时创建 context 传 `serviceWorkers: 'block'`。
- **离线与 PWA**：用 `context.setOffline(true/false)` 切换网络；验证离线切换语言等依赖预缓存的场景时不要禁用 Service Worker。
- **移动端布局**：`page.setViewportSize({ width: 390, height: 844 })`，底部导航为 `getByRole('navigation', { name: '主导航' })`；同时用 `expectNoHorizontalOverflow(page)` 断言无意外横向溢出。
- **新用例要做反向验证**：修复 bug 时写完回归用例，先临时还原修复（如 `git stash push <修复文件>`）确认用例在旧代码上**确实失败**，再恢复，避免写出假阳性用例。

## 踩过的坑

| 现象                                                   | 原因                                                                    | 处理                                                                |
| ------------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 本地 `npm run test:e2e` 提示端口已占用 | 独立构建不会复用其他预览服务器 | 指定空闲端口，例如 `LIFELOG_E2E_PORT=4174 npm run test:e2e` |
| `getByRole('combobox', { name: '<源码键>' })` 一直等待 | 界面显示文案与源码消息键不同                                            | 以失败产物 `error-context.md` 中的可访问树为准                      |
| 计时跨分钟后仍弹出确认 | 真实时长不足 60 秒 | 单测固定起止，分别覆盖边界前后，避免依赖运行时速度 |
| 弹窗里的按钮点不到                                     | 目标在滚动容器折叠区或弹窗未完全展开                                    | 先 `scrollIntoViewIfNeeded`，必要时先点展开按钮（如「标签与关联」） |
| 用例通过但其实没测到修复                               | 断言写松或前置状态没构造出来                                            | 在改动前代码上跑一次确认失败                                        |

失败后 Playwright 会在 `test-results/` 留下截图、`error-context.md` 与 `trace.zip`（`npx playwright show-trace <trace.zip>` 可回放），排查完删除 `test-results/`。

## 部署到 GitHub Pages

网页版是纯静态单页应用（输出 `dist-web`），两种发布方式：

1. **本仓库自带的 Pages 工作流**：仓库设置中把 Pages 来源选为 GitHub Actions 后，手动运行 `Deploy static web app to GitHub Pages`。工作流会自动把 `TIMEFLOW_WEB_BASE` 设为 `/<仓库名>/` 并执行 `npm run build:check`。只支持手动触发。
2. **发布到独立部署仓库**（例如单独建一个公开仓库托管页面）：本地构建后把 `dist-web` 推到目标仓库的 `gh-pages` 分支。

   ```bash
   # 项目页子路径必须与仓库名一致，否则资源 404
   TIMEFLOW_WEB_BASE=/<仓库名>/ npm run build
   npm run build:check -- dist-web

   TMP=$(mktemp -d)
   cp -R dist-web/. "$TMP/" && touch "$TMP/.nojekyll"
   git -C "$TMP" init -q -b gh-pages && git -C "$TMP" add -A
   git -C "$TMP" commit -q -m "Deploy web build from LifeLog@$(git rev-parse --short HEAD)"
   git -C "$TMP" push --force <目标仓库地址> gh-pages:refs/heads/gh-pages
   rm -rf "$TMP"
   ```

   单提交强推可保持部署仓库历史干净；`.nojekyll` 避免 Pages 忽略下划线开头的文件。

**核对线上版本**：Pages 发布通常有十几秒延迟，轮询比对 `buildId` 确认真的生效，而不是只看 push 成功：

```bash
grep -o '"buildId": "[^"]*"' dist-web/lifelog-build.json
curl -s "https://<用户名>.github.io/<仓库名>/lifelog-build.json?t=$(date +%s)" | grep -o '"buildId": "[^"]*"'
```

注意：同一 `*.github.io` 域名下的项目页共享浏览器存储（含站点内记住的令牌），公开使用时建议绑定独立域名，或不要在共享域名下勾选记住令牌。修改前端代码的 PR 合并后，记得重新部署网页版。
