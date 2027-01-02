# 记录性能基准

## 首次上传和日常增量

在项目根目录运行。脚本只使用合成数据、临时目录、空凭据容器与本地 Git。每步是独立 CLI 进程，导入、连接、首传、添加、单条同步和无变化检查分别计时。需要单测独立包时，将 `LIFELOG_TEST_CLI` 设为该程序的绝对路径。

```sh
cargo build --locked --release --manifest-path native/cli-host/Cargo.toml
node --experimental-strip-types scripts/benchmark-first-upload.mjs 10000
node --experimental-strip-types scripts/benchmark-first-upload.mjs 100000
node --experimental-strip-types scripts/benchmark-first-upload.mjs 330000
```

每天 30 条，含删除标记。核对所有日文件的 Git 对象 ID、记录 ID、开始时间、正文和删除状态，确认首次上传产生一次提交，新增一条只更新一个 UTC 日，无变化不提交。连接、首传和上述增量路径的整库读写调用都应为零。恢复已写入索引，接下来的连接、上传及日常操作也不应触发 workspace_index 或 workspace_index_page。另测删除或损坏目录索引时的重建路径。允许按批遍历首传数据。POSIX 上按约 100 毫秒采样父子进程 RSS 合计，共享页可能重复计入，短暂峰值也可能漏采。Windows 的此项为 `null`。

Apple Silicon 上的源码 CLI 与 release 模式原生宿主联测结果如下。原始联测使用同样的合成数据、约 75 毫秒采样和独立的 Git 对象校验。每个规模单次运行，不能作为跨设备性能保证。网络另测。

| 记录 | 日文件 | 首传 | 首传采样峰值 | 新增一条后同步 | 无变更同步 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 334 | 1.95 秒 | 205 MiB | 394 毫秒 | 228 毫秒 |
| 100,000 | 3,334 | 13.90 秒 | 366 MiB | 359 毫秒 | 211 毫秒 |
| 330,000 | 11,000 | 52.86 秒 | 457 MiB | 550 毫秒 | 267 毫秒 |

### 独立 CLI 的体积和执行成本

以下数据是 v0.5.0 及以前版本的历史对照。后续开发分支里的独立 CLI 已改为 Rust 命令，不能用这张表推断新版本性能。复验时使用相同工作区副本、相同输入和同一个已修复增量同步的候选版本。用 `node --experimental-strip-types scripts/verify-cli-diagnostics.mjs <binary>` 另测无效输入、双语错误信息和进程间锁竞争。

同一台 Apple Silicon、相同业务逻辑和合成数据，比较旧的 Bun 可执行文件加独立原生宿主，以及内嵌 QuickJS-NG 的单文件构建。两者都无需安装运行时。按未压缩文件大小计算，本机 macOS arm64 从约 68.7 MiB 减到 10.4 MiB。

