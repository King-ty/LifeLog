# 离线记录基准

在项目根目录运行。只测合成记录，Playwright 使用全新上下文，所有页面请求由本地构建产物响应，禁用服务工作线程与仓库网络。两次测试均使用同一版测量脚本。保留原始 JSONL，每行对应一档。

```sh
node --experimental-strip-types scripts/benchmark-mixed.mjs 1000,10000,50000 7
mkdir -p work/lifelog-goal/baseline
git archive c9dd341 app components hooks lib locales scripts/fixtures scripts/performance-browser package.json tsconfig.json | tar -x -C work/lifelog-goal/baseline
cp scripts/performance-browser/main.tsx work/lifelog-goal/baseline/scripts/performance-browser/main.tsx
node_modules/.bin/vite build --config work/lifelog-goal/baseline/scripts/performance-browser/vite.config.mjs
node scripts/benchmark-clicks.mjs --original
node_modules/.bin/vite build --config scripts/performance-browser/vite.config.mjs
node scripts/benchmark-clicks.mjs
```

独立函数基准用 mixed-v1 原始样本，额外一条进行中计时。点击基准取前 1,000 条及其关联集合，去掉进行中计时，新增记录只改变历史。固定上海时区，2026-09-02 开始，用户动作间隔由模拟时钟控制，测量用浏览器性能时钟。每档预热一次，然后启停 22 对，其中额外推进两次 16 分钟以触发到期保护。另预热后循环访问三页各 10 次。重载后重新读取完整工作区，核对总数、唯一 ID 和 23 条正时长的停表记录。

- `summary` 每个数组依次为样本数、中位数和 P95（毫秒，向上取整选序）。普通组排除实测有快照写入的操作，Due 列出快照组，Mixed 保留全部样本。Commit 从调用 DOM 点击至收到本机提交通知，其余从点击至提交后两帧，导航从点击至两帧。冷启动 cold 从模块就绪至首次检测到计时界面。导航不代表异步数据已全部载入。
- `rows` 按次列出 IndexedDB API 读写次数及直接承载的计时正文数。备份字符串、日志、基线等分别按键计次，不重复计入正文数。heapMiB 采自每次测量结束后的 Chromium JS 堆，最大采样值不代表进程峰值。时间测量不含堆查询。所有比较均须同时检查路径是否仍有隐含扫描。

## 月份索引与增量写入

原始结果见 [改动前](clicks-c9dd341.jsonl)、[改动后](clicks-incremental.jsonl) 与 [CLI 独立进程](cli-recording.jsonl)。同机离线样本，单位为毫秒。点击列按中位数 / P95 列出，不含到期保护组。下面的读写量仅指计时正文，浏览器仍会读取本地版本和关联资料等元数据。

| 历史条数 | 开始到两帧 | 结束到两帧 | 结束到提交中位数 | 含保护的两次结束 | 重开条数 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 50,000 基线 | 305 / 324 | 307 / 313 | 246 | 919、964 | 50,023 |
| 1,000 | 36 / 40 | 25 / 40 | 5 | 34、42 | 1,023 |
| 10,000 | 26 / 39 | 25 / 41 | 4 | 40、40 | 10,023 |
| 50,000 | 24 / 40 | 35 / 40 | 5 | 39、41 | 50,023 |

5 万条时，热启动作首次读写计时正文分别为 0 / 1 条（开始）和 1 / 1 条（结束）。相同负载下重复访问记录、回顾、设置的中位数分别从 44、267、220 降至 29、32、29。页面冷启动 317 毫秒，JS 堆最大采样值 63.8 MiB。上述结果包含浏览器渲染调度波动，到期保护样本较少，只列观测值。

运行 `node --experimental-strip-types scripts/benchmark-cli-recording.mjs` 可复测本地目录。每次操作新起一个 Node 进程。每档测 5 对普通启停，之后比对历史文件。冷启动包含建索引和首次保护备份，成本会随历史增长。期间仅产生一次备份，历史字节均未变化。

| 历史条数 | 首次含备份 | 日常开始中位数 / P95 | 日常结束中位数 / P95 |
| ---: | ---: | ---: | ---: |
| 1,000 | 314.6 | 160.4 / 190.6 | 163.0 / 165.6 |
| 10,000 | 958.0 | 164.9 / 198.4 | 186.6 / 206.3 |
| 50,000 | 3,413.7 | 165.0 / 189.8 | 172.0 / 193.5 |

这些数字仅覆盖合成数据和上述本机环境。全量导出、首次接入、索引修复、原生文件备份和合并另有成本。真机的文件系统、IPC、系统休眠和权限仍须单独验证。

## 原生小组件

在 macOS 上准备 Xcode、Rust 及 `native/ios-widget-store` 的离线 Cargo 依赖后运行
`node --experimental-strip-types scripts/check-ios-widget-runtime.mjs --benchmark`。
这条命令先跑正确性检查，再用 Swift 优化构建、JavaScriptCore 和 Rust 文件存储测量小组件动作。只在新的临时目录创建合成记录，成功时自动清理。省略 `--benchmark` 则只跑正确性检查。

[本机测量样本](widget-recording.jsonl) 的单位为毫秒。每档先由 CLI 完成一次启停并建立索引和保护备份（其中首次开始为 `coldWithBackup`），再单列组件首次刷新，最后测 10 对独立启停。定时区间各为 65 秒，使用合成时间戳。中位数和 P95 按最近秩次计算，10 次时 P95 即最大值。计时仅覆盖原生请求到操作返回，之后核对每一条的 ID、起止时刻、索引计数和所有原始文件的字节。未计入真机唤醒、桌面系统调度和界面刷新。

| 历史条数 | 首次刷新 | 开始中位数 / P95 | 停止中位数 / P95 |
| ---: | ---: | ---: | ---: |
| 1,000 | 189 | 120 / 138 | 119 / 146 |
| 10,000 | 169 | 116 / 239 | 119 / 146 |
| 50,000 | 88 | 119 / 145 | 118 / 126 |
