# 记录性能基准

## Agent CLI 日常读写

在项目根目录执行以下命令。所有脚本只使用临时合成数据。第二项使用桌面应用的 Rust 存储实现、两个 CLI 客户端和本机临时 Git 仓库。构建要求与下方月索引测试相同。

```sh
node --experimental-strip-types scripts/benchmark-cli-agent.mjs
cargo build --manifest-path native/ios-widget-store/Cargo.toml --locked --release --example recording_sync --target-dir work/recording-sync-target
node --experimental-strip-types scripts/check-agent-interop.mjs
```

对照 1 天 30 条和 30 年 328,710 条。首次无索引的 `cold` 单列。其余阶段分别启动 Node 进程 7 次，计入进程启动、加锁、输入输出和文件持久化。预览与提交各执行一次，耗时分开报告。输出读取正文的调用次数、不同日文件数、字节数、月份索引读取次数和日文件写入次数。只统计成功读取的正文，未计目录元数据和操作系统块缓存。核对范围选择以及实际结果，避免将某台机器的耗时用作性能门槛。

`check-agent-interop.mjs` 验证本机原生存储与 CLI 交替编辑、回执重放、同一日不同 ID 的双端合并和同字段冲突。它不测窗口、真实远端或模型行为。跨午夜补记、授权及多设备人工复测见[设备验收计划](../DEVICE-ACCEPTANCE-PLAN.zh-CN.md)。

## Web 计时与查询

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

下表保留增加上传确认前的历史结果。[优化前](web-auto-old.jsonl)和[优化后](web-auto-delta.jsonl)使用相同的浏览器脚本，每档开始、结束各 5 次。模拟的 GitHub 分支在本机，已有完整且已确认的基线，期间没有别的设备提交。每次操作都校验两次请求（读取分支和按预期 HEAD 提交）、单个文件的路径与正文。重载后检查全部记录、已确认的基线和待上传状态。**这里不含真实网络与 GitHub 服务耗时。**

| 历史条数 | 点击至本地确认（优化后） | 点击至同步确认（优化前） | 点击至同步确认（优化后） | 每次全表读取次数 |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 4 / 4 | 283 / 276 | 32 / 30 | 5 → 0 |
| 10,000 | 4 / 4 | 1,870 / 1,858 | 32 / 30 | 5 → 0 |
| 50,000 | 3 / 4 | 9,042 / 8,927 | 33 / 33 | 5 → 0 |

每格按开始 / 结束列出毫秒中位数。localMs 为首次本机变更通知，ackMs 为已接受提交且清空待传标记的通知。scans 和 byId 分别统计 entries 对象存储的批量读取或游标、按键读取，未计索引的范围查询。maxDelayMs 是 10 毫秒定时器观测到的最大间隔，仅供观察页面停顿。首次接入、远端有变化、混合修改、旧版索引或上次回执待核实时仍走完整校验。

当前版本的 Web 与下文的文件端性能脚本都从已确认的私有仓库开始。每次自动上传校验三次模拟 API 请求，依次为读取分支、查询仓库可见性和提交一条记录。文件端使用真实 Rust 文件存储，模拟服务商 API。原生 Git 传输另见 [Git 联测](../../native/README.md)。

在独立目录重放对照组时，使用当时的模拟请求和测试数据。再在当前分支运行新版。需要安装项目依赖和 Playwright Chromium。

```sh
mkdir -p work/lifelog-goal/pre-auto
git archive 226f4441b9b315bdbb4f8a4137a3e00bbafa0ce8 | tar -x -C work/lifelog-goal/pre-auto
git show 95bd663:scripts/performance-browser/main.tsx > work/lifelog-goal/pre-auto/scripts/performance-browser/main.tsx
git show 95bd663:scripts/benchmark-auto-sync.mjs > work/lifelog-goal/pre-auto/scripts/benchmark-auto-sync.mjs
(cd work/lifelog-goal/pre-auto && ../../../node_modules/.bin/vite build --config scripts/performance-browser/vite.config.mjs && node scripts/benchmark-auto-sync.mjs 1000,10000,50000 5)
node_modules/.bin/vite build --config scripts/performance-browser/vite.config.mjs
node scripts/benchmark-auto-sync.mjs 1000,10000,50000 5
```

## 文件端开启自动同步时的额外开销

用独立 Node 进程驱动打包应用共用的 Rust 文件存储和 TypeScript GitHub 客户端，每档创建新的临时目录。只使用合成记录和内存中的 GitHub 应答。先初始化索引，再按同一 ID 开始、结束，最后通过独立的完整读取逐一比对本机文件、已确认的共同版本和模拟仓库内容。原始测量后在脚本中增加了 CLI 互读断言，另以 1 千条验证同一目录可打开刚保存的记录。

