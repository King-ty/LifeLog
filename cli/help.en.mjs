export const HELP_EN = `LifeLog · Time tracking & life journal
Usage: timeflow <command> [--path DATA_DIRECTORY] [--json] [--lang auto|zh-CN|en]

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
  start/add/edit accept --habit ID|none; Git sync and backups include habits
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
note export --output FILE [--date DATE] [--search TEXT]  Export plain text
plan add TITLE --from TIME --to TIME       Schedule an event, including future times
plan add TITLE --date DATE [--through DATE]  All-day event, inclusive end date
plan list [--from DATE --to DATE] [--deleted] [--search TEXT]
plan show ID / plan report ID              Event details, planned and actual time
plan add TITLE ... --repeat daily|weekdays|weekly|monthly [--until DATE]
                   --remind 0|5|10|15|30|60|1440 (minutes)
plan edit/delete ID --scope this|future|all  Recurring event change scope
plan review [--from DATE --to DATE] [--format csv]  Review planned vs actual time
plan reminders                            List reminders (no system notifications)
plan edit ID [--title TITLE] [--from TIME --to TIME|--date DATE]
plan start ID                             Start tracking an event
plan delete ID / plan restore ID           Cancel or restore; keep time entries
plan done ID / plan skip ID / plan reopen ID  Complete, skip or reopen an occurrence
  Optional: --task ID --category NAME --tag TAG --notes TEXT --allow-overlap
  Entry add/start/edit/list support --plan ID to link an event
task add TITLE [--plan DATE] [--deadline DATE] [--estimate MINUTES]
               [--notes TEXT] [--category NAME] [--tag TAG,TAG]
task list [--view today|inbox|upcoming|all|completed|deleted] [--search TEXT]
task show ID / task report ID              Task details, estimated and actual time
task edit ID [--title TITLE] [--plan DATE|none] [--deadline DATE|none]
             [--estimate MINUTES|none] [--notes TEXT] [--category NAME|none] [--tag TAG]
task done ID / task reopen ID              Complete or reopen; timers keep running
task add/edit ... --plan DATE|DATETIME --deadline DATE|DATETIME
task add/edit ... --remind MINUTES|none | --remind-deadline MINUTES | --remind-at DATETIME
task add/edit ... --repeat daily|weekdays|weekly|monthly|none [--until DATE]
task delete ID / task restore ID           Move to trash or restore; keep time entries
task arrange ID --from TIME --to TIME [--remind MINUTES|none]
task start ID                             Track a task using its title, category and tags
start / add / edit support --task ID; edit --task none removes the link
category add NAME [--color HEX] [--icon NAME]
export --output FILE [--format json|csv|zip]
import FILE [--replace]                    Merge a ZIP or workspace JSON. Replacement requires preview
migrate-paths [--git] [--rollback ID]     Preview conversion to UTC day files locally or on the linked Git branch
  Add --apply --expect-review VERSION to apply the same plan and retain the reverse path map.
cache status / clear                      Measure storage or verify and keep a shallow Git cache
backup compact FILE --output NEW_FILE     Validate and save compact JSON without opening a workspace
backup list / create                      List local snapshots or create one now
backup export ID --output FILE            Export a snapshot without connection tokens
backup restore ID                         Restore and disconnect from the remote
  Both full restores require --preview [--details] first. Replace it with --expect-review VERSION to confirm. [restore-review-v1]
remote set URL [--branch main]             Connect GitHub, Gitee or a local Git remote
sync                                      Sync through Git
     [--merge-workspace]                   Confirm joining another workspace
  Add --backup FILE.zip before import, restore, join, batch edits or migration to export first.
conflicts list                            Show local and remote conflict candidates
conflicts resolve ID --use local|remote
doctor                                    Validate files, references and local recovery state

--path defaults to ~/.local/share/timeflow; override with TIMEFLOW_DIR.
--lang overrides TIMEFLOW_LANG, then system locale (LC_ALL / LC_MESSAGES / LANG).
Descriptions can be added before, during or after tracking. JSON data and exports
retain their existing schema and user content, regardless of display language.
`;
