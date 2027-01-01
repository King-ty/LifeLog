# 记录性能基准

## 首次上传和日常增量

在项目根目录运行。脚本只使用合成数据、临时目录、空凭据容器与本地 Git。每步是独立 CLI 进程，导入、连接、首传、添加、单条同步和无变化检查分别计时。需要单测独立包时，将 `LIFELOG_TEST_CLI` 设为该程序的绝对路径。

```sh
cargo build --locked --release --manifest-path native/cli-host/Cargo.toml
node --experimental-strip-types scripts/benchmark-first-upload.mjs 10000
node --experimental-strip-types scripts/benchmark-first-upload.mjs 100000
node --experimental-strip-types scripts/benchmark-first-upload.mjs 330000
```

每天 30 条，含删除标记。核对所有日文件的 Git 对象 ID、记录 ID、开始时间、正文和删除状态，确认首次上传产生一次提交，新增一条只更新一个 UTC 日，无变化不提交。连接、首传和上述增量路径的整库读写调用都应为零。允许按批遍历首传数据。POSIX 上按约 100 毫秒采样父子进程 RSS 合计，共享页可能重复计入，短暂峰值也可能漏采。Windows 的此项为 `null`。

Apple Silicon 上的源码 CLI 与 release 模式原生宿主联测结果如下。原始联测使用同样的合成数据、约 75 毫秒采样和独立的 Git 对象校验。每个规模单次运行，不能作为跨设备性能保证。网络另测。

| 记录 | 日文件 | 首传 | 首传采样峰值 | 新增一条后同步 | 无变更同步 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 334 | 1.95 秒 | 205 MiB | 394 毫秒 | 228 毫秒 |
| 100,000 | 3,334 | 13.90 秒 | 366 MiB | 359 毫秒 | 211 毫秒 |
| 330,000 | 11,000 | 52.86 秒 | 457 MiB | 550 毫秒 | 267 毫秒 |

### 接收另一端的单日变化

用两个独立临时工作区连接同一本机 Git 仓库。第二端完整拉取后，各端轮流向一个新日期添加一条，上传，另一端接收。检查两份日文件逐字节一致、ID 保留、接收不新增提交。设置 LIFELOG_HOST_TRACE=1，接收应有 workspace_record，不应调用 workspace_read 或 workspace_commit。运行以下回归用例检查无目录缓存、跨月移动、删除标记、同时修改和其他月份未被读取。

```sh
node --experimental-strip-types --test tests/unit/{git-tree,cli-incremental-sync,github-entry-upload,file-entry-upload,gitee-sync}.test.mjs
```

在同一台 Apple Silicon 上用 33 万条合成数据。新 CLI 进程对比两次提交，从根到月份只读 8 个目录对象，两个方向的单次接收为 815 和 577 毫秒，进程树采样峰值均约 135 MiB。原先缺目录清单时同类操作读 401 个目录对象，耗时 3.09 秒。该测量只覆盖本地 Git，受磁盘缓存及并行任务影响。跨设备传输另记网络时间。

## Agent CLI 日常读写

在项目根目录执行以下命令。所有脚本只使用临时合成数据。第二项使用桌面应用的 Rust 存储实现、两个 CLI 客户端和本机临时 Git 仓库。构建要求与下方月索引测试相同。

```sh
node --experimental-strip-types scripts/benchmark-cli-agent.mjs
cargo build --manifest-path native/ios-widget-store/Cargo.toml --locked --release --example recording_sync --target-dir work/recording-sync-target
node --experimental-strip-types scripts/check-agent-interop.mjs
```

对照 1 天 30 条和 30 年 328,710 条。首次无索引的 `cold` 单列。其余阶段分别启动 Node 进程 7 次，计入进程启动、加锁、输入输出和文件持久化。预览与提交各执行一次，耗时分开报告。输出读取正文的调用次数、不同日文件数、字节数、月份索引读取次数和日文件写入次数。只统计成功读取的正文，未计目录元数据和操作系统块缓存。核对范围选择以及实际结果，避免将某台机器的耗时用作性能门槛。

`check-agent-interop.mjs` 验证本机原生存储与 CLI 交替编辑、回执重放、同一日不同 ID 的双端合并和同字段冲突。它不测窗口、真实远端或模型行为。跨午夜补记、授权及多设备人工复测见[设备验收计划](ACCEPTANCE.md)。

## Web 计时与查询

在项目根目录使用临时合成工作区。先构建测试入口，使用 Playwright Chromium 在独立浏览器环境运行。只比较相同硬件、版本配置与样本量的结果。原始测量留在本地，在 PR 中记录提交、样本数、中位数、P95 和未覆盖的环境。

```sh
node --experimental-strip-types scripts/benchmark-mixed.mjs 1000,10000,50000 7
node_modules/.bin/vite build --config scripts/performance-browser/vite.config.mjs
node scripts/benchmark-clicks.mjs
```

区分启动、首次建索引、日常启停以及点击到重新绘制的耗时。核对每次读取和改写的日文件数，单列网络与等待时间。旧基线使用逐条文件和不同的备份策略，不能直接当作日文件版本的指标。

## 连接仓库时的启停

Web 与文件端性能脚本都从已确认的私有仓库开始。每次自动上传校验三次模拟 API 请求，依次为读取分支、查询仓库可见性和提交一条记录。文件端使用真实 Rust 文件存储，模拟服务商 API。原生 Git 传输另见 [Git 联测](../../native/README.md)。

```sh
node_modules/.bin/vite build --config scripts/performance-browser/vite.config.mjs
node scripts/benchmark-auto-sync.mjs 1000,10000,50000 5
export CARGO_TARGET_DIR="$PWD/work/recording-sync-target"
cargo build --manifest-path native/ios-widget-store/Cargo.toml --locked --release --example recording_sync
node --max-old-space-size=4200 --experimental-strip-types scripts/benchmark-native-sync.mjs 1000 5 --require-delta
```

## 原生小组件

在 macOS 上准备 Xcode、Rust 及 `native/ios-widget-store` 的离线 Cargo 依赖后运行
`node --experimental-strip-types scripts/check-ios-widget-runtime.mjs --benchmark`。
这条命令先跑正确性检查，再用 Swift 优化构建、JavaScriptCore 和 Rust 文件存储测量小组件动作。只在新的临时目录创建合成记录，成功时自动清理。省略 `--benchmark` 则只跑正确性检查。

## 首次同步、差异预览和保护导出

浏览器参考[容量测试](WEB.md)。以下命令使用实际 Rust 文件存储与模拟 API。只接受测试桥接程序的路径与合成条数，桥接程序自动创建和清理临时目录。

```sh
cargo build --manifest-path native/ios-widget-store/Cargo.toml --locked --release --example recording_sync --target-dir work/recording-sync-target
for rows in 10000 100000 330000
do
  node --experimental-strip-types scripts/verify-file-transfer.mjs work/recording-sync-target/release/examples/recording_sync "$rows"
done
node --experimental-strip-types scripts/verify-native-git.mjs
```

第一组每 48 分钟一条，保留未结束计时和删除标记。核对落盘后重读的每条记录、共同基线、差异计数、保护导出字节数、离线恢复、日文件和索引。`largest` 为最大暂存页字节数。`storageMiB` 每 250 毫秒采样一次 Rust 子进程的常驻内存，Windows 上为空。生成器、模拟服务、JS 调用方和系统文件缓存均不在此数值内。第二组使用本机 Git 服务检验原生传输，另测首次克隆大库的分批安装与远端无写入。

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
