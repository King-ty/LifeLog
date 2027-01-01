export const HELP_ZH = `LifeLog · 时间记录与生活档案
Usage: lifelog <command> [--path DATA_DIRECTORY] [--json] [--lang auto|zh-CN|en]

init                                  创建本地数据工作区
agent help                            自动化接口，查询、预览、提交和核对回执
habit add 名称 [--kind check|quantity|duration --target 数量 --unit 单位]
  时长来源可选 --match direct|category|tag [--match-id 分类或标签ID]
  目标范围 --bound min|max|range [--upper 上限分钟数] [--goal-alert on|off]
  [--frequency daily|weekdays|weekly-days|weekly-total --days 3 --weekdays 1,3,5]
  [--date 开始日期 --remind HH:mm --group any|morning|daytime|evening]
habit list|show ID|edit ID|pause ID|resume ID|archive ID|unarchive ID
habit check ID [--amount 数量 --date 日期 --note 备注]
habit set ID --amount 当日总量 [--date 日期]；habit skip ID；habit uncheck 打卡ID
habit start ID；habit report [ID] [--from 日期 --to 日期 --format csv]
  start/add/edit 可加 --habit ID|none，沿用共享同步与备份
project add 名称 [--budget 总分钟] [--weekly-budget 默认周分钟]
project list|show ID|edit ID|done ID|reopen ID|archive ID|unarchive ID|delete ID|restore ID
project budget ID --week YYYY-MM-DD --minutes 分钟|none（none 恢复默认）
project report [ID] [--week|--month|--from 日期 --to 日期] [--format csv]
  task/plan add/edit、start/add/edit 可加 --project ID|none
start [--text 内容] [--category 分类] [--parallel | --switch ID]    开始、并行或切换计时
stop [--id ID] [--text 内容] [--keep|--discard]  不足 1 分钟需保留实际时长或放弃，多项计时需指定 ID
add --from ISO --to ISO [--text 内容]    补记时间，可用 --timezone 指定时区
edit ID [--text 内容] [--from ISO]       编辑现有或进行中记录
repeat ID                            再做一次，开启新计时
split ID --at ISO [--apply]           预览拆分；--apply 保存
merge ID,ID [--apply]                 预览连续记录合并；--apply 保存
bulk-edit ID,ID [--category 名称|none] [--tag-mode add|remove|replace --tags 标签] [--apply]
undo-entry-edit                      撤销本机上次整理（后续修改时停止）
list [--date YYYY-MM-DD] [--deleted]    查询记录
search "关键词" [--type entry|task|plan|note]  搜索整个工作区
       [--deleted] [--limit 50] [--offset 0]  包含回收站／分页
status                                查看进行中的记录和同步状态
report [--week|--month|--date DATE]      分析累计、覆盖、分类、标签和每日趋势
       [--from DATE --to DATE] [--json]
delete ID / restore ID                删除或恢复记录
note add --text 文字 [--date DATE]      保存一条随手记，默认今天
note add --file FILE [--date DATE]      从纯文本文件保存，保留换行
note list [--date DATE] [--search 文字] [--deleted]
note show ID / note edit ID [--text 文字|--file FILE] [--date DATE]
note delete ID / note restore ID       移入回收站或恢复
note export --output FILE [--format zip|csv]
                                        导出 ZIP 备份（默认，独占创建不覆盖）或按 UTC 起始月流式导出 CSV
convert-backup FILE.json --output NEW.zip  将 旧版 JSON 备份（格式 v1）流式转换为 ZIP（不打开工作区）
import FILE.zip [--replace]                分批合并导入 ZIP；替换须先 --preview [--details] 后带 --expect-review r2-… 确认
cache info / clear                        查看或清理命令行同步缓存（不触碰本机记录与待上传变更）
backup list / create                      列出本机快照或立即创建快照
backup export ID --output FILE.zip        将某个本机快照流式转换为 ZIP（不含连接令牌）
backup restore ID                         恢复快照（先 --preview 再带 --expect-review r2-… 确认，断开远端）
remote set 仓库/地址/本机目录 [--branch main] [--provider github|gitee --owner X --repo Y] [--token T] [--remember false] [--forget-token]
                                        托管仓库走 GitHub/Gitee（凭据存系统钥匙串、与桌面端复用；--remember false 清除本工作区已存令牌、仅保存连接，sync 时用 --token/环境变量）
remote show / forget-token                查看当前连接与凭据状态，或从钥匙串清除令牌
check                            完整检查本机数据，必要时读取仓库共同版本，不上传
sync [--merge-workspace] [--yes] [--backup FILE.zip] [--token T] [--remember true]
                                        托管同步令牌顺序：--token 或 LIFELOG_SYNC_TOKEN（按次使用；加 --remember true 写入钥匙串）优先，否则用钥匙串已存令牌
                                        经共享同步引擎同步（与图形端一致：Git 优先、托管 API 回退；本地/直连 Git 不回落接口）
conflicts list                            查看保留的本机／远端冲突候选
conflicts resolve ID --use local|remote

doctor                                    校验共享存储、引用及本地状态

--path 默认 ~/.local/share/timeflow，可设置 TIMEFLOW_DIR。令牌也可用环境变量 LIFELOG_SYNC_TOKEN（仅本次使用，不落盘）。
--lang 覆盖 TIMEFLOW_LANG，其次跟随系统语言（LC_ALL / LC_MESSAGES / LANG）。
界面语言不改变 JSON 字段、用户内容或导出格式。
说明可开始前、进行中、结束后填写。原始 JSON 可直接阅读和管理。
`;
export const HELP_EN_NEW = `LifeLog · Time tracking & life journal
Usage: lifelog <command> [--path DATA_DIRECTORY] [--json] [--lang auto|zh-CN|en]

agent help                            JSON queries, previews, commits and receipts

habit add NAME [--kind check|quantity|duration --target AMOUNT --unit UNIT]
  Goal bounds: --bound min|max|range [--upper MINUTES] [--goal-alert on|off]
  Duration source: --match direct|category|tag [--match-id CATEGORY_OR_TAG_ID]
  [--frequency daily|weekdays|weekly-days|weekly-total --days 3 --weekdays 1,3,5]
  [--date START_DATE --remind HH:mm --group any|morning|daytime|evening]
habit list|show ID|edit ID|pause ID|resume ID|archive ID|unarchive ID
habit check ID [--amount N --date DATE --note TEXT]
habit set ID --amount TOTAL [--date DATE]; habit skip ID; habit uncheck LOG_ID
habit start ID; habit report [ID] [--from DATE --to DATE --format csv]
  start/add/edit accept --habit ID|none; shared sync and backups include habits
init                                      Create a local workspace
project add NAME [--budget MINUTES] [--weekly-budget MINUTES]
project list|show ID|edit ID|done ID|reopen ID|archive ID|unarchive ID|delete ID|restore ID
project budget ID --week YYYY-MM-DD --minutes MINUTES|none (restore default)
project report [ID] [--week|--month|--from DATE --to DATE] [--format csv]
  task/plan add/edit and start/add/edit accept --project ID|none
start [--text TEXT] [--category NAME] [--parallel | --switch ID]  Start, add or switch a timer
stop [--id ID] [--text TEXT] [--keep|--discard]  Save elapsed time or discard when under one minute
add --from ISO --to ISO [--text TEXT]       Log time; --timezone sets input time zone
edit ID [--text TEXT] [--from ISO] [--to ISO]  Edit an entry
repeat ID                                 Start a fresh timer from an entry
split ID --at ISO [--apply]                Preview a split; --apply saves
merge ID,ID [--apply]                      Preview adjacent entry merge; --apply saves
bulk-edit ID,ID [--category NAME|none] [--tag-mode add|remove|replace --tags TAGS] [--apply]
undo-entry-edit                           Undo the last edit if entries have not changed
list [--date YYYY-MM-DD] [--deleted]        List entries
search "QUERY" [--type entry|task|plan|note]  Search the workspace
       [--deleted] [--limit 50] [--offset 0]  Include trash / paginate
status                                    Show running timers and sync state
report [--week|--month|--date DATE]         Analyze totals, coverage, categories, tags and daily trends
       [--from DATE --to DATE] [--json]
delete ID / restore ID                    Delete or restore an entry
note add --text TEXT [--date DATE]          Save a note (today by default)
note add --file FILE [--date DATE]          Import plain text, preserving newlines
note list [--date DATE] [--search TEXT] [--deleted]
note show ID / note edit ID [--text TEXT|--file FILE] [--date DATE]
note delete ID / note restore ID           Move to trash or restore
note export --output FILE [--format zip|csv]
                                            Export ZIP (default, never overwrites) or stream entries to CSV
convert-backup FILE.json --output NEW.zip   Stream-convert a legacy JSON backup (format v1) to ZIP (no workspace needed)
import FILE.zip [--replace]                 Merge a ZIP in bounded batches; replacement requires --preview [--details] then --expect-review r2-…
cache info / clear                          Show or clear the CLI sync cache (never touches local records)
backup list / create                        List local snapshots or create one now
backup export ID --output FILE.zip          Stream-convert a snapshot to ZIP (no tokens)
backup restore ID                           Restore snapshot (preview first, confirm with --expect-review r2-…)
remote set REPO|URL|DIR [--branch main] [--provider github|gitee --owner X --repo Y] [--token T] [--remember false] [--forget-token]
                                            Hosted repos use GitHub/Gitee (shared OS-keychain credentials; --remember false clears stored token & saves only connection, pass per-run --token/env); folders/URLs use Git
remote show / forget-token                  Show connection & credential state, or clear the stored token
check                            Check all local data, reading the Git base if needed. No upload.
sync [--merge-workspace] [--yes] [--backup FILE.zip] [--token T] [--remember true]
                                            Shared sync engine (Git-first, API fallback for hosted targets like GUI; local/direct Git never use APIs)
conflicts list                              Show local and remote conflict candidates
conflicts resolve ID --use local|remote
doctor                                      Validate shared storage, references and local state

--path defaults to ~/.local/share/timeflow; override with TIMEFLOW_DIR. Tokens may also come from LIFELOG_SYNC_TOKEN (per-run, not persisted).
--lang overrides TIMEFLOW_LANG, then system locale (LC_ALL / LC_MESSAGES / LANG).
Descriptions can be added before, during or after tracking. JSON data and exports
retain their existing schema and user content, regardless of display language.
`;
