# timeflow agent · 命令参考

Use `timeflow agent help` and `timeflow agent context` first, subject to the consent rules in [LifeLog](../SKILL.md). Keep the same trusted executable, workspace and zone. A terminal approval alone cannot authorize recording.

先按授权范围核对版本与工作区。每次调用只发送一个 UTF-8 JSON 对象。用序列化工具写入标准输入，正文不得拼入命令行。所有日期、名称和选项都来自用户本次请求或已核实的工作区。

## Read · 查询

`W` stands for the exact `context.workspace`. Use local calendar dates including both endpoints, up to 366 days per query. Request `entries` only when you need the text. ID lookup returns `record`. Collection searches return `records`.

将 `W` 换成工作区代号。起止日期按本地日历计算，含首尾，最长 366 天。只查汇总时省略 `include`。查询候选后用完整 ID 核实，重名时等用户选择。

| 中文                                   | English                             | `timeflow agent query`                                                                             |
| -------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| 今天用了多少时间？                     | How much time did I log today?      | `{"workspace":"W"}`                                                                                |
| 这两天每天多久？哪些时段有空白或重叠？ | Show both days, gaps and overlaps.  | `{"workspace":"W","from":"2024-01-01","to":"2024-01-02","include":["daily","gaps","overlaps"]}`    |
| 找这两天的「读书」记录                 | Find “Reading” over these two days. | `{"workspace":"W","from":"2024-01-01","to":"2024-01-02","search":"Reading","include":["entries"]}` |
| 核对选中的记录                         | Verify the selected entry.          | `{"workspace":"W","id":"ID","startedAt":"START"}`                                                  |
| 找「校对」待办                         | Find the “Proofread” task.          | `{"workspace":"W","collection":"tasks","search":"Proofread"}`                                      |
| 查可选分类                             | List available categories.          | `{"workspace":"W","collection":"categories"}`                                                      |

- `totalMs` adds completed durations, `coveredMs` counts the union, `overlapMs` counts simultaneous time once. `occupiedMs` includes active timers through now. `daily` splits at local midnight. Always name the reporting zone. Use unfiltered `gaps` only. If `excludedCount` is positive, disclose omitted conflicts and withhold conclusions about missing time.
- 累计时长会相加，并行工作在去重覆盖时间里只计一次。重叠时长不重复计，进行中的计时只纳入已占用时段。按当地午夜拆分每天的时长，说明时区。只查无筛选的空白，冲突记录被排除时不推断漏记。
- Filter entries with `categoryId` or `tagId`. Other collections include `projects`, `tags`, `habits`, `plans`, `habitLogs` and `notes`. Only the last three accept date ranges. 按分类或标签查记录时用 ID。日程、打卡和随手记支持日期范围。

## Preview · 预览

Send `{"workspace":"W","items":[ITEM]}` to `timeflow agent preview`. Replace `ITEM` with an object below. Substitute the user's actual text in their own language. Replace `ID` and `V` with the current target's `id` and `version`, `START` and `END` with its exact `startedAt` and `endedAt`, and `CAT` with the chosen category ID. For an open timer use JSON `null` for `endedAt`.

按用户原文填写名称，表中的英文仅供演示。目标 ID、版本、原起止时间和分类 ID 都从查询结果取。批量仅支持多条 `add`。起止使用本地日期时间或带偏移量的时间。夏令时重复时刻需确认偏移量。

