# 记录性能基准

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

## Web 开启自动同步时的额外开销

[优化前](web-auto-old.jsonl)和[优化后](web-auto-delta.jsonl)使用相同的浏览器脚本，每档开始、结束各 5 次。模拟的 GitHub 分支在本机，已有完整且已确认的基线，期间没有别的设备提交。每次操作都校验两次请求（读取分支和按预期 HEAD 提交）、单个文件的路径与正文。重载后检查全部记录、已确认的基线和待上传状态。**这里不含真实网络与 GitHub 服务耗时。**

| 历史条数 | 点击至本地确认（优化后） | 点击至同步确认（优化前） | 点击至同步确认（优化后） | 每次全表读取次数 |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 4 / 4 | 283 / 276 | 32 / 30 | 5 → 0 |
| 10,000 | 4 / 4 | 1,870 / 1,858 | 32 / 30 | 5 → 0 |
| 50,000 | 3 / 4 | 9,042 / 8,927 | 33 / 33 | 5 → 0 |

每格按开始 / 结束列出毫秒中位数。localMs 为首次本机变更通知，ackMs 为已接受提交且清空待传标记的通知。scans 和 byId 分别统计 entries 对象存储的批量读取或游标、按键读取，未计索引的范围查询。maxDelayMs 是 10 毫秒定时器观测到的最大间隔，仅供观察页面停顿。首次接入、远端有变化、混合修改、旧版索引或上次回执待核实时仍走完整校验。

在独立目录重放对照组，再在当前分支运行优化版。需要安装项目依赖和 Playwright Chromium。

```sh
mkdir -p work/lifelog-goal/pre-auto
git archive 226f4441b9b315bdbb4f8a4137a3e00bbafa0ce8 | tar -x -C work/lifelog-goal/pre-auto
cp scripts/performance-browser/main.tsx work/lifelog-goal/pre-auto/scripts/performance-browser/
cp scripts/benchmark-auto-sync.mjs work/lifelog-goal/pre-auto/scripts/
(cd work/lifelog-goal/pre-auto && ../../../node_modules/.bin/vite build --config scripts/performance-browser/vite.config.mjs && node scripts/benchmark-auto-sync.mjs 1000,10000,50000 5)
node_modules/.bin/vite build --config scripts/performance-browser/vite.config.mjs
node scripts/benchmark-auto-sync.mjs 1000,10000,50000 5
```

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
