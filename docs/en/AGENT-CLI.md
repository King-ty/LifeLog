**[简体中文](../zh-CN/AGENT-CLI.md)**

# Agent CLI reference

[Install the skill](AGENT-SKILL.md) · [CLI setup](INSTALL.md)

Use `lifelog` on macOS and Linux or `lifelog.exe` on Windows (bundled with the macOS/Windows desktop installers, or installed standalone; see [CLI setup](INSTALL.md)). For a source checkout with the shared-backend host built, use `node --experimental-strip-types cli/lifelog.mjs` (or `npm run cli -- <args>`); set `LIFELOG_HOST_BIN` if the host binary cannot be found automatically. Reuse the authorized desktop workspace via `TIMEFLOW_DIR` or the same `--path` on every call. The app's fixed zone or the system zone is used by default. Keep any `--timezone` override consistent. Full `status` still compares sync state.

1. Run `lifelog agent help` without opening data. Check `ok`, `protocol: 1`, `commands` and `actions`. Offer a read-only draft and an upgrade if unsupported.
2. `lifelog agent context` returns a local workspace handle, time, date, zone and active timers. Verify the intended directory first. Never create a new workspace, export data or sync by default.
3. Each command below takes one UTF-8 JSON object on stdin and returns one JSON object on stdout. Use a serializer and a fixed executable with separate arguments. Never interpolate record text into a shell. Check exit status (0 for success, 1 for failure) and `ok`. Use `--lang en` or `--lang zh-CN`.
4. Explicit instructions authorize only the requested scope. Ask first for proactive suggestions, inferred times, overlaps and ambiguous targets. Preview again after any edits or exclusions. Stop without consent. Pass the final `commit` unchanged. The caller must obtain authorization before setting `confirmed`. This assertion cannot verify a human response.
5. Keep the original commit private and available for retries. Use `results` for actual IDs and times, and `replayed` to detect a retry. If the response is lost, check the original request ID or resend the identical commit. A fresh preview starts a separate intent, including deliberate parallel work. Never issue a fresh write to resolve an unknown outcome.
6. Receipts for the last 128 successful requests contain the request ID, digest, operation, result IDs and applicable times. They omit descriptions and stay out of Git and exported backups. Older requests are rejected. Verify actual records by ID and time after a restore, workspace reset or device change. Request IDs provide local retry protection only.

## JSON

On a preview, `ok: true` means validation succeeded and `applied: false` means no write occurred. If the field is absent, keep a draft and upgrade the CLI before applying. The preview `message` is for display. Use `applied` to check the state in code. A successful apply or receipt includes `applied: true` and the actual results. Errors and interruptions do not establish the outcome. Check the original receipt.

For entries and scheduled plans, `localTimes` follows `commit.items` in order. Each time includes its workspace offset. Use `durationMs` for elapsed time. Open timers have `to: null`. Keep this display field outside the commit. Pass the original commit with its UTC timestamps unchanged.

Replace `W` with the workspace handle from `context`. Substitute the complete `commit` object for `C`, without quoting it. Use the original request ID for `R`.

| Command                  | stdin                                                                                                      | Result |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `lifelog agent query`   | `{"workspace":"W","from":"2024-01-01","to":"2024-01-02","include":["entries","daily","gaps","overlaps"]}`  | Inclusive range in local dates |
| `lifelog agent query`   | `{"workspace":"W","id":"ID"}`                                                                              | `record` and `version`. Include the original `startedAt` for a faster lookup. |
| `lifelog agent query`   | `{"workspace":"W","collection":"tasks","search":"Review"}`                                                 | Candidate `records` |
| `lifelog agent preview` | `{"workspace":"W","items":[{"op":"add","from":"2024-01-01T23:40","to":"2024-01-02T00:20","text":"Read"}]}` | `commit` in UTC and `overlaps` with zero-based indices |
| `lifelog agent apply`   | `{"confirmed":true,"commit":C}`                                                                            | `requestId`, `results` and `replayed` for one atomic batch |
| `lifelog agent receipt` | `{"workspace":"W","requestId":"R"}`                                                                        | Original result |

`query` defaults to today's summary. Dates use `YYYY-MM-DD` for up to 366 days. `totalMs` sums completed intervals, `coveredMs` counts each millisecond once, `overlapMs` counts simultaneous time once, and `occupiedMs` includes running time through now. Optional `entries` expose record text. `daily` splits totals at local midnight. `gaps` requires unfiltered time. Resolve `excludedCount` conflicts before inferring gaps. Entry filters are `search`, `categoryId` and `tagId`. Optional collections are `tasks`, `projects`, `categories`, `tags`, `habits`, `plans`, `habitLogs` and `notes`. The last three accept date ranges.

| `op`                    | Required fields                                | Optional                               |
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

Details include `text, categoryId, tags, projectId, taskId, planId, habitId`. Tags are an array of names. Only `add` supports multiple items in a request. Time fields accept local ISO date-times with a `T` or explicit offsets. For ambiguous fall-back times include the offset. An open record has `endedAt:null`. Short timers require an explicit `keep` or `discard` if offered. Continue by doing nothing. New habits use daily check-ins.

Use `error.code` and `error.action`.

- `uninitialized`, `wrong_workspace`, `storage`, `incomplete` — check workspace
- `ambiguous`, `running`, `short_timer`, `invalid_time`, `invalid_request` — ask or correct input
- `stale`, `not_found`, `conflict` — recheck affected rows
- `busy`, `unknown_result`, `expired` — reuse original request when safe or verify records
