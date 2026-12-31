# LifeLog CLI for agents · 自动化接口

[中文](#中文) · [English](#english) · [性能与互通 · Benchmarks](benchmarks/README.md) · [跨端验收 · Device tests](DEVICE-ACCEPTANCE-PLAN.zh-CN.md)

[在常用 Agent 中安装 LifeLog · Install the LifeLog skill](AGENT-SKILL.md)

## 中文

本机 `timeflow agent` 使用与桌面应用相同的工作区、月索引和事务。Windows 用 `timeflow.exe`，macOS 和 Linux 用 `timeflow`。也可以在完整源码目录运行 `node --experimental-strip-types cli/timeflow.mjs`。选择已获授权的工作区，沿用 `TIMEFLOW_DIR` 或在每一步指定相同的 `--path`。默认尊重应用固定时区或系统时区，若显式指定 `--timezone Asia/Shanghai`，整个流程保持一致。旧的 `status` 仍会比较完整同步状态。

1. `timeflow agent help` 无需打开工作区。核对 `ok`、`protocol: 1`、`commands` 和 `actions`。旧版缺少命令时请升级，保留只读草稿。
2. `timeflow agent context` 返回本机工作区代号 `workspace`、当前时刻 `now`、当地日期 `today`、`timeZone` 和 `running`。根据用户允许的目录选定工作区。不要自动初始化、导出或同步。
3. 下表命令均以 UTF-8 JSON 从标准输入读取一个对象，向标准输出写一个 JSON 对象。文本放在 JSON 字符串中，交给序列化工具处理。不要把记录拼接成命令。成功退出码为 0，失败为 1。用 `--lang zh-CN` 或 `--lang en` 切换提示。
4. 明确指令可在指定范围内操作。推测、主动建议、重叠和有歧义的目标先询问。先预览，可逐条排除或修改，然后用最终选择重新预览。用户未授权就停止。确认后原样传回完整 `commit`。命令行无法代替用户确认，`confirmed` 只声明调用者已经取得授权。
5. 提交前保存原 `commit` 到本次操作的私有上下文。成功时 `results` 给出每项真实 ID 和适用的时间，`replayed` 区分首次提交和重试。回复丢失时用原 `requestId` 查回执，或原样重试同一份提交。新预览表示新的意图，可产生相同时间和描述的并行记录。切勿凭文本相同自动合并或在结果未知时另建一份。
6. 最近 128 次成功提交的回执仅保存在本机事务元数据内，包含请求标识、摘要、操作类型、结果 ID 和相关时刻。没有备注正文，不随数据仓库和导出备份传播。超出窗口的旧请求拒绝执行。工作区被替换、重置、迁移或切换设备后，先按记录 ID 和时间查询实际结果。请求 ID 无法跨设备防重。

## English

Use `timeflow` on macOS and Linux or `timeflow.exe` on Windows. For a source checkout use `node --experimental-strip-types cli/timeflow.mjs`. Reuse the authorized desktop workspace via `TIMEFLOW_DIR` or the same `--path` on every call. The app's fixed zone or the system zone is used by default. Keep any `--timezone` override consistent. Full `status` still compares sync state.

1. Run `timeflow agent help` without opening data. Check `ok`, `protocol: 1`, `commands` and `actions`. Offer a read-only draft and an upgrade if unsupported.
2. `timeflow agent context` returns a local workspace handle, time, date, zone and active timers. Verify the intended directory first. Never create a new workspace, export data or sync by default.
3. Each command below takes one UTF-8 JSON object on stdin and returns one JSON object on stdout. Use a serializer and a fixed executable with separate arguments. Never interpolate record text into a shell. Check exit status (0 for success, 1 for failure) and `ok`. Use `--lang en` or `--lang zh-CN`.
4. Explicit instructions authorize only the requested scope. Ask first for proactive suggestions, inferred times, overlaps and ambiguous targets. Preview again after any edits or exclusions. Stop without consent. Pass the final `commit` unchanged. The caller must obtain authorization before setting `confirmed`. This assertion cannot verify a human response.
5. Keep the original commit private and available for retries. Use `results` for actual IDs and times, and `replayed` to detect a retry. If the response is lost, check the original request ID or resend the identical commit. A fresh preview starts a separate intent, including deliberate parallel work. Never issue a fresh write to resolve an unknown outcome.
6. Receipts for the last 128 successful requests contain the request ID, digest, operation, result IDs and applicable times. They omit descriptions and stay out of Git and exported backups. Older requests are rejected. Verify actual records by ID and time after a restore, workspace reset or device change. Request IDs provide local retry protection only.

## JSON

预览的 `ok: true` 只表示检查通过，`applied: false` 表示还没写入。旧版本预览缺少该字段时，先保留草稿并升级 CLI。预览中的 `message` 供人阅读，程序用 `applied` 判断状态。提交或回执成功时返回 `applied: true` 和实际结果。没有收到成功回执时，先核对原请求。仅凭失败或中断无法判断写入结果。

On a preview, `ok: true` means validation succeeded and `applied: false` means no write occurred. If the field is absent, keep a draft and upgrade the CLI before applying. The preview `message` is for display. Use `applied` to check the state in code. A successful apply or receipt includes `applied: true` and the actual results. Errors and interruptions do not establish the outcome. Check the original receipt.

记录和日程预览的 `localTimes` 与 `commit.items` 顺序相同。起止时间含工作区时区偏移量。`durationMs` 为真实经过的毫秒数。计时仍在进行时 `to` 为 `null`。这个显示字段不随提交传回，`commit` 内的时间仍为 UTC。

For entries and scheduled plans, `localTimes` follows `commit.items` in order. Each time includes its workspace offset. Use `durationMs` for elapsed time. Open timers have `to: null`. Keep this display field outside the commit. Pass the original commit with its UTC timestamps unchanged.

Replace `W` with the exact workspace handle. Replace `C` with the entire returned object, not a quoted string. 下表中 `W` 取自 context，`C` 为预览返回的完整对象。

| Command                  | stdin                                                                                                      | Result · 结果                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `timeflow agent query`   | `{"workspace":"W","from":"2024-01-01","to":"2024-01-02","include":["entries","daily","gaps","overlaps"]}`  | Local dates inclusive · 按当地日期，含首尾                               |
| `timeflow agent query`   | `{"workspace":"W","id":"ID"}`                                                                              | `record` including `version` · 按完整 ID 核实，可带原始 `startedAt` 加速 |
| `timeflow agent query`   | `{"workspace":"W","collection":"tasks","search":"Review"}`                                                 | Candidate `records` · 候选记录                                           |
| `timeflow agent preview` | `{"workspace":"W","items":[{"op":"add","from":"2024-01-01T23:40","to":"2024-01-02T00:20","text":"Read"}]}` | `commit`, `overlaps` · UTC 时间，重叠项从 0 编号                         |
| `timeflow agent apply`   | `{"confirmed":true,"commit":C}`                                                                            | `requestId`, `results`, `replayed` · 整批使用同一事务                    |
| `timeflow agent receipt` | `{"workspace":"W","requestId":"R"}`                                                                        | Original result · 原始结果                                               |

`query` defaults to today's summary. Dates use `YYYY-MM-DD` for up to 366 days. `totalMs` sums completed intervals, `coveredMs` counts each millisecond once, `overlapMs` counts simultaneous time once, and `occupiedMs` includes running time through now. Optional `entries` expose record text. `daily` splits totals at local midnight. `gaps` requires unfiltered time. Resolve `excludedCount` conflicts before inferring gaps. Entry filters are `search`, `categoryId` and `tagId`. Optional collections are `tasks`, `projects`, `categories`, `tags`, `habits`, `plans`, `habitLogs` and `notes`. The last three accept date ranges.

默认只返回今日汇总。日期上限为 366 天。累计 `totalMs`、去重覆盖 `coveredMs`、重叠 `overlapMs` 统计已结束的记录，同时进行三项时重叠仅算一次。`occupiedMs` 还计入截至当前的计时。仅需要明细时请求 `entries`。`daily` 按本地午夜切分。`gaps` 只接受无筛选的区间，存在被排除的冲突记录时先核实，不推断空白。可按描述、分类或标签筛选。日程、习惯打卡与随手记也支持日期范围。

| `op`                    | Required fields · 必填                                | Optional · 可选                               |
| ----------------------- | ----------------------------------------------------- | --------------------------------------------- |
| `start`                 | —                                                     | `parallel:true`, details                      |
| `switch`                | `id, version` of current timer                        | `short`, details of new timer                 |
| `stop`                  | `id, version` if multiple                             | `short`                                       |
| `add`                   | `from, to`                                            | details                                       |
| `edit`                  | `id, version, startedAt, endedAt` from current record | Change one or more of `from, to` or details   |
| `task.add`              | `text`                                                | `date, deadline, projectId, categoryId, tags` |
| `task.done`             | `id, version`                                         | —                                             |
| `plan.add`              | `text, from, to`                                      | `taskId, projectId, categoryId, tags`         |
| `project.add`           | `text`                                                | —                                             |
| `habit.add`, `note.add` | `text, date`                                          | —                                             |
| `habit.check`           | Habit `id, version, date`                             | `amount`                                      |

Details · 记录字段为 `text, categoryId, tags, projectId, taskId, planId, habitId`。Tags are an array of names. Only `add` supports multiple items in a request. Time fields accept local ISO date-times with a `T` or explicit offsets. For ambiguous fall-back times include the offset. An open record has `endedAt:null`. Short timers require an explicit `keep` or `discard` if offered. Continue by doing nothing. New habits use daily check-ins.

`tags` 是名称数组。多项提交只支持 `add`。起止时间使用带 `T` 的本地日期时间或显式偏移量。夏令时回拨的重复时刻须加偏移量。计时中的 `endedAt` 为 `null`。不足一分钟的计时根据返回的选项明确保留或放弃，继续计时无需操作。创建习惯默认每日打卡。

Use `error.code` and `error.action`. 应按错误代码处理。

- `uninitialized`, `wrong_workspace`, `storage`, `incomplete` — check workspace · 核对工作区。
- `ambiguous`, `running`, `short_timer`, `invalid_time`, `invalid_request` — ask or correct input · 询问用户或修正输入。
- `stale`, `not_found`, `conflict` — recheck affected rows · 重查，冲突先在应用处理。
- `busy`, `unknown_result`, `expired` — reuse original request when safe or verify records · 只重试原请求，超出窗口时核实记录。