| 中文                                                      | English                                                                           | ITEM                                                                                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 补记 2024 年 1 月 1 日 23:40 到次日 00:20 的「读书」      | Log “Reading” from Jan 1, 2024 at 23:40 to 00:20 the next day.                    | `{"op":"add","text":"Reading","from":"2024-01-01T23:40","to":"2024-01-02T00:20"}`                                                       |
| 把选中记录改到 00:30 结束，归入选定分类，标签改为「专注」 | Change the end to 00:30, use the selected category and replace tags with “Focus”. | `{"op":"edit","id":"ID","version":"V","startedAt":"START","endedAt":"END","to":"2024-01-02T00:30","categoryId":"CAT","tags":["Focus"]}` |
| 开始「写作」计时                                          | Start timing “Writing”.                                                           | `{"op":"start","text":"Writing"}`                                                                                                       |
| 同时开始「听课」                                          | Also start “Lecture” in parallel.                                                 | `{"op":"start","text":"Lecture","parallel":true}`                                                                                       |
| 把选中的计时切换到「休息」                                | Switch the selected timer to “Break”.                                             | `{"op":"switch","id":"ID","version":"V","text":"Break"}`                                                                                |
| 结束选中的计时                                            | Stop the selected timer.                                                          | `{"op":"stop","id":"ID","version":"V"}`                                                                                                 |
| 新建「论文」项目                                          | Create the “Thesis” project.                                                      | `{"op":"project.add","text":"Thesis"}`                                                                                                  |
| 在这个项目下加一条 1 月 2 日的待办「校对」                | Add “Proofread” to that project for Jan 2.                                        | `{"op":"task.add","text":"Proofread","date":"2024-01-02","projectId":"PROJECT"}`                                                        |
| 把选中的待办标为完成                                      | Mark that task done.                                                              | `{"op":"task.done","id":"ID","version":"V"}`                                                                                            |
| 1 月 3 日 10 点到 11 点安排「讨论」                       | Schedule “Discussion” on Jan 3 from 10 to 11 am.                                  | `{"op":"plan.add","text":"Discussion","from":"2024-01-03T10:00","to":"2024-01-03T11:00"}`                                               |
| 从 1 月 1 日开始每天「散步」                              | Create a daily “Walk” habit starting Jan 1.                                       | `{"op":"habit.add","text":"Walk","date":"2024-01-01"}`                                                                                  |
| 给这个习惯补打 1 月 2 日的卡                              | Check in for that habit on Jan 2.                                                 | `{"op":"habit.check","id":"ID","version":"V","date":"2024-01-02"}`                                                                      |
| 写一条 1 月 2 日的随手记「明天带书」                      | Save “Bring a book tomorrow” as a note for Jan 2.                                 | `{"op":"note.add","date":"2024-01-02","text":"Bring a book tomorrow"}`                                                                  |

`PROJECT` is the selected project ID. Entries can also link to a `taskId`, `planId` or `habitId`. Use `from` to adjust a start. Omit fields that should stay unchanged. `tags` replaces the full set of tag names. To append one, look up existing `tagIds` in `tags` and retain the other names.

`PROJECT` 使用已选项目 ID。可按需关联待办、日程或习惯。修改起点用 `from`，无需修改的字段省略。`tags` 会替换标签，追加时先核对并保留其他标签。

## Review, save and recover · 确认、保存和恢复

1. Expect `applied: false` on preview. If missing, stop and upgrade. Check `localTimes` for entries and plans. Convert any UTC overlaps to the workspace zone. `item` and `otherItem` start at zero. Use a new preview for an approved subset. Never edit a returned `commit`. 预览尚未保存，缺少该字段时先升级。用 `localTimes` 核对记录和日程的当地时间。预览的重叠项从 0 编号。只提交用户选中的内容时重新预览。不得改写返回的 `commit`。
2. For `short_timer` ask about `error.choices`. On an explicit choice preview again with `"short":"keep"` or `"short":"discard"`. Continuing is a no-op. 不足一分钟时只提供返回的选项，继续计时不写入，放弃须明确同意。
3. For an authorized preview only, `timeflow agent apply` takes `{"confirmed":true,"commit":C}`. `C` is the entire returned object. Verify `ok`, `applied: true`, `requestId` and `results`. 确认后原样提交，核实 `applied: true` 和回执中的实际 ID。`replayed:true` 表示同一请求已生效。
4. If interrupted, `timeflow agent receipt` takes `{"workspace":"W","requestId":"R"}` using the original `commit.requestId`. For `busy` or `unknown_result` check the receipt and retry only the unchanged authorized commit in that same workspace. For `expired`, a restore or another device, verify records by ID and time. 最近 128 次成功提交的回执仅保存在本机。超窗、恢复或换设备后按 ID 和时间核实，不另建请求来试错。
5. On `stale`, `ambiguous`, `invalid_time`, `running` or `not_found`, resolve the affected choice first. For `conflict`, `wrong_workspace`, `incomplete`, `storage` or `uninitialized` stop and ask the user to check LifeLog. 出错时按 `error.code` 和 `error.action` 处理。工作区有误、数据不全或存在冲突时停下核实，不猜测结果。