只有分支、仓库、工作区、已确认版本和权限均未变，且待传内容仅含不超过 100 个计时记录 ID 时，GitHub 自动上传才尝试按变更提交。文件端在锁内重新读取涉及的原始月份、目标月份和关联资料，校验之前的版本，保留待确认内容，释放文件锁再请求提交。回执落地前重新比较目录版本和选中的文件。期间有写入时交给原有三方合并。Web 端按 IndexedDB 的待传 ID 校验，确认时只清除对应版本。首次同步、旧版本信息不足、远端已变、混合变更和回执不明时，仍会完整核对。手动同步、文件端无待传内容时对外部编辑的检查，以及 Gitee 多文件提交也保留原有完整核对流程。月度校验信息仅存在本机，Git 存储的 JSON 格式不变。

[调整前](native-auto-old.jsonl)每档 1 对，[调整后](native-auto-delta.jsonl)每档 5 对。两组均在本机模拟每次一个远端文件、两次请求。对照组 5 万条运行期间本机曾有明显的内存和磁盘竞争，耗时保留在原始数据中，不据此计算加速倍数。1 万条调整后的一次本地停止耗时 1,580 毫秒，保留该次原始值。表中只在同组内统计中位数。

| 历史条数 | 每次要求完整工作区的调用次数 | 首对启停每次累计返回正文数 | 调整后开始 / 结束的后台同步中位数 | 第一次开始含到期保护 | 后四次开始中位数 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 16 → 0 | 13,016 → 6 | 354 / 319 | 239 | 144.5 |
| 10,000 | 16 → 0 | 130,016 → 6 | 268 / 321 | 977 | 135 |
| 50,000 | 16 → 0 | 650,016 → 6 | 249 / 294 | 4,565 | 106.5 |

耗时单位为毫秒。localMs 从调用计时动作起到本地提交返回，syncMs 从随后调用自动同步到拿到已确认状态，refreshMs 为额外再读一次近期视图。full 计同步和额外刷新期间的整库读、整库提交、需要完整快照的目录读取和索引重建调用。entries 累计计算在本机进程间重复返回的记录正文。replies 是这些本机 JSON 应答的 UTF-16 代码单元数。计数不包含建库和最后的全量核对。每对启停新增一条近期记录，第五对每次累计返回 30 条。定时保护副本到期时文件端仍需要完整读取。这里没有屏幕渲染或真实网络耗时，不能直接与浏览器点击数据比较。

先跑一千条，后续按需改为 `1000,10000,50000`。生成几万个独立文件并落盘可能耗时较长。建议让对照与新版本分开运行。

```sh
export CARGO_TARGET_DIR="$PWD/work/recording-sync-target"
cargo build --manifest-path native/ios-widget-store/Cargo.toml --locked --release --example recording_sync
node --max-old-space-size=4200 --experimental-strip-types scripts/benchmark-native-sync.mjs 1000 5 --require-delta
```

