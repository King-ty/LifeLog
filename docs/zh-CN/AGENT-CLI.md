**[English](../en/AGENT-CLI.md)**

# Agent CLI 接口

[安装 Skill](AGENT-SKILL.md) · [安装命令行工具](INSTALL.md)

本机 `lifelog agent` 使用与桌面应用相同的工作区、月索引和事务。Windows 用 `lifelog.exe`，macOS 和 Linux 用 `lifelog`。也可以在已构建共享后端宿主的源码目录运行 `node --experimental-strip-types cli/lifelog.mjs`（或 `npm run cli -- <参数>`）；若未能自动找到宿主可执行文件，可设置 `LIFELOG_HOST_BIN`。选择已获授权的工作区，沿用 `TIMEFLOW_DIR` 或在每一步指定相同的 `--path`。默认尊重应用固定时区或系统时区，若显式指定 `--timezone Asia/Shanghai`，整个流程保持一致。旧的 `status` 仍会比较完整同步状态。

1. `lifelog agent help` 无需打开工作区。核对 `ok`、`protocol: 1`、`commands` 和 `actions`。旧版缺少命令时请升级，保留只读草稿。
2. `lifelog agent context` 返回本机工作区代号 `workspace`、当前时刻 `now`、当地日期 `today`、`timeZone` 和 `running`。根据用户允许的目录选定工作区。不要自动初始化、导出或同步。
3. 下表命令均以 UTF-8 JSON 从标准输入读取一个对象，向标准输出写一个 JSON 对象。文本放在 JSON 字符串中，交给序列化工具处理。不要把记录拼接成命令。成功退出码为 0，失败为 1。用 `--lang zh-CN` 或 `--lang en` 切换提示。
4. 明确指令可在指定范围内操作。推测、主动建议、重叠和有歧义的目标先询问。先预览，可逐条排除或修改，然后用最终选择重新预览。用户未授权就停止。确认后原样传回完整 `commit`。命令行无法代替用户确认，`confirmed` 只声明调用者已经取得授权。
5. 提交前保存原 `commit` 到本次操作的私有上下文。成功时 `results` 给出每项真实 ID 和适用的时间，`replayed` 区分首次提交和重试。回复丢失时用原 `requestId` 查回执，或原样重试同一份提交。新预览表示新的意图，可产生相同时间和描述的并行记录。切勿凭文本相同自动合并或在结果未知时另建一份。
6. 最近 128 次成功提交的回执仅保存在本机事务元数据内，包含请求标识、摘要、操作类型、结果 ID 和相关时刻。没有备注正文，不随数据仓库和导出备份传播。超出窗口的旧请求拒绝执行。工作区被替换、重置、迁移或切换设备后，先按记录 ID 和时间查询实际结果。请求 ID 无法跨设备防重。

## JSON

预览的 `ok: true` 只表示检查通过，`applied: false` 表示还没写入。旧版本预览缺少该字段时，先保留草稿并升级 CLI。预览中的 `message` 供人阅读，程序用 `applied` 判断状态。提交或回执成功时返回 `applied: true` 和实际结果。没有收到成功回执时，先核对原请求。仅凭失败或中断无法判断写入结果。

记录和日程预览的 `localTimes` 与 `commit.items` 顺序相同。起止时间含工作区时区偏移量。`durationMs` 为真实经过的毫秒数。计时仍在进行时 `to` 为 `null`。这个显示字段不随提交传回，`commit` 内的时间仍为 UTC。

`W` 取自 `context`，`C` 替换为完整的 `commit` 对象，不加引号。`R` 替换为原请求 ID。

| 命令                  | stdin                                                                                                      | 结果 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `lifelog agent query`   | `{"workspace":"W","from":"2024-01-01","to":"2024-01-02","include":["entries","daily","gaps","overlaps"]}`  | 当地日期，含首尾 |
| `lifelog agent query`   | `{"workspace":"W","id":"ID"}`                                                                              | 按 ID 取得 `record` 和 `version`，提供原 `startedAt` 可加速查询 |
| `lifelog agent query`   | `{"workspace":"W","collection":"tasks","search":"Review"}`                                                 | 候选 `records` |
| `lifelog agent preview` | `{"workspace":"W","items":[{"op":"add","from":"2024-01-01T23:40","to":"2024-01-02T00:20","text":"Read"}]}` | UTC 格式的 `commit` 与从 0 编号的 `overlaps` |
| `lifelog agent apply`   | `{"confirmed":true,"commit":C}`                                                                            | 整批一次提交，返回 `requestId`、`results` 和 `replayed` |
| `lifelog agent receipt` | `{"workspace":"W","requestId":"R"}`                                                                        | 原始结果 |

默认只返回今日汇总。日期上限为 366 天。累计 `totalMs`、去重覆盖 `coveredMs`、重叠 `overlapMs` 统计已结束的记录，同时进行三项时重叠仅算一次。`occupiedMs` 还计入截至当前的计时。仅需要明细时请求 `entries`。`daily` 按本地午夜切分。`gaps` 只接受无筛选的区间，存在被排除的冲突记录时先核实，不推断空白。可按描述、分类或标签筛选。日程、习惯打卡与随手记也支持日期范围。

| `op`                    | 必填                                | 可选                               |
| ----------------------- | ----------------------------------------------------- | --------------------------------------------- |
| `start`                 | —                                                     | `parallel:true`, 记录字段                      |
| `switch`                | `id, version`（当前计时）                        | `short`, 新计时的记录字段                 |
| `stop`                  | `id, version`（多项计时时）                             | `short`                                       |
| `add`                   | `from, to`                                            | 记录字段                                       |
| `edit`                  | `id, version, startedAt, endedAt`（现有记录） | 更改 `from, to` 或至少一个记录字段   |
| `task.add`              | `text`                                                | `date, deadline, projectId, categoryId, tags` |
| `task.done`             | `id, version`                                         | —                                             |
| `plan.add`              | `text, from, to`                                      | `taskId, projectId, categoryId, tags`         |
| `project.add`           | `text`                                                | —                                             |
| `habit.add`, `note.add` | `text, date`                                          | —                                             |
| `habit.check`           | 习惯的 `id, version, date`                             | `amount`                                      |

记录字段为 `text, categoryId, tags, projectId, taskId, planId, habitId`。`tags` 是名称数组。多项提交只支持 `add`。起止时间使用带 `T` 的本地日期时间或显式偏移量。夏令时回拨的重复时刻须加偏移量。计时中的 `endedAt` 为 `null`。不足一分钟的计时根据返回的选项明确保留或放弃，继续计时无需操作。创建习惯默认每日打卡。

按 `error.code` 和 `error.action` 处理错误。

- `uninitialized`, `wrong_workspace`, `storage`, `incomplete` — 核对工作区。
- `ambiguous`, `running`, `short_timer`, `invalid_time`, `invalid_request` — 询问用户或修正输入。
- `stale`, `not_found`, `conflict` — 重查，冲突先在应用处理。
- `busy`, `unknown_result`, `expired` — 只重试原请求，超出窗口时核实记录。