[打包演练](https://github.com/King-ty/LifeLog/actions/runs/53133075155)的独立 CLI 按文件字节数除以 1,048,576 计量。macOS arm64 为 10.36 MiB，macOS x64 为 10.89 MiB，Windows x64 为 6.22 MiB，Linux x64 为 12.76 MiB。Mac 通用版应用内的 CLI 包含两种架构，约 21.39 MiB。含应用和 CLI 的 Mac DMG 为 24.51 MiB，Windows 安装包为 7.79 MiB。安装包经过压缩，不能据此推算安装后的大小。

用上述脚本的 10,000 条数据，每种构建各用独立目录和本机 Git 仓库。首传后按顺序执行下表各命令，每次启动独立进程。预热一轮，随后交替两种构建的先后次序跑 11 轮，取耗时中位数。每轮新增一条不同时间的记录，核对新增内容、日报时长和无变化时提交不变。

| 命令 | 双文件 | 单文件 |
| --- | ---: | ---: |
| `agent context` | 58 毫秒 | 72 毫秒 |
| `report --date` | 57 毫秒 | 74 毫秒 |
| `add` | 110 毫秒 | 123 毫秒 |
| `sync --yes` 上传一条 | 160 毫秒 | 166 毫秒 |
| 再次同步，无变化 | 66 毫秒 | 83 毫秒 |

用 330,000 条合成记录重复这五项，同样预热一次、交替运行 11 轮。两套 CLI 各自完成首传后才开始测试。只列本机 Git 耗时中位数，数据准备与首次传输另测。

| 命令 | 双文件 | 单文件 |
| --- | ---: | ---: |
| `agent context` | 60 毫秒 | 77 毫秒 |
| `report --date` | 68 毫秒 | 87 毫秒 |
| `add` | 128 毫秒 | 146 毫秒 |
| `sync --yes` 上传一条 | 260 毫秒 | 292 毫秒 |
| 再次同步，无变化 | 81 毫秒 | 102 毫秒 |

两种引擎合计 110 次计量调用，`workspace_read` 和 `workspace_commit` 均未调用。核对每次新增只发起一次按记录写入，上传后再次同步没有新提交。

### 独立 CLI 改用 Rust 后的编译选项

对照基线选用已修复积压同步的 v0.5.0 候选版 `d60c7b2`。另外四组使用同一份 Rust 命令源码 `6e4ef17`，只改变 Cargo 的 `compact` 配置。下表是同一台 macOS arm64 机器上的未压缩文件大小和耗时中位数，单位分别为 MiB 和毫秒。每次从新进程启动，包含启动和读取结果的时间。

| 构建 | 大小 | Agent 帮助 | 单日列表 | 跨月报表 | 全库搜索 | ZIP 导出 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 候选版 | 10.41 | 66.0 | 77.5 | 1348.1 | 315.6 | 1468.0 |
| Rust，s，8 个代码生成单元 | 11.18 | 7.0 | 12.6 | 94.9 | 74.2 | 338.3 |
| Rust，s，thin LTO，8 个单元 | 10.84 | 6.9 | 12.5 | 89.7 | 71.0 | 326.7 |
| Rust，s，fat LTO，1 个单元 | 9.49 | 6.6 | 12.3 | 87.3 | 69.1 | 322.6 |
| Rust，z，fat LTO，1 个单元 | 8.40 | 6.9 | 12.7 | 123.3 | 95.9 | 427.1 |

采用 `opt-level = "s"`、`lto = "fat"`、`codegen-units = 1`。链接时优化会增加构建开销，因此仅改独立程序使用的 `compact` 配置。改为 `z` 还能缩小约 1.09 MiB，但跨月报表、搜索和导出分别多用约 41%、39% 和 32% 的时间。其他平台需单独比较。

复测时在构建进程上设置 `CARGO_PROFILE_COMPACT_OPT_LEVEL`、`CARGO_PROFILE_COMPACT_LTO` 和 `CARGO_PROFILE_COMPACT_CODEGEN_UNITS`，每种配置单独保存 `npm run cli:build -- macos-arm64` 生成的程序。第一种 Rust 配置使用原始提交的默认值。使用同一份 10,000 条、334 个 UTC 日文件的合成工作区副本，预热一轮，再轮换每个程序的出场顺序，后半程反向轮换。每组运行以下命令，均加 `--json` 和临时工作区路径。

- `agent help` 和 `list --date 2026-08-28 --timezone UTC` 各 30 次。
- `report --from 2025-11-01 --to 2026-10-01 --timezone UTC`、`search synthetic-needle-absent --type entry` 和 `export --output <临时文件>` 各 10 次。

共 450 次计量。逐轮检查工作区状态不变。对比命令输出时统一 JSON 键序，ZIP 在计时结束后核对分片摘要、条数、记录顺序和内容，排除导出时刻。所有组结果一致。这组测试只覆盖本地读取和导出，联网同步、写入和恢复另测。

### 大库 ZIP 的时间和内存

预览和确认恢复使用同一份 330,000 条的合成 ZIP，分别启动独立进程。确认包含再次核验，恢复后重新打开，核对 ID 与 330 个删除标记。下表中每格是秒数和进程树采样峰值，后者以 MiB 计。采样间隔约 75 毫秒，可能遗漏瞬时峰值。

| 操作 | 原双文件版 | 单文件优化前 | 单文件优化后 |
| --- | ---: | ---: | ---: |
| 预览 | 13.16 / 322 | 75.70 / 173 | 20.03 / 173 |
| 确认和恢复 | 52.00 / 487 | 220.82 / 325 | 57.80 / 345 |
| 导出 | 16.58 / 390 | 69.52 / 174 | 40.84 / 160 |

恢复采用顺序遍历差异并分批更新摘要，逐项核对新旧程序的确认码可互用。导出使用另一份包含共同基线的 330,002 条工作区。三种构建正序、逆序各运行一次，表中报告时间及各次峰值的平均值。导出的单文件对照已经包含恢复优化。每个归档均核对 ZIP 完整性、各分块的长度与 SHA-256，并比较除含生成时间的目录信息外的正文摘要。原生流式压缩降低了导出开销，整库导出仍慢于双文件版。计时用于判断取舍，系统负载及缓存会影响结果。

复验时运行 `npm run cli:build`，用 `LIFELOG_TEST_CLI` 指向生成的程序，再执行前面的基准和下面的增量用例。另以空凭据容器执行打包程序的旧格式、跨分块 UTF-8、时区、Agent、合并和恢复用例，与源码实现互校本地索引。

### 首传之后的第一条记录

单文件版使用同一脚本逐日核对提交内容，每个规模单次测量。只改同步状态时，原生存储校验旧总索引，沿用原来的清单和目录时间戳更新校验信息。若校验失败或文件夹发生变化，仍按月恢复。不能因更新本机状态而把过期索引重新标为有效。

| 记录 | 首传 | 首传采样峰值 | 首传后第一次新增 | 随后同步 | 无变化检查 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 2.14 秒 | 35 MiB | 154 毫秒 | 240 毫秒 | 96 毫秒 |
| 100,000 | 19.18 秒 | 74 MiB | 145 毫秒 | 258 毫秒 | 97 毫秒 |
| 330,000 | 58.28 秒 | 164 MiB | 164 毫秒 | 445 毫秒 | 117 毫秒 |

修复之前的 33 万条对照测试里，第一次新增重新汇总了月索引，耗时 957 毫秒，采样峰值 109 MiB。修复后约 14 MiB。两轮系统负载不同，回归检查依靠索引调用次数、提交数量和逐日内容校验，不设绝对时间门槛。用 `cargo test --locked --manifest-path native/store/Cargo.toml transfer::tests` 覆盖拒绝过期状态、目录变化、索引损坏和回执不匹配。

### 积压记录的增量同步

可选的第二个参数按顺序指定各轮待同步记录数。以下命令用两个临时工作区和一个本地 Git 仓库。要测量独立程序，先构建 CLI，并将 `LIFELOG_TEST_CLI` 指向它。首次连接、初次下载和创建待传记录都不计入日常同步时间。

```sh
node --experimental-strip-types scripts/benchmark-first-upload.mjs 10000 99,100,101,1000
node --experimental-strip-types scripts/benchmark-first-upload.mjs 330000 99,100,101,1000
node --experimental-strip-types --test tests/unit/github-entry-upload.test.mjs tests/unit/file-entry-upload.test.mjs tests/unit/gitee-sync.test.mjs
```

两端先同步到相同提交，再在一端将补记分散到 20 个已有 UTC 日，逐轮追加。发送和接收均须保持整库读取、整库写入和索引重建为零。每轮只新增一个提交，两端日文件逐字节相同，Git 对象 ID 和新增记录内容必须匹配。两端再次同步不能产生新提交。另用合成接口测试同日超过 100 条、跨月移动、删除标记、分批中断、并发编辑、回执丢失和托管服务容量限制。

独立 CLI 在 macOS arm64 上连接本地 Git，每个规模从 1 万或 33 万条合成记录开始。下表用固定的同步前双端快照，保留有效索引。每个场景运行 3 次，时间取中位数，内存取三次进程峰值中的最大值（系统 `time -l`），与上文轮询采样口径不同。每轮另核对变更文件数量、全部新增内容、目录总数以及再次同步时的分支版本。

| 初始规模 | 待传记录 | 涉及 UTC 日 | 发送（毫秒） | 接收（毫秒） | 发送 / 接收峰值（MiB） |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 99 | 20 | 340 | 325 | 28.5 / 35.6 |
| 10,000 | 100 | 20 | 330 | 313 | 28.0 / 33.8 |
| 10,000 | 101 | 20 | 312 | 293 | 27.0 / 33.9 |
| 10,000 | 101 | 1 | 275 | 264 | 26.8 / 27.2 |
| 10,000 | 1,000 | 20 | 778 | 433 | 53.2 / 47.8 |
| 10,000 | 206 | 206 | 1,340 | 1,517 | 61.6 / 151.7 |
| 330,000 | 99 | 20 | 673 | 562 | 35.9 / 40.6 |
| 330,000 | 100 | 20 | 600 | 608 | 36.7 / 38.6 |
| 330,000 | 101 | 20 | 677 | 608 | 34.5 / 36.2 |
| 330,000 | 101 | 1 | 600 | 555 | 34.3 / 31.5 |
| 330,000 | 1,000 | 20 | 1,879 | 686 | 62.7 / 54.6 |
| 330,000 | 206 | 206 | 2,011 | 1,802 | 64.7 / 155.8 |

在此前同规模、相同天数的独立测试中，33 万条库积压 101 条、涉及 20 天时，旧版本出现 4 次整库读取和 3 次整库提交，发送耗时约 275 秒，峰值约 5.1 GiB。修复后上表各轮的整库读写和索引重建均为零。两轮没有使用完全相同的工作区，不能据此计算严格的加速比。复制目录时若改变时间戳，索引重建会额外占用时间，需单列。内存仍随实际变化的日文件与待确认记录增加。首次连接、元数据修改、远端与本机同时修改和异常恢复走各自的流程。以上时间不包含公网传输，也不作为跨机型门槛。

### 私有 GitHub 分支实测

在专用空提交分支上用单文件 CLI 和两份独立工作区，A 首次上传，B 首次下载并逐日核对 11,000 个日期文件。随后 A 和 B 各新增一条，依次上传、拉取并核对对端内容。检查提交数、父提交与无变化时分支未动。测试仅用合成记录和临时凭据，禁止在报告中写入令牌、仓库地址或分支标识。

| 操作 | 耗时 | 进程树采样峰值 |
| --- | ---: | ---: |
| A 上传 330,000 条，315 批合成一次提交 | 71.08 秒 | 144 MiB |
| B 首次下载 | 72.45 秒 | 172 MiB |
| 本机各新增一条 | 209 / 208 毫秒 | 14 / 13 MiB |
| 各自上传新增记录 | 4.38 / 4.10 秒 | 26 / 32 MiB |
| 对端接收 | 2.09 / 1.73 秒 | 21 / 21 MiB |
| 无变化检查 | 1.01 秒 | 20 MiB |

以上是一轮实测，公网延迟影响同步。B 首次下载含初始化，跟踪到 4 次 `workspace_read` 和 2 次 `workspace_commit` 调用。每次日常新增、推送、接收和无变化检查的这两类调用均为 0。首次导入的分批路径、增量路径和手动完整检查分开计量，不能用调用次数推算传输了多少字节。

### 首次下载时工作区接口的实际数据量

另用本机 Git 和全新的空工作区，在临时 CLI 诊断构建中统计 `workspace_read` 返回和 `workspace_commit` 入参里所有 `entries/` 日文件的数组长度，仅保留数量和步骤。将这些调用与 `workspace_transfer` 的最终提交对照。以下是这次本机复验的结果，托管测试只追踪调用次数。

| 远端记录 | 日文件 | 4 次读取合计记录数 | 2 次普通写入中单次最多记录数 |
| ---: | ---: | ---: | ---: |
| 10,003 | 336 | 0 | 2 |
| 330,005 | 11,003 | 0 | 4 |

普通写入保存初始化和近期预览，均发生在分批安装历史数据之前。预览包含哪些日文件取决于测试当天和样本的起始时间。另把 20,000 条记录集中在近期连续 14 个 UTC 日，加入一条多年前开始、仍在运行的计时。日文件合计约 8.3 MiB，预览最多写入 3 个完整日文件、4,160 条记录。安装完成后逐个比对日文件记录及计时，重新同步没有新增提交。[分批下载实现](../../lib/history-download.ts)对文件端近期预览采用 2 MiB 的日文件正文预算，其他目录和进程开销另计。

### 接收另一端的单日变化

用两个独立临时工作区连接同一本机 Git 仓库。第二端完整拉取后，各端轮流向一个新日期添加一条，上传，另一端接收。检查两份日文件逐字节一致、ID 保留、接收不新增提交。设置 LIFELOG_HOST_TRACE=1，接收应有 workspace_record，不应调用 workspace_read 或 workspace_commit。运行以下回归用例检查无目录缓存、跨月移动、删除标记、同时修改和其他月份未被读取。

```sh
node --experimental-strip-types --test tests/unit/{git-tree,cli-incremental-sync,github-entry-upload,file-entry-upload,gitee-sync}.test.mjs
```

在同一台 Apple Silicon 上用 33 万条合成数据。新 CLI 进程对比两次提交，从根到月份只读 8 个目录对象，两个方向的单次接收为 815 和 577 毫秒，进程树采样峰值均约 135 MiB。原先缺目录清单时同类操作读 401 个目录对象，耗时 3.09 秒。该测量只覆盖本地 Git，受磁盘缓存及并行任务影响。跨设备传输另记网络时间。

## 复测源码和独立程序

以下命令只使用临时合成工作区。先构建原生宿主，保留默认环境运行一次。再把 `LIFELOG_TEST_CLI` 设为待测程序的绝对路径并重复运行。输出用 `source` 和 `packaged` 标明入口，不打印程序路径。两个命令分别验证单日查询的 ID 集合、计时起止写入的实际 UTC 文件和相邻记录。比较耗时前核对入口、造数规模、采样次数和冷启动条件。

```sh
cargo build --locked --manifest-path native/cli-host/Cargo.toml
node --experimental-strip-types scripts/benchmark-cli-query.mjs 10000 5
node --experimental-strip-types scripts/benchmark-cli-recording.mjs 1000,10000 5
```

查询命令已有的第三个位置参数用于指定 JavaScript 入口，显式传入时优先，输出 `custom-source`。请勿将原生程序作为这个参数。录入脚本使用与小组件基准相同的合成文件，检查原有日文件不变和普通计时没有产生备份。

原生存储交叉测试也读取 `LIFELOG_TEST_CLI`。Cargo 在包目录中启动测试，请使用绝对路径。运行下式，核对双方交替编辑、过期写入被拒和跨月移动后的索引。下文的 `benchmark-native-sync.mjs` 和 `benchmark-index-repair.mjs` 仅在用 CLI 重新打开或编辑时切换入口。它们对图形应用同步和原生索引的计时不等同于 CLI 用时。

```sh
cargo test --locked --manifest-path native/store/Cargo.toml --lib recording_interop_cli_native -- --ignored
```

## Agent CLI 日常读写

在项目根目录执行以下命令。所有脚本只使用临时合成数据。第二项使用桌面应用的 Rust 存储实现、两个 CLI 客户端和本机临时 Git 仓库。构建要求与下方月索引测试相同。

```sh
node --experimental-strip-types scripts/benchmark-cli-agent.mjs
cargo build --manifest-path native/ios-widget-store/Cargo.toml --locked --release --example recording_sync --target-dir work/recording-sync-target
node --experimental-strip-types scripts/check-agent-interop.mjs
```

`benchmark-cli-agent.mjs` 专门检查源码的文件读取次数。它在 Node.js 进程内观察文件操作，不随 `LIFELOG_TEST_CLI` 切换。对照 1 天 30 条和 30 年 328,710 条。首次无索引的 `cold` 单列。其余阶段分别启动 Node 进程 7 次，计入进程启动、加锁、输入输出和文件持久化。预览与提交各执行一次，耗时分开报告。输出读取正文的调用次数、不同日文件数、字节数、月份索引读取次数和日文件写入次数。只统计成功读取的正文，未计目录元数据和操作系统块缓存。核对范围选择以及实际结果，避免将某台机器的耗时用作性能门槛。

`check-agent-interop.mjs` 支持用 `LIFELOG_TEST_CLI` 选择独立程序，默认使用源码。它验证本机原生存储与 CLI 交替编辑、回执重放、同一日不同 ID 的双端合并和同字段冲突。它不测窗口、真实远端或模型行为。跨午夜补记、授权及多设备人工复测见[设备验收计划](ACCEPTANCE.md)。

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