如需测量月索引恢复，请使用下文的[月索引专项测试](#月索引专项测试)。

对照组使用启用文件端增量上传前的应用代码。沿用上面的存储驱动程序，旧客户端只调用原有接口。

```sh
mkdir -p work/lifelog-goal/pre-native/work/recording-sync-target/release/examples
git archive 3891fa3 | tar -x -C work/lifelog-goal/pre-native
git show 95bd663:scripts/benchmark-native-sync.mjs > work/lifelog-goal/pre-native/scripts/benchmark-native-sync.mjs
cp "$CARGO_TARGET_DIR/release/examples/recording_sync" work/lifelog-goal/pre-native/work/recording-sync-target/release/examples/
(cd work/lifelog-goal/pre-native && node --max-old-space-size=4200 --experimental-strip-types scripts/benchmark-native-sync.mjs 1000 1)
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

## 原生小组件

在 macOS 上准备 Xcode、Rust 及 `native/ios-widget-store` 的离线 Cargo 依赖后运行
`node --experimental-strip-types scripts/check-ios-widget-runtime.mjs --benchmark`。
这条命令先跑正确性检查，再用 Swift 优化构建、JavaScriptCore 和 Rust 文件存储测量小组件动作。只在新的临时目录创建合成记录，成功时自动清理。省略 `--benchmark` 则只跑正确性检查。

[本机测量样本](widget-recording.jsonl) 来自此前的逐条存储版本，单位为毫秒。当前脚本使用日文件，首次建立索引记为 `coldWithIndex`，普通启停不创建备份。以下为旧样本的测量条件。每档先由 CLI 完成一次启停并建立索引和保护备份（其中首次开始为 `coldWithBackup`），再单列组件首次刷新，最后测 10 对独立启停。定时区间各为 65 秒，使用合成时间戳。中位数和 P95 按最近秩次计算，10 次时 P95 即最大值。计时仅覆盖原生请求到操作返回，之后核对每一条的 ID、起止时刻、索引计数和所有原始文件的字节。未计入真机唤醒、桌面系统调度和界面刷新。

| 历史条数 | 首次刷新 | 开始中位数 / P95 | 停止中位数 / P95 |
| ---: | ---: | ---: | ---: |
| 1,000 | 189 | 120 / 138 | 119 / 146 |
| 10,000 | 169 | 116 / 239 | 119 / 146 |
| 50,000 | 88 | 119 / 145 | 118 / 126 |

## 备份批量恢复

[批量恢复脚本](../../scripts/benchmark-bulk-restore.mjs) 使用一个合成 ZIP，包含正在计时、跨月和软删除记录。每轮在新的临时目录调用实际的恢复和 Rust 存储逻辑。退出后删除临时工作区。三个数字依次表示月份数、每月记录数和轮数。

```sh
cargo build --manifest-path native/ios-widget-store/Cargo.toml --locked --release --example recording_sync --target-dir work/recording-sync-target
node --experimental-strip-types scripts/benchmark-bulk-restore.mjs 12 90 3
node --experimental-strip-types scripts/benchmark-bulk-restore.mjs 36 270 3
```

需要对比两个版本时，将基线版本的 `recording_sync` 用相同参数构建到独立的 `work/recording-sync-baseline`，在三个数字之后加 `--compare`。脚本将同一份备份交给两版存储，逐轮互换运行顺序，前端逻辑保持一致。

- `commitMs` 从确认恢复开始，到本机事务和索引提交返回为止。含进程间通信，排除生成备份、解压预览、网络和界面。
- `reopenMs` 统计重建客户端后第一次读取近期视图。该视图应只选取一条仍在计时的历史记录，不需要全量读取或分页重建索引。
- 计时结束后核对每个月的索引、所有文件内容和本机状态，验证旧版本提交被拒绝、再次读取结果不变。使用多轮中位数，模拟器数据与真机结果分开记录。

## 月索引专项测试

使用 Node.js 客户端通过本机管道调用原生文件存储。Rust 驱动只创建临时工作区，退出后清理。测试使用每个 UTC 自然日 30 条合成记录，包含最早月份的运行中计时、跨月记录和删除标记。默认 1 年，参数 `30` 对应 1990 至 2019 年共 360 个月、328,710 条记录和 10,957 个日文件，运行前请预留足够的磁盘空间和时间。

```sh
export CARGO_TARGET_DIR="$PWD/work/recording-sync-target"
cargo build --manifest-path native/ios-widget-store/Cargo.toml --locked --release --example recording_sync
node --max-old-space-size=256 --experimental-strip-types scripts/benchmark-index-repair.mjs 1
```

- 首次建立月索引时，在第三个月落盘后模拟中断，重新创建客户端，核实已完成月份未重复读。随后分别验证正常启动、仅损坏总索引、损坏单月及总索引、全部丢失、跨月编辑和 CLI 互读。
- 输出中 `rows` 表示索引重建期间读取的记录数，`selected` 单列返回给视图或编辑的日文件数，`written` 为请求改写的日文件数。`maxBytes` 只统计每批原始正文，`maxSerialized` 包含 JSON 回复的转义和封装。每批至多 8 个日文件，超过 1 MiB 的单日单独处理。每日 30 条只是测试数据分布。
- `ms` 是该阶段的本机端到端耗时，含进程间通信，不包含造数、网络和图形界面。`peakHeapMiB` 为分页返回时抽样的 Node.js 已用堆空间最大值，不含原生进程、磁盘缓存等开销。脚本在跨月编辑前验证所有原始记录及本机状态未改变。

### 按天分文件的对照

在 `794f4e9` 和日文件版本中分别构建各自的原生驱动，把上面命令的最后一个参数改为 `30`。两个版本按同一规则生成 328,710 条记录。测量范围为初始化完成时 `entries/` 下的 JSON 正文，不含文件系统分配、Git 历史、本机索引和附件。

| 合成样本 | 记录文件数 | JSON 字节数 |
| --- | ---: | ---: |
| 逐条文件 | 328,710 | 184,077,575 |
| UTC 日文件，每条记录一行 | 10,957 | 161,100,746 |

文件数取决于有记录的 UTC 日期数，字节数还取决于内容和缩进。日文件版本在已有 30 条记录的一天内开始和停止计时，各改写一个日文件。跨 UTC 日移动记录时涉及源日和目标日。脚本会核对同日其他记录的内容，以及修复单月索引时实际读取的月份。另用 `node --experimental-strip-types --test tests/unit/daily-entry-files.test.mjs` 检查单日 2,049 条记录、超过 1 MiB 的文件、跨行说明和 ZIP 往返。
