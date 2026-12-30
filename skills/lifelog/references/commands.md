# timeflow agent · 命令参考

Follow [LifeLog](../SKILL.md) consent rules first. Run `timeflow agent help` and then `timeflow agent context` only as authorized. Keep the same workspace and zone. `W` is the returned `workspace`.

在授权范围内核对版本和工作区。将 `W` 换成工作区代号。下列命令通过标准输入接收一个 UTF-8 JSON 对象。正文不得拼入命令行。

## timeflow agent query · 查询

Use inclusive local dates, up to 366 days. Request `entries` only if needed. ID lookup returns `record`, collection searches return `records`. 用当地日期，含首尾，最长 366 天。汇总省略 `include`。重名时等用户选择。

- 今天用了多少时间？ · How much time did I log today? `{"workspace":"W"}`
- 这两天每天多久？哪些时段有空白或重叠？ · Show both days, gaps and overlaps. `{"workspace":"W","from":"2024-01-01","to":"2024-01-02","include":["daily","gaps","overlaps"]}`
- 找这两天的「读书」记录 · Find “Reading” over these two days. `{"workspace":"W","from":"2024-01-01","to":"2024-01-02","search":"Reading","include":["entries"]}`
- 核对选中的记录 · Verify the selected entry. `{"workspace":"W","id":"ID","startedAt":"START"}`
- 找「校对」待办 · Find the “Proofread” task. `{"workspace":"W","collection":"tasks","search":"Proofread"}`
- 查可选分类 · List available categories. `{"workspace":"W","collection":"categories"}`

- `totalMs` sums completed durations. `coveredMs` counts their union. `overlapMs` counts concurrent time once. `occupiedMs` includes active timers. `daily` splits at local midnight. Name the zone. 累计可相加，覆盖和重叠需去重。进行中只计入占用。按当地午夜分摊。
- Use `gaps` unfiltered. If `excludedCount` is positive, mention omitted conflicts and withhold gap conclusions. 只查无筛选的空白，排除冲突时不推断漏记。
- Filter entries by `categoryId` or `tagId`. Other collections include `projects`, `tags`, `habits`, `plans`, `habitLogs` and `notes`. Only the last three accept dates. 日程、打卡和随手记支持日期范围。

## timeflow agent preview · 预览

Send `{"workspace":"W","items":[ITEM]}`. Replace `ITEM` with a row below. Use the user's own text. Replace `ID` and `V` with the current `id` and `version`, `START` and `END` with `startedAt` and `endedAt` (JSON `null` for an open timer), `CAT` and `PROJECT` with the selected category and project IDs. Only `add` supports batches.

名称按用户原文填写。从查询结果取目标 ID、版本和原起止时间。仅 `add` 可批量。用当地日期时间或带偏移量的时间。夏令时重复时刻需指定偏移量。

- 补记 2024 年 1 月 1 日 23:40 到次日 00:20 的「读书」 · Log “Reading” from Jan 1, 2024 at 23:40 to 00:20 the next day. `{"op":"add","text":"Reading","from":"2024-01-01T23:40","to":"2024-01-02T00:20"}`
- 把选中记录改到 00:30 结束，归入选定分类，标签改为「专注」 · Change the end to 00:30, use the selected category and replace tags with “Focus”. `{"op":"edit","id":"ID","version":"V","startedAt":"START","endedAt":"END","to":"2024-01-02T00:30","categoryId":"CAT","tags":["Focus"]}`
- 开始「写作」计时 · Start timing “Writing”. `{"op":"start","text":"Writing"}`
- 同时开始「听课」 · Also start “Lecture” in parallel. `{"op":"start","text":"Lecture","parallel":true}`
- 把选中的计时切换到「休息」 · Switch the selected timer to “Break”. `{"op":"switch","id":"ID","version":"V","text":"Break"}`
- 结束选中的计时 · Stop the selected timer. `{"op":"stop","id":"ID","version":"V"}`
- 新建「论文」项目 · Create the “Thesis” project. `{"op":"project.add","text":"Thesis"}`
- 在这个项目下加一条 1 月 2 日的待办「校对」 · Add “Proofread” to that project for Jan 2. `{"op":"task.add","text":"Proofread","date":"2024-01-02","projectId":"PROJECT"}`
- 把选中的待办标为完成 · Mark that task done. `{"op":"task.done","id":"ID","version":"V"}`
- 1 月 3 日 10 点到 11 点安排「讨论」 · Schedule “Discussion” on Jan 3 from 10 to 11 am. `{"op":"plan.add","text":"Discussion","from":"2024-01-03T10:00","to":"2024-01-03T11:00"}`
- 从 1 月 1 日开始每天「散步」 · Create a daily “Walk” habit starting Jan 1. `{"op":"habit.add","text":"Walk","date":"2024-01-01"}`
- 给这个习惯补打 1 月 2 日的卡 · Check in for that habit on Jan 2. `{"op":"habit.check","id":"ID","version":"V","date":"2024-01-02"}`
- 写一条 1 月 2 日的随手记「明天带书」 · Save “Bring a book tomorrow” as a note for Jan 2. `{"op":"note.add","date":"2024-01-02","text":"Bring a book tomorrow"}`

Use `from` to edit a start. Omit unchanged fields. Entries can link to `taskId`, `planId` or `habitId`. `tags` replaces all names. To append, resolve existing `tagIds` via `tags` and retain the original names. 调整起点用 `from`，不改的字段省略。追加标签要保留原有名称。

## Review, save and recover · 确认、保存和恢复

1. Require `applied: false`. Check `localTimes` and convert overlaps to local time. `item` and `otherItem` start at zero. Preview an approved subset afresh. 预览未保存，缺字段先升级。核对当地时间。重叠从 0 编号。只保存部分时重新预览。
2. For `short_timer` ask about `error.choices`. Preview again with `"short":"keep"` or `"short":"discard"` only on explicit choice. Continuing needs no write. 不足一分钟时提供返回的选项，放弃须明确同意。
3. `timeflow agent apply` takes `{"confirmed":true,"commit":C}`. Use the entire approved commit unchanged. Check `ok`, `applied: true`, `requestId` and `results`. 确认后原样提交，核对成功标记和实际 ID。`replayed: true` 表示原请求已生效。
4. `timeflow agent receipt` takes `{"workspace":"W","requestId":"R"}` with the original `commit.requestId`. On interruption, `busy` or `unknown_result` check the receipt first. Retry only the identical authorized commit. 最近 128 次成功提交的回执仅存本机。超窗、恢复或换设备后按 ID 和时间核实，不新建请求试错。
5. Resolve `stale`, `ambiguous`, `invalid_time` or `running` with the user. Stop on conflicts, wrong workspace, incomplete history or storage failures. 按 `error.code` 和 `error.action` 处理。数据不全或有冲突时停下核实。
