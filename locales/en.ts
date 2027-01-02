import type { zhCN } from './zh-CN.ts';
export const en = {
  'LifeLog 核心无法处理这次操作。请重新加载应用后重试。':
    'LifeLog could not process this action. Reload the app and try again.',
  '无法加载 LifeLog 核心。请重试。':
    'LifeLog could not load its core. Please try again.',
  '该日期或时间不存在，请重新选择':
    'This date or time does not exist. Choose another one.',
  '用法：backup list / create / export ID --output FILE.zip / restore ID':
    'Usage: backup list / create / export ID --output FILE.zip / restore ID',
  '用法：remote set / show / forget-token':
    'Usage: remote set / show / forget-token',
  完整检查: 'Full check',
  '已检查 {{count}} 条记录。': 'Checked {{count}} entries.',
  '检查全部记录并重建索引。若文件在应用外被修改，可能需要读取仓库中的共同版本。检查本身不会上传。':
    'Check every entry and rebuild the index. If files changed outside LifeLog, this may read the last synced version from the repository. The check does not upload data.',
  '检查全部本机记录并计算数据大小。检查本身不会上传。':
    'Check all local entries and calculate the size of your data. The check does not upload data.',
  检查后显示: 'Run a check',
  '转换远端仓库？': 'Upgrade the remote repository?',
  '将仓库中的 {{count}} 条记录按 UTC 开始日整理为 {{days}} 个文件，提交一次并保留历史。旧版应用将无法继续同步。上传本机修改前会另行确认。':
    'Group {{count}} remote entries into {{days}} files by UTC start day in one commit. Git history stays intact. Older apps will no longer sync. Uploading local edits requires separate confirmation.',
  确认转换仓库: 'Upgrade repository',
  '仓库仍使用旧格式，请手动同步并确认转换。':
    'This repository uses the old format. Start a manual sync to review the upgrade.',
  '此仓库需要在图形端或原生 Git 同步下完成布局转换。':
    'Open this repository through the GUI or native Git sync to convert its entry layout first.',
  升级本机数据格式: 'Upgrade local storage',
  '未能完成检查或转换。请重新检查本机数据。':
    'The check or upgrade could not finish. Check the workspace again.',
  '本机数据未更改。可以关闭应用，稍后再升级。':
    'Local data is unchanged. You can close the app and upgrade later.',
  '检测到旧版工作区。升级后，时间记录按天保存，旧版应用将无法直接打开。选择暂不升级会保留原样。':
    'This workspace uses an older format. Upgrading groups entries by day. Older apps will no longer open it. Choose Not now to leave it unchanged.',
  '本次只转换本机数据，并暂停自动同步。远端仓库需另行确认转换。':
    'Only local data will change. Automatic sync will pause. Upgrading a remote repository requires separate approval.',
  重新检查工作区: 'Check workspace again',
  暂不升级: 'Not now',
  '正在转换记录…': 'Upgrading entries…',
  立即转换: 'Upgrade now',
  重试: 'Retry',
  临时计时: 'Temporary timer',
  '请在另一个窗口继续临时计时。':
    'Continue the temporary timer in the other window.',
  '临时计时仍在本机，暂未写入工作区。':
    'Your timer is still on this device. It could not be saved to the workspace yet.',
  '无法读写本机临时计时，请检查可用存储空间。':
    'Cannot access temporary timers. Check storage on this device.',
  结束临时计时: 'Stop temporary timer',
  开始临时计时: 'Start temporary timer',
  '已暂存 {{count}} 条，工作区就绪后自动保存。':
    '{{count}} saved locally. They will transfer when the workspace is ready.',
  '先记在本机，工作区就绪后自动保存。':
    'Kept on this device until the workspace is ready.',
  '新计时与原有计时同时进行。':
    'Your new timer is running alongside existing timers.',
  查看计时: 'View timers',
  '可清缓存含 Git 浅克隆和最多 {{size}} 的临时正文。清理后下次同步将重新浅克隆，历年记录、待同步修改、合并依据和下载进度均会保留。':
    'The cache includes shallow Git clones and up to {{size}} of temporary file contents. Sync will clone again after clearing. All offline records, pending edits, merge bases and download progress are kept.',
  'Git 仓库拒绝了这次提交，请检查写入权限和分支规则。本机修改已保留。':
    'Git rejected this update. Check write access and branch rules. Your local changes are safe.',
  连接方式: 'Connection type',
  '托管仓库（GitHub / Gitee）': 'Hosted repository (GitHub / Gitee)',
  '本机 Git 仓库文件夹': 'Local Git repository folder',
  '直连 Git 地址（SSH / HTTPS）': 'Direct Git URL (SSH / HTTPS)',
  '网页版仅支持 GitHub / Gitee 托管仓库；本机文件夹与直连 Git 请使用桌面端或 CLI。':
    'The web app connects to hosted GitHub / Gitee repositories only. Use the desktop app or CLI for local folders and direct Git URLs.',
  '移动端与鸿蒙暂不支持本机文件夹或 SSH 直连仓库，请使用 GitHub / Gitee 托管仓库。':
    'Local folders and direct SSH repositories are not available on mobile or HarmonyOS yet; use a hosted GitHub / Gitee repository.',
  当前同步目标: 'Active sync target',
  '当前设备不支持此连接方式。':
    'This connection type is not available on this device.',
  仓库文件夹: 'Repository folder',
  点击选择或输入本机仓库文件夹路径:
    'Choose a folder or type a local repository path',
  '选择文件夹…': 'Choose folder…',
  'Git 地址': 'Git URL',
  '仅读写 LifeLog 数据文件，不会改动仓库里的其他文件，也不会执行仓库钩子。空文件夹需确认后才会初始化；非空且非 LifeLog 仓库的文件夹会被拒绝。':
    'Only LifeLog data files are read or written; other repository files stay untouched and Git hooks are never run. Empty folders are initialized only after confirmation, and non-empty non-LifeLog folders are refused.',
  '使用本机 SSH 代理或 Git 凭据助手鉴权，无需令牌。公开托管域名请改用托管仓库方式。':
    'Authenticates via your local SSH agent or Git credential helpers—no token needed. For public hosting domains, use the hosted repository mode instead.',
  '连接已保存；首次同步前会确认目标，空文件夹需确认后初始化':
    'Connection saved. You will be asked to confirm the target before first sync; an empty folder is initialized only after confirmation.',
  '尚未初始化工作区，请先运行 lifelog init。':
    'Workspace not initialized yet. Run lifelog init first.',
  '仓库属于另一个工作区，已保留本机数据；确认合并本机与仓库后运行 lifelog sync --merge-workspace（可加 --backup FILE.zip，非交互确认加 --yes）。':
    'This repository belongs to another workspace; local data is kept. To merge local records into it, run lifelog sync --merge-workspace (add --backup FILE.zip to export first, --yes to confirm non-interactively).',
  '导入的备份属于另一个工作区（备份身份不同），已保留本机数据；如需载入请使用替换导入（import FILE.zip --replace，需预览确认）。':
    'Import refused because the backup belongs to a different workspace identity; local data is kept. To load it, use replace import (import FILE.zip --replace) with preview confirmation.',
  '需要先用 --preview 查看分批恢复摘要，再携带对应的 r2- 确认码执行恢复（旧版确认码不再支持）。':
    'Run with --preview to inspect the batched restore summary, then confirm with the matching r2- code (legacy confirmation codes are not supported).',
  '不再直接导入 旧版 JSON 备份（格式 v1），请先运行 lifelog convert-backup 将其转换为 ZIP。':
    'Direct import of legacy JSON backups (format v1) is no longer supported. Run lifelog convert-backup to convert them to ZIP first.',
  '初始化这个同步仓库？': 'Initialize this sync repository?',
  '该文件夹或分支尚无 LifeLog 数据。确认后会在这里建立同步仓库并写入首批提交（本机已有记录会一并写入）。':
    'This folder or branch has no LifeLog data yet. Confirming creates the sync repository here and writes the first commit (including any records already on this device).',
  确认初始化: 'Initialize',
  '本机/直连仓库': 'Local / direct Git repository',
  '该仓库目标仅支持 Git 同步，不支持走 GitHub/Gitee 接口，已停止本次请求。':
    'This target syncs over Git only. GitHub/Gitee API requests are disabled for it, so this request was stopped.',
  'Git 通道暂时不可用，已停止本次同步（本地与直连 Git 目标不回退到网络接口）；本机记录已保留，请稍后重试。':
    'Git sync is temporarily unavailable. Local and direct Git targets never fall back to web APIs; your local records are kept, please retry.',
  '所选仓库不是 LifeLog 同步仓库（缺少 LifeLog 清单），已拒绝写入，未改动其中任何文件。':
    'The chosen repository is not a LifeLog sync repository (missing LifeLog manifest). Writing is refused and no files were modified.',
  '所选文件夹非空且不是 Git 同步仓库，已拒绝初始化与写入，其中内容保持原样。':
    'The chosen folder is non-empty and not a Git sync repository. Initialization and writing are refused; contents remain untouched.',
  '该仓库格式或目标在当前设备不受支持，未写入任何内容。':
    'This repository format or endpoint is unsupported on this device. Nothing was written.',
  '远端分支状态已变化，已停止本次写入，本机记录已保留，请重新同步。':
    'The remote branch changed. Writing stopped, your local records are kept; sync again.',
  '所选仓库或本机缓存的文件夹路径过长（Windows 路径长度上限），请改用更浅的目录存放仓库或数据后重试；本机记录已保留。':
    'The repository or local cache folder path is too long for Windows path limits. Move the repository or data directory closer to the drive root and retry; your local records are kept.',
  '目标仓库的分支尚无提交，需要确认后才能开始写入。':
    'The target repository branch has no commits yet. Confirmation is required before writing.',
  '其余记录已同步，冲突和关联记录仍待处理':
    'Other records synced. Conflicting and linked records are still on hold.',
  '冲突和关联记录待处理，其余记录可继续同步':
    'Conflicting and linked records are on hold. Other records can sync.',
  '无法确认冲突影响范围，已暂停同步，请先解决冲突':
    'Sync paused because the affected records could not be verified. Resolve the conflicts first.',
  '同步数据约 {{files}} 个文件、{{size}} MiB，按批处理。':
    'About {{files}} files ({{size}} MiB), processed in batches.',
  '单个同步对象超出大小限制（读取 64 MiB、暂存上传 16 MiB），本机记录已保留':
    'A sync object exceeds its size limit (64 MiB read, 16 MiB staged upload). Your local records are safe.',
  '请指定 ZIP 或 JSON 文件': 'Specify a ZIP or JSON file.',
  '在“访问令牌”中粘贴令牌，点击“保存连接”。默认开启自动同步。首次上传需要确认目标，两边都有数据时可以先导出备份再合并。':
    'Paste the token in Access token and save the connection. Automatic sync is enabled by default. Confirm the destination before the first upload. When both sides contain data, you can export a backup before merging.',
  '整理后的记录已有修改或冲突，无法直接撤销。请核对变更。':
    'These records have changed or have conflicts. Review the changes before undoing.',
  '两边都有数据，请确认后运行 sync --merge-workspace，可加 --backup FILE.zip。':
    'Both workspaces contain data. Confirm with sync --merge-workspace. Add --backup FILE.zip to export first.',
  '请指定尚不存在的 ZIP 文件，导出或转换用 --output，操作前备份用 --backup。':
    'Choose a new ZIP file. Use --output for export or conversion and --backup for a safety copy.',
  '已更换数据仓库，请确认后运行 sync --merge-workspace，可加 --backup FILE.zip':
    'The repository changed. Confirm with sync --merge-workspace and optionally --backup FILE.zip.',
  '已合并工作区，有冲突需运行 conflicts list 处理':
    'Workspaces merged. Run conflicts list to review conflicts.',
  '确认上传目标？': 'Confirm upload destination?',
  '批量修改记录？': 'Update multiple records?',
  '将合并两边已有的数据，并使用这个仓库继续同步。冲突时保留两个版本供你选择。':
    'Merge existing data on both sides and keep syncing with this repository. Conflicting versions are kept for review.',
  '确认后将把本机记录上传到以下分支。':
    'Your local records will be uploaded to this branch after confirmation.',
  '将用仓库内容替换本机数据。尚未上传的修改和冲突将被移除。':
    'Replace local data with the repository contents. Pending edits and unresolved conflicts will be removed.',
  '将同时修改 {{count}} 条记录，建议先导出备份。':
    'This will update {{count}} records. Consider exporting a backup first.',
  公开: 'Public',
  私有: 'Private',
  可见性未确认: 'Visibility unverified',
  '任何人都能读取上传到此公开仓库的记录和随记。':
    'Anyone can read entries and notes uploaded to this public repository.',
  '无法核实仓库是否公开，请检查仓库权限后再决定是否上传。':
    'Repository visibility could not be verified. Check access permissions before uploading.',
  确认上传: 'Confirm upload',
  直接继续: 'Continue directly',
  导出备份并继续: 'Export backup and continue',
  '已取消操作。要继续同步，请在终端确认或加 --yes 后重试。':
    'Cancelled. To sync, confirm interactively or re-run with --yes.',
  '已连接的仓库工作区发生变化。请确认仓库后使用“合并本机与仓库”。':
    'The connected repository has a different workspace. Verify the repository, then choose “Merge device and repository”.',
  '已合并两个工作区，有内容冲突需要选择版本':
    'Workspaces merged. Choose a version for each conflict.',
  '连接已有分支的仓库，记录以独立 JSON 文件保存。首次上传前会核对目标。建议使用私有仓库。':
    'Select an existing branch. Records are saved as separate JSON files. Confirm the destination before uploading. A private repository is recommended.',
  '请核对预览后保存。可在所有记录中撤销上次整理。':
    'Check the preview before saving. You can undo the last change in All records.',
  '此记录参与过拆分或合并，单独恢复可能与现有片段重叠。要恢复整组，请使用“撤销上次整理”。':
    'This record was split or merged. Restoring it alone may cause overlaps. Use “Undo last change” to restore the full group.',
  '不足 1 秒': 'Under 1 second',
  开始活动: 'Start activity',
  '在小组件置顶「{{title}}」': 'Pin “{{title}}” on widgets',
  '取消小组件置顶「{{title}}」': 'Unpin “{{title}}” on widgets',
  已在小组件置顶: 'Pinned on widgets',
  已取消小组件置顶: 'Unpinned on widgets',
  '小组件上的计时已变化，请重新选择。':
    'This timer changed. Choose it again on the widget.',
  '开始活动「{{title}}」': 'Start “{{title}}”',
  常用活动: 'Frequent activities',
  管理活动模板: 'Manage activity templates',
  本机推荐: 'Suggested on this device',
  不关联: 'No link',
  编辑模板: 'Edit template',
  保存为模板: 'Save as template',
  固定为模板: 'Pin as template',
  新建模板: 'New template',
  '每次开始都会创建一条新计时，保留有效关联，忽略原时段和具体日程。':
    'Each start creates a new timer with current links. Times and scheduled events are left out.',
  已保存活动模板: 'Activity template saved',
  模板名称: 'Template name',
  '例如，晨间阅读': 'Morning reading',
  计时描述: 'Timer description',
  留空使用模板名称: 'Leave blank to use the template name',
  可留空: 'Optional',
  时长习惯: 'Timed habit',
  在本机置顶: 'Pin on this device',
  '首次保存模板后，其他设备需要更新到支持模板的版本才能继续同步。':
    'After the first template is saved, other devices will need a version that supports templates to keep syncing.',
  保存模板: 'Save template',
  '近 30 天记录了 {{count}} 次': 'Logged {{count}} times in the past 30 days',
  请先处理同步冲突: 'Resolve sync conflicts first',
  已置顶: 'Pinned',
  置顶: 'Pin',
  取消绑定: 'Unbind widget',
  绑定小组件: 'Bind to widget',
  删除模板: 'Delete template',
  不再推荐: 'Hide suggestion',
  '删除「{{title}}」会同步至其他设备，已记录的时间不受影响。':
    '“{{title}}” will be removed from all synced devices. Existing time entries will stay intact.',
  已删除模板: 'Template deleted',
  确认删除: 'Confirm deletion',
  '模板随工作区同步。推荐、置顶顺序和小组件绑定仅在本机生效。':
    'Templates sync with the workspace. Suggestions, pin order and widget choices stay on this device.',
  我的模板: 'My templates',
  '可以新建模板，也可以从已结束的记录保存。':
    'Create a template or save one from a finished entry.',
  恢复已隐藏推荐: 'Restore hidden suggestions',
  '最近 30 天重复记录至少 3 次的活动会显示在这里。只选分类的记录除外。':
    'Activities logged at least three times in the past 30 days appear here. Entries with just a category are excluded.',
  '完整备份包含活动模板、日程、随手记、任务、记录、长期任务、习惯与打卡、分类外观、标签、删除标记与冲突信息。CSV 用于表格分析。':
    'Full backups include activity templates, schedules, notes, tasks, entries, projects, habits, check-ins, category styles, tags, deletion markers and conflicts. Use CSV for spreadsheet analysis.',
  活动模板: 'Activity templates',
  '活动模板的名称、关联或格式无效，请检查后重试。':
    'Check the activity template name, links and format, then try again.',
  '工作区缺少活动模板的能力声明，请检查数据来源。':
    'This workspace does not declare support for activity templates. Check the data source.',
  '活动模板已变更、删除或存在冲突，请重新选择。':
    'This template has changed, was deleted or has a conflict. Select it again.',
  完整: 'Full',
  简洁: 'Compact',
  隐私: 'Private',
  锁屏与桌面隐私: 'Lock screen and widget privacy',
  系统通知: 'System notifications',
  小组件: 'Widgets',
  '简洁隐藏活动和随记正文。隐私仅显示通用提示或计时状态与时长。系统刷新可能有延迟。':
    'Compact hides activity and note text. Private shows only a generic message or timer status and duration. System refreshes may take a moment.',
  '打开 LifeLog 查看': 'Open LifeLog to view',
  '打开 LifeLog 查看提醒': 'Open LifeLog to view reminders',
  超时提醒: 'Overtime alerts',
  '到达设定时长只提醒，不会自动停表。未单独设置的分类使用默认时长。':
    'The timer keeps running after the alert. Categories without a custom rule use the default duration.',
  '默认时长（分钟）': 'Default duration (minutes)',
  '{{name}}时长（分钟）': '{{name}} duration (minutes)',
  '{{name}}恢复默认时长': 'Reset {{name}} to the default duration',
  添加分类规则: 'Add a category rule',
  '请输入至少 1 分钟的整数。': 'Enter a whole number of minutes, at least 1.',
  保存超时设置: 'Save overtime settings',
  超时设置已保存到本机: 'Overtime settings saved on this device',
  修改结束时间: 'Edit end time',
  本机通知类型: 'Notifications on this device',
  '系统通知需要打开本机总开关。日程、待办、习惯和目标仍可在提醒中心查看。':
    'System alerts require notifications to be on for this device. Events, tasks, habits and goals stay visible in the reminder center.',
  '待确认日程默认关闭。开启后，日程结束时若没有关联记录，可从提醒进入每日回顾。':
    'Event reviews are off by default. If enabled, the reminder opens Daily Review when an event ends without a linked entry.',
  按描述查找其他日期的记录: 'Search all dates by description',
  没有可关联的已结束记录: 'No finished entries available to link',
  已跳过本次日程: 'This event was skipped',
  待确认日程: 'Events to review',
  '这些日程已结束，暂时没有关联记录。可以按实际情况处理，也可以稍后再看。':
    'These events have ended and have no linked entries. Update them now or come back later.',
  关联已有记录: 'Link existing entry',
  '已保存「{{title}}」的投入': 'Time saved for “{{title}}”',
  '这项日程已变化，请重新确认关联。':
    'This event has changed. Review the link again.',
  解除关联: 'Unlink',
  推荐关联日程: 'Suggested events',
  忽略这次建议: 'Dismiss these suggestions',
  忽略: 'Dismiss',
  关联: 'Link',
  '显示全部 {{count}} 项': 'Show all {{count}}',
  已关联日程: 'Event linked',
  已解除日程关联: 'Event unlinked',
  '工作区、路径或迁移副本未通过校验，请核对目标与备份。':
    'Workspace, path or migration backup verification failed. Check your target and backup.',
  '工作区或远端版本已变化，请重新预览目录迁移。':
    'The workspace or remote revision changed. Preview path migration again.',
  '请先完成下载并处理同步冲突或待确认提交，再迁移目录。':
    'Finish downloads, resolve conflicts and confirm pending commits before migrating paths.',
  '请在图形端预览布局转换并确认后再继续同步。':
    'Preview and confirm the entry-layout conversion in the GUI before syncing again.',
  '多份记录使用同一 ID，请先核对重复文件。':
    'Multiple records have the same ID. Review duplicate files before moving them.',
  '迁移中断后文件发生变化。已保留原文件和恢复日志，请先核对保护副本。':
    'A file changed after migration was interrupted. The files and recovery journal were preserved. Check the protective backup first.',
  '本机数据或备份已变化，请重新比较后再恢复。':
    'Local data or the backup has changed. Compare again before restoring.',
  恢复差异: 'Changes on restore',
  没有内容差异: 'No differences in content',
  查看差异: 'Compare',
  将新增: 'Will be added',
  将更改: 'Will change',
  将移出当前工作区: 'Will leave this workspace',
  '这份备份来自另一个工作区。': 'This backup comes from a different workspace.',
  返回差异列表: 'Back to changes',
  当前工作区: 'Current workspace',
  备份中的版本: 'Backup version',
  重新比较: 'Compare again',
  返回汇总: 'Back to summary',
  '已恢复备份，当前处于离线状态。恢复前的数据已保存为本机快照。':
    'Backup restored offline. The previous workspace was saved as a local snapshot.',
  '选项无效或重复，请运行 lifelog help 核对命令。':
    'Invalid or duplicate option. Check the command with lifelog help.',
  '覆盖恢复前请先用 --preview 比较，再改用 --expect-review 和预览版本值确认。':
    'Preview the replacement with --preview first. Then replace it with --expect-review VERSION to confirm.',
  '请使用 import 文件 --replace 或 backup restore ID 比较整个工作区。':
    'Use import FILE --replace or backup restore ID to compare a full workspace.',
  '恢复这份备份？': 'Restore this backup?',
  将移出: 'Will leave',
  '将恢复 {{count}} 条时间记录、{{notes}} 条随手记及其他数据。恢复会替换本机工作区，完成后保持离线。':
    'Restore {{count}} time records, {{notes}} notes and the rest of this backup. Your local workspace will be replaced. You’ll stay offline.',
  '切换后的记录已被修改，无法撤销。请分别编辑这两项记录。':
    'An entry changed after the switch. Edit the entries individually to keep those changes.',
  '请指定 旧版 JSON 备份（格式 v1）和新的输出文件。用法为 lifelog convert-backup FILE.json --output NEW.zip':
    'Specify a legacy JSON backup (format v1) and a new output file with lifelog convert-backup FILE.json --output NEW.zip.',
  '目标文件已存在，请换一个新文件名':
    'The output file already exists. Choose a new name.',
  '未能核实备份对应的仓库、分支或工作区，已保留本机数据并停止同步':
    'Could not verify the repository, branch or workspace for this backup. Sync stopped and local data is unchanged.',
  导出备份: 'Export backup',
  恢复备份: 'Restore backup',
  '无法安全替换本机 Git 缓存，已保留原数据':
    'Could not safely replace the local Git cache. Existing data was kept.',
  '请运行 lifelog cache info 或 lifelog cache clear':
    'Run lifelog cache info or lifelog cache clear.',
  '本机尚无可核实的最新版本，完成同步后再清理缓存':
    'Finish syncing before cleaning the cache. The latest local version cannot be verified yet.',
  业务数据: 'Workspace data',
  可清缓存: 'Clearable cache',
  本机备份: 'Local backups',
  清理缓存: 'Clear cache',
  暂时无法读取: 'Unavailable',
  '已清理 {{size}}，离线记录和备份均已保留。':
    'Cleared {{size}}. Offline records and backups are intact.',
  '可清缓存为空。': 'No cached content to clear.',
  '缓存暂时无法清理，请稍后重试。':
    'Unable to clear cached content. Try again later.',
  '按文件内容估算。同步缓存上限为 {{size}}，清理会保留历年记录、待同步修改、合并依据和下载进度。':
    'Estimates use file contents. The sync cache is limited to {{size}}. Clearing keeps all years, pending edits, merge history and download progress.',
  '命令行的 Git 缓存单独管理，可运行 lifelog cache info 查看或 lifelog cache clear 清理。':
    'The CLI Git cache is separate. Use lifelog cache info to inspect it or lifelog cache clear to clean it.',
  存储空间用量: 'Storage usage',
  '正在清理…': 'Clearing…',
  正在下载历史数据: 'Downloading history',
  历史数据尚未下载完: 'History download incomplete',
  '已校验 {{count}} / {{total}} 个文件':
    'Verified {{count}} of {{total}} files',
  历史数据下载进度: 'History download progress',
  '近期数据已就绪，可以继续记录。':
    'Recent records are ready. You can keep recording. ',
  '本机新增记录会保留，下载完成后再合并。':
    'New local records are safe and will merge after download. ',
  '尚待下载的记录月份：{{from}} 至 {{to}}。':
    'Pending months range from {{from}} to {{to}}. ',
  '统计和搜索仅含本机数据，补齐后可导出完整备份。':
    'Reports and search cover local data only. Full backups will be available once history is complete.',
  '尚待下载的记录月份：{{month}}。': 'Pending month: {{month}}. ',
  '备份格式或同步恢复信息无效，未替换本机数据':
    'The backup format or sync recovery data is invalid. Local data has not changed.',
  '本机缺少可靠的共同版本，已暂停同步。请先备份并核对仓库。':
    'Sync paused because the common version could not be verified. Make a backup and check the repository.',
  '历史记录读取中断，当前只显示部分结果。':
    'History lookup was interrupted. Results are incomplete.',
  '还有 {{count}} 条历史数据待同步，仅显示本机结果。':
    '{{count}} historical items are still syncing. Showing local results only.',
  重新搜索: 'Search again',
  '备份已导出。文件超过本端 64 MiB 的恢复上限，请使用 CLI 恢复。':
    'Backup exported. This file exceeds the 64 MiB restore limit here. Restore it with the CLI.',
  '备份已导出，可在本机离线恢复。':
    'Backup exported. You can restore it offline on this device.',
  '记录有变化，请重新搜索': 'The entry changed. Search again.',
  撤销上次保存: 'Undo last save',
  计划对照: 'Compare plans',
  未关联记录: 'No linked entries',
  已关联: 'Linked',
  '晚开始 {{duration}}': 'Started {{duration}} late',
  '提前结束 {{duration}}': 'Finished {{duration}} early',
  '日程 {{name}}': 'Plan · {{name}}',
  '{{count}} 项同时进行，查看详情':
    '{{count}} simultaneous activities. View details',
  '{{count}} 项同时进行': '{{count}} simultaneous activities',
  同时进行的活动: 'Simultaneous activities',
  时间盘: 'Day clock',
  分类占比: 'Category shares',
  今日剩余: 'Time left today',
  '已记录 {{value}}': '{{value}} recorded',
  '时段密集，时间盘仅显示部分色块。全部记录可在时间轴中查看。':
    'Only part of this busy day fits on the clock. All entries are on the timeline.',
  计时详情: 'Timer details',
  调整首页布局: 'Edit home layout',
  '这一天没有空白时段。': 'No gaps on this day.',
  即将开始的日程: 'Upcoming plans',
  暂无即将开始的日程: 'No upcoming plans today',
  投入概况: 'Time summary',
  '时长 {{duration}}': 'Duration {{duration}}',
  已撤销保存: 'Save undone',
  撤销保存: 'Undo save',
  '另有 {{count}} 项计时': 'Show {{count}} more timers',
  '两台设备从同一活动切换，已保留两项计时。':
    'Two devices switched from the same activity. Both timers were kept.',
  查看并处理: 'Review timers',
  已切换活动: 'Switched activity',
  选择要结束的计时: 'Choose a timer to stop',
  '切换哪一项？': 'Which timer should be replaced?',
  结束该项并切换: 'Stop and switch',
  新增并行计时: 'Add a parallel timer',
  其他设备: 'Other device',
  下一项活动: 'Next activity',
  '只结束选中的活动，其他计时继续。':
    'Only the chosen timer will stop. Others keep running.',
  '结束「{{name}}」，在同一时刻开始下一项。':
    'End “{{name}}” and start the next activity at that instant.',
  '其他计时继续运行。': 'Other timers will keep running.',
  撤销切换: 'Undo switch',
  已撤销切换: 'Switch undone',
  同时计时: 'Start in parallel',
  选择计时器: 'Choose timer',
  '只能选择 --parallel 或 --switch ID': 'Choose --parallel or --switch ID.',
  '已有计时，请使用 --parallel 并行或 --switch ID 切换。':
    'A timer is running. Use --parallel or --switch ID.',
  '正在进行多项计时，请用 --id 选择要结束的记录。':
    'Several timers are running. Use --id to choose which to stop.',
  实际记录的开始时间不能在未来: 'An actual entry cannot start in the future.',
  '记录时间比本机快了一分钟以上，请检查设备时钟。可以手动修改起止时间。':
    'A record is over a minute ahead of this device. Check your clock or adjust its start and end.',
  修正时间: 'Correct times',
  '请核对开始和结束时间。保存后结束计时，取消将继续计时。':
    'Review both times. Saving ends the timer. Cancel to keep it running.',
  '这段计时不足 1 分钟。请继续计时、保留实际时长或放弃记录。':
    'This timer is under one minute. Keep timing, save the elapsed time or discard it.',
  '正在进行多项计时，请先选择一项。':
    'Several timers are running. Choose one first.',
  保留实际时长: 'Save elapsed time',
  只能选择保留或放弃其中一项: 'Choose either keep or discard.',
  '不足 1 分钟，计时仍在继续。用 --keep 保留实际时长，或用 --discard 放弃。':
    'Under one minute. The timer is still running. Use --keep to save the elapsed time or --discard to discard.',
  '置顶{{title}}': 'Pin {{title}}',
  '取消置顶{{title}}': 'Unpin {{title}}',
  '当前分类 {{name}}': 'Selected category · {{name}}',
  常用分类: 'Frequent categories',
  全部分类: 'All categories',
  '历史记录尚未完整载入，请稍后重试':
    'History is still loading. Please try again shortly.',
  '为阅读设一个下限，或给娱乐设一个上限。':
    'Try a reading minimum or a limit on entertainment.',
  '想把时间花在哪里？': 'Where would you like to spend your time?',
  保存目标: 'Save goal',
  新建时间目标: 'New time goal',
  编辑时间目标: 'Edit time goal',
  时间目标已保存: 'Time goal saved',
  分开显示: 'Separate lists',
  合并显示: 'Combine lists',
  统一列表: 'All goals and habits',
  时间目标: 'Time goals',
  目标与习惯: 'Goals & habits',
  '含进行中的计时，结束后计入统计':
    'Includes running timers. Reports count finished entries only.',
  达标时提醒我: 'Notify me when I reach my goal',
  超限时提醒我: 'Notify me when I go over the limit',
  达标和超限时提醒我: 'Notify me when I reach the minimum or go over the limit',
  时间目标已达标: 'Time goal reached',
  时间目标已超限: 'Time limit exceeded',
  '最多 {{value}}': 'Up to {{value}}',
  已超出上限: 'Over the limit',
  尚未达到下限: 'Below the minimum',
  未超出上限: 'Within the limit',
  在目标区间内: 'Within range',
  目标范围: 'Target type',
  至少: 'At least',
  最多: 'At most',
  区间: 'Range',
  '下限（分钟）': 'Minimum (minutes)',
  '上限（分钟）': 'Maximum (minutes)',
  上限必须大于下限: 'The maximum must exceed the minimum',
  目标样式: 'Goal layout',
  彩色卡片: 'Color cards',
  聚焦清单: 'Focus list',
  '分类 · {{name}}': 'Category · {{name}}',
  '时间目标缺少 time-goals-v1 能力声明':
    'Time goals require the time-goals-v1 capability',
  请指定要累计的分类或标签: 'Select a category or tag to track',
  统计来源: 'Track time by',
  直接关联: 'Linked entries',
  按分类累计: 'Category',
  按标签累计: 'Tag',
  目标分类: 'Goal category',
  目标标签: 'Goal tag',
  选择分类: 'Choose a category',
  '累计直接关联这个目标的记录。': 'Count entries linked directly to this goal.',
  '累计该分类和子分类的记录，开始计时时自动使用这个分类。':
    'Include subcategories. Starting this goal applies the selected category.',
  '累计带有这个标签的记录，开始计时时自动添加标签。':
    'Count all entries with this tag. Starting this goal adds the tag.',
  综合概览: 'Overview',
  每日投入趋势: 'Daily trend',
  调整统计布局: 'Edit overview',
  '所有模块已隐藏，可随时调整布局。':
    'All sections are hidden. Edit the layout to show them again.',
  占比基准: 'Percentage basis',
  分类时长排行: 'Time by category',
  已过去时间: 'Time elapsed',
  全天时间: 'Full day',
  当日剩余: 'Rest of day',
  本期剩余: 'Rest of period',
  同时进行: 'Time in parallel',
  '并行活动各计全时长，分类占比之和可能超过 100%。':
    'Parallel activities each count in full, so shares can add up to more than 100%.',
  '按箭头调整顺序，点眼睛显示或隐藏。设置只保存在本机。':
    'Use the arrows to reorder and the eye to show or hide a section. Saved on this device only.',
  '上移{{title}}': 'Move {{title}} up',
  '下移{{title}}': 'Move {{title}} down',
  '显示{{title}}': 'Show {{title}}',
  '隐藏{{title}}': 'Hide {{title}}',
  恢复默认布局: 'Reset layout',
  '按 {{zone}} 回顾。未记录只计算已过去的空档，进行中的时段已扣除。冲突记录暂不参与统计。':
    'Review in {{zone}}. Unrecorded time excludes running timers and future time. Conflicted entries are excluded from the report.',
  '当天 {{day}} · 共 {{total}}': '{{day}} this day · {{total}} total',
  '长按 iPhone 主屏幕空白处，选择编辑与添加小组件，搜索 LifeLog；交互小组件需要 iOS 17 或更新版本。':
    'Touch and hold the iPhone Home Screen, choose Edit and Add Widget, then search for LifeLog. Interactive widgets require iOS 17 or later.',
  仓库服务: 'Repository service',
  'Git 仓库同步': 'Git repository sync',
  已确认同步到仓库: 'Repository sync confirmed',
  仓库所有者或组织地址: 'Repository owner or organization',
  '访问令牌（projects 权限）': 'Access token (projects permission)',
  'Gitee 配置教程': 'Gitee setup guide',
  '创建 Gitee 仓库': 'Create a Gitee repository',
  '创建 Gitee 令牌': 'Create a Gitee token',
  '创建私有数据仓库，勾选初始化 README，并确认分支名称。':
    'Create a private data repository, initialize it with a README, and check the branch name.',
  '在 Gitee 设置中创建私人令牌，只勾选 projects 权限。此权限可能访问账号下多个仓库，请妥善保管。':
    'Create a personal token in Gitee settings with only the projects scope. This scope may access multiple repositories in your account; keep the token private.',
  '填写仓库网址中的所有者、仓库名和已有分支，保存连接后同步。令牌不会进入记录或备份。':
    'Enter the owner, repository name and existing branch from its URL, then save and sync. Tokens are excluded from records and backups.',
  '本次 Gitee 变更超过单次安全提交范围，请使用 CLI 同步；本机记录已保留':
    'This Gitee update exceeds the safe single-commit limit. Use CLI sync; local records are preserved.',
  '仓库服务暂时限流，稍后自动重试':
    'The repository service is rate limiting requests; retrying later.',
  '仓库请求失败 ({{status}})': 'Repository request failed ({{status}})',
  '仓库权限不足，请检查令牌读写权限及仓库规则':
    'Repository access denied. Check token read/write permissions and repository rules.',
  '此工作区使用 CLI 配置的 Git 仓库。可运行 lifelog sync；在这里保存连接会更换同步仓库。':
    'This workspace uses a CLI Git remote. Run lifelog sync, or save a connection here to change repositories.',
  '从 Web 迁移：先在原页面同步，再连接同一个数据仓库；也可导入完整 ZIP 备份。':
    'Moving from Web: sync there first, then connect to the same data repository, or import a full ZIP backup.',

  单个习惯: 'Single habit',
  '长按 LifeLog 图标，在服务卡片中选择记录、日程、随记或习惯卡。':
    'Touch and hold the LifeLog icon, then choose a record, agenda, note or habit card.',

  天: 'days',
  休息日: 'Rest day',
  已打卡: 'Done',
  打卡: 'Check in',
  全部习惯: 'All habits',
  '小组件操作已过期，请刷新后重试':
    'This widget action has expired. Refresh and try again.',
  这个习惯当前不需要打卡: 'This habit is not due today.',
  小组件操作无效: 'Invalid widget action.',
  生效日期: 'Effective date',
  目标周期: 'Goal period',
  '查找记录、待办、日程、习惯和随手记，点击结果打开。':
    'Find records, to-dos, plans, habits and notes. Open any result to view it.',

  安排时间: 'Schedule time',
  不限时段: 'Any time',
  早晨: 'Morning',
  白天: 'Daytime',
  晚上: 'Evening',
  已达标: 'Goal reached',
  部分完成: 'Partial progress',
  休息或暂停: 'Rest or paused',
  次: 'times',
  '习惯已在其他位置修改，请重新打开':
    'This habit changed elsewhere. Please reopen it.',
  习惯已保存: 'Habit saved',
  编辑习惯: 'Edit habit',
  新建习惯: 'New habit',
  '目标调整从下个周期生效，过去的达标结果保留。':
    'Goal changes start next period. Past achievements are preserved.',
  '从一件小事开始，按自己的节奏坚持。':
    'Start small and build a routine at your own pace.',
  习惯模板: 'Habit templates',
  阅读: 'Reading',
  写日记: 'Journaling',
  打卡方式: 'Tracking method',
  完成一次: 'Mark complete',
  累计数量: 'Track quantity',
  指定星期: 'Selected weekdays',
  每周任选几天: 'Any days each week',
  每周累计: 'Weekly total',
  选择星期: 'Choose weekdays',
  每周达标天数: 'Days to reach the goal each week',
  每周目标量: 'Weekly target',
  每日目标量: 'Daily target',
  单位: 'Unit',
  '例如：页、杯、公里': 'For example: pages, cups, km',
  '时长目标以分钟计，可直接计时或关联已有记录。':
    'Duration targets use minutes. Start a timer or link an existing entry.',
  更多选项: 'More options',
  时段分组: 'Time of day',
  每次增加: 'Quick-add amount',
  关闭提醒: 'Turn off reminder',
  添加提醒: 'Add reminder',
  跟随当前时区: 'Follow current time zone',
  保持创建时区: 'Keep original time zone',
  '达标后停止本周期后续提醒；系统通知需在提醒中心开启。':
    'Further reminders stop once the goal is reached. Enable system notifications in the reminder center.',
  保存习惯: 'Save habit',
  请输入有效数量: 'Enter a valid amount',
  打卡已保存: 'Progress saved',
  记录进度: 'Log progress',
  '补记归入选择的日期，不会改变实际时间记录。':
    'Backfilled progress belongs to the selected date. It does not change time entries.',
  '已记录 {{amount}} {{unit}}': 'Recorded: {{amount}} {{unit}}',
  录入方式: 'How to record',
  增加数量: 'Add amount',
  修改当日总量: 'Set daily total',
  完成状态: 'Completion status',
  撤销完成: 'Undo completion',
  '其中 {{amount}} 分钟来自时间记录，需在原记录中修改。':
    'Includes {{amount}} minutes from time entries. Edit those entries to change that time.',
  '备注（可选）': 'Note (optional)',
  保存打卡: 'Save progress',
  打卡历史: 'Check-in history',
  今日习惯: "Today's habits",
  习惯: 'Habits',
  '一点一滴，留下持续的生活记录。':
    'Small steps, a lasting record of your life.',
  查看全部: 'View all',
  全部时段: 'All times',
  状态: 'Status',
  使用中: 'Active',
  已撤销打卡: 'Progress undone',
  暂无归档习惯: 'No archived habits',
  给生活留下一点规律: 'Build a little rhythm into your day',
  '阅读、运动或写日记，从一项习惯开始。':
    'Reading, exercise or journaling — start with one habit.',
  已暂停: 'Paused',
  本周进度: "This week's progress",
  当日进度: 'Daily progress',
  '{{done}} / {{target}} 天': '{{done}} / {{target}} days',
  习惯进度: 'Habit progress',
  结束计时后计入进度: 'Counted after the timer ends',
  详情: 'Details',
  '查看每一次投入，也可以补记过去的进度。':
    'Review your efforts or fill in progress from earlier days.',
  恢复习惯: 'Resume habit',
  暂停习惯: 'Pause habit',
  上移: 'Move up',
  下移: 'Move down',
  '统计暂不包含冲突中的打卡，请先比较并解决。':
    'Conflicting check-ins are excluded. Compare and resolve them first.',
  统计范围: 'Statistics range',
  '最近 28 天': 'Last 28 days',
  '最近 90 天': 'Last 90 days',
  最近一年: 'Last year',
  已结束周期完成率: 'Completed-period success rate',
  期间累计: 'Total in period',
  达标天数: 'Days reaching the goal',
  '已达标 {{done}} / {{total}} 个周期；当前未结束周期不计入完成率。':
    'Goal reached in {{done}} / {{total}} periods. Unfinished periods are excluded from the rate.',
  '未记录 {{empty}} 天 · 跳过 {{skipped}} 天':
    '{{empty}} unrecorded days · {{skipped}} skipped days',
  本周截至今天: 'This week so far',
  上周整周: 'All of last week',
  撤销跳过: 'Undo skip',
  今天跳过: 'Skip today',
  最近的打卡: 'Recent check-ins',
  撤销这次打卡: 'Undo this check-in',
  '打卡已在其他位置修改，请重新打开':
    'Progress changed elsewhere. Please reopen it.',
  目标调整历史: 'Goal history',
  '每周 {{count}} 天': '{{count}} days per week',
  关联习惯: 'Linked habit',
  不关联习惯: 'No linked habit',
  习惯打卡: 'Habit check-ins',
  数量: 'Amount',
  习惯目标: 'Habit goals',
  暂停区间: 'Pause periods',
  顺序: 'Order',
  习惯目标或频率无效: 'Invalid habit goal or frequency',
  习惯格式无效: 'Invalid habit format',
  习惯目标日期必须递增: 'Habit goal dates must increase',
  习惯暂停日期无效: 'Invalid habit pause dates',
  习惯提醒时间无效: 'Invalid habit reminder time',
  习惯关联不存在: 'A linked habit reference does not exist',
  习惯打卡记录无效: 'Invalid habit check-in',
  习惯不存在: 'Habit not found',
  习惯日期无效: 'Invalid habit date',
  请先解决这个习惯的同步冲突: "Resolve this habit's sync conflicts first",
  不能提前打卡: 'Future check-ins are not allowed',
  习惯打卡记录不存在: 'Check-in not found',
  '打卡已在其他位置修改，无法撤销':
    'Progress changed elsewhere and cannot be undone',
  总量不能小于关联时间记录的投入:
    'The total cannot be less than the linked time entries',
  只有时长型习惯可以计时: 'Only duration habits support a timer',
  习惯统计范围须在一年以内: 'Habit reports must cover at most one year',
  时间记录只能关联时长型习惯: 'Time entries can only link to duration habits',
  习惯集合格式无效: 'Invalid habit collections',
  '习惯数据缺少 habits-v1 能力声明':
    'Habit data is missing the habits-v1 capability',
  项目或预算集合格式无效: 'Invalid project or budget collections',
  '项目数据缺少 projects-v1 能力声明':
    'Project data is missing the projects-v1 capability',
  桌面快捷入口: 'Home screen shortcuts',
  记录操作: 'Entry actions',
  未命名: 'Untitled',
  '编辑记录: {{text}}': 'Edit entry: {{text}}',
  '列表显示所选范围内时长；导出保留每条记录的完整起止时间和时长。':
    'The list shows time within the selected range. Exports keep each entry’s complete start, end, and duration.',
  '找不到桌面卡片？': 'Can’t find the widgets?',
  'realme 手机若搜索不到：长按桌面空白处，进入「卡片 → 全部卡片 → 插件」，在列表中找到 LifeLog。':
    'On realme, if search finds nothing, long-press an empty area of your home screen, open Cards → All cards → Widgets, then find LifeLog in the list. Menu names may vary by system language.',
  返回提醒: 'Back to reminders',
  提醒设置: 'Reminder settings',
  提醒中心: 'Reminders',
  '仅影响这台设备，不改变日程、待办和习惯。':
    'Applies to this device only. Your plans, to-dos and habits stay unchanged.',
  '待处理与即将到来的提醒，都在这里。':
    'Review pending and upcoming reminders in one place.',
  查看设置: 'View settings',
  本机通知未开启: 'Notifications are off on this device',
  即将提醒: 'Upcoming',
  '将于 {{time}} 提醒': 'Remind at {{time}}',
  '提醒时间 {{time}}': 'Reminder at {{time}}',
  暂时没有待处理提醒: 'No pending reminders',
  还没有即将到来的提醒: 'No upcoming reminders',
  '在待办、日程或习惯中设置提醒，到时再来处理。':
    'Set a reminder in a to-do, plan or habit. It will appear here when due.',
  查看即将提醒: 'View upcoming reminders',
  '已处理只关闭提醒，不会完成待办或习惯打卡。':
    'Dismissing a reminder does not complete a to-do or check in a habit.',
  '显示未来 8 天内的提醒，也包括稍后提醒。':
    'Reminders for the next 8 days, including snoozed items.',
  本机系统通知: 'Device notifications',
  未开启: 'Off',
  已开启: 'On',
  开启通知: 'Turn on notifications',
  关闭通知: 'Turn off notifications',
  关闭准时优先: 'Turn off precise timing',
  关闭增强提醒: 'Turn off enhanced reminders',
  开启: 'Enable',
  准时优先: 'Precise timing',
  改善锁屏时的准时性: 'Improve timing while the screen is locked',
  增强提醒: 'Enhanced reminders',
  到点后短时维持提示: 'Keep a brief prompt active when due',
  测试与诊断: 'Testing and diagnostics',
  '仅在排查未收到提醒时使用。':
    'Use these tools when troubleshooting missing reminders.',
  允许通知: 'Allow notifications',
  '先开启上方“本机系统通知”。如果曾拒绝，进入“系统通知设置”，允许 LifeLog 发送通知。':
    'Enable Device notifications above. If previously denied, open System notification settings and allow notifications for LifeLog.',
  打开横幅与锁屏显示: 'Enable banners and lock-screen notifications',
  '在 LifeLog 的系统通知设置中，分别检查应用通知和提醒类别的横幅、锁屏显示。realme 的应用横幅开关可能独立于类别开关；通知栏有内容不代表横幅已开启。声音、振动按你的需要选择。':
    'In LifeLog system notification settings, check banners and lock-screen display for both the app and its reminder category. On realme, the app banner toggle may be separate from the category toggle. An item in the notification drawer does not mean banners are enabled. Choose sound and vibration as you prefer.',
  允许闹钟和提醒: 'Allow alarms and reminders',
  '在系统设置中搜索“闹钟和提醒”或“精确闹钟”，找到 LifeLog 并允许。它用于准时触发通知，不会自动开启持续响铃。':
    'Search system settings for Alarms and reminders or Exact alarms, then allow LifeLog. This enables precise notification timing, not continuous ringing.',
  允许后台运行与自启动: 'Allow background activity and auto-launch',
  '若锁屏或重启后仍收不到，在系统设置的应用管理中找到 LifeLog，检查电池／耗电管理里的“允许后台运行”和“允许自启动”。realme 可能把自启动放在单独的启动管理中；不同系统名称略有差异，只调整 LifeLog。':
    'If reminders fail after locking or restarting, find LifeLog in system app management. Check Allow background activity and Auto-launch in its battery settings. On realme, auto-launch may be under separate startup management. Labels vary by system; adjust LifeLog only.',
  按需选择提醒模式: 'Choose a reminder mode',
  '先使用普通提醒；锁屏仍有延迟时可开启“准时优先”。“增强提醒”默认关闭，只在到点后短时维持提示，等待时不常驻，也不是持续响铃的闹钟。':
    'Start with standard reminders. If delivery is delayed while locked, try Precise timing. Enhanced reminders are off by default and keep a prompt active briefly when due. Nothing stays running while waiting, and it is not a continuously ringing alarm.',
  '先开启本机系统通知，按系统提示允许 LifeLog 通知。浏览器需要在网站权限中允许通知。':
    'Enable device notifications and allow LifeLog when prompted. In a browser, allow notifications in site permissions.',
  检查系统展示方式: 'Check system notification display',
  '在系统通知设置中选择横幅、声音和锁屏显示，并检查勿扰／专注模式。网页关闭后无法保证提醒送达，手机和桌面 App 的能力以当前平台为准。':
    'Choose banners, sound and lock-screen display in system settings, and check Do Not Disturb or Focus. Reminders are not guaranteed after closing a web page. Mobile and desktop capabilities depend on the platform.',
  提醒权限配置教程: 'Reminder setup guide',
  '通知、横幅与后台运行': 'Notifications, banners and background activity',
  '只需在当前设备配置一次；系统升级或重新安装后可能需要重新检查。以下步骤不会自动修改系统权限。':
    'Set up this device once; check again after a system upgrade or reinstall. These instructions do not automatically change any permissions.',
  '配置后，可展开“测试与诊断”发送一条测试通知，再设置几分钟后的提醒并返回桌面验证。测试成功只代表这次送达，不能保证所有锁屏、重启场景。':
    'After setup, expand Testing and diagnostics to send a test notification. Then set a reminder a few minutes ahead and return to the home screen. A successful test confirms that delivery only, not every lock-screen or restart scenario.',
  '无需开启无障碍、悬浮窗，也无需关闭整台手机的省电功能。请勿对 LifeLog 执行系统“强行停止”；强行停止后需要重新打开应用。':
    'Accessibility and overlay access are not needed, nor is disabling battery saving for the whole phone. Avoid Force stop for LifeLog; reopen the app after a force stop.',
  截止: 'Deadline',
  '增强提醒已开启，点击关闭': 'Enhanced reminders are on; turn off',
  开启增强提醒: 'Enable enhanced reminders',
  '默认关闭。到点后短时维持提示，约一分钟内自动结束；等待期间不常驻。可能增加耗电，需要系统允许通知、精确闹钟和后台运行。通知长期保留仍受系统限制。':
    'Off by default. Keeps a brief prompt active when due, ending within about a minute. No service runs while waiting. May use more battery; requires notifications, exact alarms and background access. Notification retention still depends on the system.',
  '“知道了”只关闭提醒；“完成待办”会打开应用并保存完成状态。稍后提醒为 10 分钟后。':
    'Got it only dismisses the reminder. Complete to-do opens the app and saves completion. Snooze reminds you in 10 minutes.',
  '待办或提醒已变化，请在应用内确认':
    'The to-do or reminder has changed. Please review it in the app.',

  '准时优先已开启，切回普通提醒':
    'Precise timing is on; use standard reminders',
  开启准时优先: 'Prioritize precise timing',
  系统通知设置: 'System notification settings',
  '横幅、声音和锁屏显示由系统控制。通知栏有提醒但没有横幅时，请检查系统通知设置中的应用横幅开关；部分手机将它与提醒类别的开关分开。':
    'Your system controls banners, sounds, and lock-screen display. If a reminder appears in the notification drawer without a banner, check the app banner setting. Some phones keep this separate from notification category settings.',
  导出提醒诊断: 'Export reminder diagnostics',
  '已导出本机提醒诊断，不含记录正文或令牌。':
    'Device reminder diagnostics exported, without record content or tokens.',
  '准时优先可改善锁屏提醒，系统可能显示闹钟标记并增加唤醒耗电；通知声音和亮屏仍由系统设置决定。只影响本机已开启的提醒。':
    'Precise timing can improve lock-screen reminders. Android may show an alarm indicator and use more power to wake the device. Sound and screen behavior follow system settings. Only enabled reminders on this device are affected.',
  '{{field}}：日期': '{{field}}: date',
  '{{field}}：时间': '{{field}}: time',
  计划时间: 'Planned time',
  截止时间: 'Deadline',
  添加时间: 'Add time',
  '{{field}}：添加时间': '{{field}}: add time',
  '{{field}}：仅日期': '{{field}}: date only',
  '截止时间默认同计划时间，单独修改后不再跟随。':
    'The deadline follows the planned time until you edit it separately.',
  具体时刻: 'Include time',
  指定计划时刻: 'Include planned time',
  指定截止时刻: 'Include deadline time',

  一次只能选择一种待办提醒: 'Choose only one task reminder option at a time',
  仅日期: 'Date only',
  关联时段请在待办中设置重复规则:
    'Set the repeat rule on the task for this linked time block',

  计划时刻: 'Planned time',
  截止时刻: 'Deadline time',
  关联时段: 'Linked time block',
  '计划时刻（可选）': 'Planned time (optional)',
  '截止时刻（可选）': 'Deadline time (optional)',
  请选择提醒时间: 'Choose a reminder time',
  已安排时段: 'Time block scheduled',
  有提醒: 'Reminder set',
  '日期、具体时刻和提醒都可选；需要持续投入时再安排时段。':
    'Dates, times and reminders are optional. Schedule a time block when you need dedicated time.',
  '已安排时段，起止时间和时段提醒可通过“安排”调整。':
    'A time block is linked. Use Schedule to adjust its start, end and reminder.',
  待办提醒: 'Task reminder',
  到计划时刻: 'At the planned time',
  '计划前 10 分钟': '10 minutes before planned time',
  '计划前 30 分钟': '30 minutes before planned time',
  到截止时刻: 'At the deadline',
  '截止前 1 小时': '1 hour before deadline',
  已设置的提前提醒: 'Existing advance reminder',
  自选提醒时间: 'Choose another reminder time',
  提醒时间: 'Reminder time',
  显示仅日期待办: 'Show date-only tasks',
  '待办时刻需要有效的日期、时间和时区':
    'Task times require a valid date, time and time zone',
  待办关联的安排无效: 'The linked task schedule is invalid',
  请先设置提醒对应的具体时刻:
    'Set the corresponding time before adding this reminder',
  '待办时间缺少 task-times-v1 能力声明':
    'Task timing requires the task-times-v1 feature declaration',
  '该日期的当地时间不存在，请另选时间':
    'This local time does not exist on that date. Choose another time.',
  '待办已安排时段，请编辑原日程':
    'This task already has a time block. Edit the existing schedule.',

  冲突列表: 'Conflict list',
  待处理: 'Pending',
  '双方内容已保存在本机，可以稍后处理。全部解决后才能继续同步。':
    'Both versions are saved on this device. You can resolve them later. Sync resumes once all conflicts are resolved.',
  '关联的拆分或合并记录，需一起处理':
    'Related split or merged records must be resolved together',
  '一方已移除，另一方仍有内容':
    'Removed on one side, still present on the other',
  '差异：{{fields}}': 'Differences: {{fields}}',
  双方版本需要确认: 'The two versions need review',
  从这条记录进入: 'Opened from this record',
  没有待处理的冲突: 'No pending conflicts',
  '同步出现不同版本时，会保留在这里，供你随时比较和处理。':
    'When sync finds conflicting versions, they stay here for you to compare and resolve at any time.',
  上一页: 'Previous page',
  下一页: 'Next page',
  显示更多: 'Show more',
  '不同版本留在这里，由你决定何时处理。':
    'Conflicting versions stay here until you decide to resolve them.',
  '待处理 {{count}} 项': '{{count}} pending',
  '保留不同版本，随时比较和处理':
    'Keep different versions to review at any time',
  '已保存选择，其他冲突仍保留在列表中':
    'Choice saved. Other conflicts remain in the list.',
  '已保存选择，将按自动同步设置继续同步':
    'Choice saved. Sync will continue according to your automatic sync settings.',
  已保存选择: 'Choice saved',
  有同步冲突: 'Sync conflicts',
  页面加载失败: 'Page could not load',
  '页面暂未加载，已保存的数据不受影响。请恢复网络后重试。':
    'This page is not available yet. Your saved data is safe. Reconnect and retry.',
  重新加载页面内容: 'Retry loading this page',
  '正在加载页面…': 'Loading page…',
  常用时长: 'Common durations',
  '15 分钟': '15 min',
  '30 分钟': '30 min',
  '1 小时': '1 hr',
  '1.5 小时': '1.5 hr',
  '2 小时': '2 hr',
  '持续时长（分钟）': 'Duration (minutes)',
  '请输入大于 0 的持续分钟数': 'Enter a duration greater than 0 minutes',
  请检查持续时长和结束时间: 'Check the duration and end time',
  '搜索{{label}}': 'Search {{label}}',
  '输入名称查找…': 'Type a name to search…',
  没有匹配的选项: 'No matching options',
  '最多显示 {{count}} 项，可输入名称查找。':
    'Showing up to {{count}} options. Type a name to search.',
  '工作区数据路径不是普通文件或目录，已停止操作：{{path}}':
    'A workspace data path is not a regular file or directory. The operation was stopped: {{path}}',
  '记录文件的日期或格式有误，现有记录已保留。旧版逐条文件工作区请在图形端打开以完成布局转换，或先导出备份再恢复。':
    'The entry file has an invalid date or format. Existing records are safe. Open older per-entry workspaces in the GUI to convert the layout, or restore from an exported backup.',
  '未完成事务无效，本次未写入数据，恢复文件已保留':
    'The pending transaction is invalid. No data was written this time; the recovery journal was preserved.',
  '关闭窗口后应用留在菜单栏或系统托盘，计时和自动同步继续；选择“退出 LifeLog”可完全退出。':
    'Closing the window keeps LifeLog in the menu bar or system tray while timers and automatic sync continue. Choose “Quit LifeLog” to exit fully.',
  '默认把令牌保存到设备安全存储，重新打开后继续同步；可取消勾选或随时清除。':
    'By default, the token is kept in secure device storage so sync can resume after reopening. You can disable this or clear it at any time.',
  '系统会发送已排队的提醒。每次打开会补排未来 8 天内最近 60 条；日程修改和稍后提醒会更新队列。关机、专注模式或系统限制可能延迟展示。':
    'The system delivers queued reminders. Opening the app queues the nearest 60 reminders within the next 8 days; edits and snoozing update the queue. Shutdown, Focus mode or system restrictions may delay delivery.',
  '令牌保存在设备安全存储中；取消勾选后仅本次运行有效。令牌不会进入记录、数据仓库或备份。':
    'The token stays in device secure storage. Uncheck to keep it only for this session. It is never included in entries, the data repository or backups.',
  立即发送测试通知: 'Send test notification now',
  'LifeLog 后台测试提醒': 'LifeLog background test reminder',
  '这是一条由系统定时触发的测试通知。':
    'This is a test notification scheduled by the system.',
  '已提交 1 分钟后的测试提醒。现在可返回桌面或划掉 App，观察通知是否出现。':
    'A test reminder is scheduled for one minute from now. Return to the home screen or dismiss the app, then check whether it appears.',
  '1 分钟后测试提醒': 'Test reminder in 1 minute',
  '未送出的提醒会稍后自动重试。':
    'Undelivered reminders will retry automatically.',
  '系统尚未确认提醒排队，请保持 App 运行并稍后重试；应用内提醒仍保留':
    'The system has not confirmed this reminder. Keep the app running and retry later; in-app reminders are still available.',
  '系统提醒排队失败（错误代码 {{code}}），请保持 App 运行并稍后重试；应用内提醒仍保留':
    'System reminder scheduling failed (error {{code}}). Keep the app running and retry later; in-app reminders are still available.',
  '系统提醒排队失败，请重开 App 后重试；应用内提醒仍保留':
    'Unable to schedule system reminders. Reopen the app to retry; in-app reminders are still available.',
  '鸿蒙会通过系统发送已排队的提醒。每次打开会补排未来 8 天内最近 30 条；日程修改和稍后提醒会更新队列。关机、重启和勿扰模式可能影响送达，请定期打开 App 检查队列。':
    'HarmonyOS delivers queued reminders through the system. Opening the app schedules up to 30 reminders for the next 8 days. Edits and snoozes update the queue. Powering off, restarting, and Do Not Disturb may affect delivery. Open the app regularly to check the queue.',
  '放弃未保存的修改？': 'Discard unsaved changes?',
  '你填写的内容还没有保存。继续编辑可保留当前输入。':
    'Your changes have not been saved. Keep editing to retain your input.',
  继续编辑: 'Keep editing',
  放弃修改: 'Discard changes',

  每日时间分布: 'Daily time breakdown',
  统计日期: 'Report date',
  仅统计已结束的记录: 'Completed entries only',
  计划导航: 'Plan',
  待办导航: 'Tasks',
  退出示例: 'Exit demo',

  记录: 'Record',
  随记: 'Notes',
  统计: 'Insights',
  更多: 'More',
  回顾: 'Reflect',
  管理: 'Manage',
  本机进行中的计时: 'Timer running on this device',
  '另有 {{count}} 段计时': '{{count}} more running',
  结束当前计时: 'Stop current timer',
  主导航: 'Main navigation',
  返回上一级: 'Go back',
  计划分区: 'Planning views',
  统计分区: 'Insight views',
  本机保存: 'Saved locally',
  '颜色、图标与常用分类': 'Colors, icons and categories',
  同步与数据: 'Sync & data',
  '仓库连接、导出与备份恢复': 'Repository, export and backup recovery',
  偏好设置: 'Preferences',
  通知权限与提醒记录: 'Notification permissions and reminders',
  示例与真实记录独立保存: 'Demo data stays separate from your records',
  标签与关联: 'Tags & links',
  接下来: 'Up next',

  '此记录参与过拆分或合并，单独恢复可能与现有片段重叠。要恢复整组，请使用“撤销上次整理”或历史备份。':
    'This entry was split or merged. Restoring it alone may overlap existing segments. To restore the whole group, use Undo last entry edit or a historical backup.',
  '有效记录：{{count}} 条': 'Active entries: {{count}}',
  记录整理冲突: 'Entry organization conflict',
  '正在保存…': 'Saving…',
  '请选择 1 至 100 条不同的记录': 'Select 1 to 100 distinct entries.',
  只能整理未删除且已结束的记录:
    'Only finished entries outside the trash can be organized.',
  '所选记录有同步冲突，请先处理':
    'Resolve sync conflicts in the selected entries first.',
  '所选记录已变化，请重新打开整理窗口':
    'The selected entries changed. Reopen the organizer.',
  拆分点必须在这条记录的开始与结束之间:
    'The split point must be inside the entry.',
  请选择至少两条记录进行合并: 'Select at least two entries to merge.',
  '只能合并说明、分类、标签及任务归属相同的记录':
    'Descriptions, categories, tags and task links must match to merge entries.',
  '只能合并首尾相接的记录，不能包含空白或重叠':
    'Only adjacent entries can be merged, without gaps or overlaps.',
  请至少选择一项要修改的内容: 'Choose at least one change.',
  所选分类已归档或不存在: 'The category is archived or unavailable.',
  '请填写有效标签；替换时留空表示清空标签':
    'Enter valid tags. An empty replacement clears all tags.',
  '所选记录已经是这些分类和标签，没有需要修改的内容':
    'These entries already have the selected categories and tags.',
  当前工作区没有可撤销的整理:
    'There is no entry edit to undo in this workspace.',
  '整理后的记录已有修改或冲突，无法直接撤销；可查看本机历史备份':
    'These entries changed or have conflicts. Undo is unavailable; check local backup history.',
  记录整理关联格式无效: 'Invalid entry organization links.',
  '记录整理数据缺少 entry-organization-v1 能力声明':
    'Entry organization data requires the entry-organization-v1 capability.',
  再做一次: 'Do again',
  拆分记录: 'Split entry',
  合并记录: 'Merge entries',
  批量整理: 'Bulk edit',
  '已开启新的计时，原记录保持不变':
    'A new timer started. The original entry is unchanged.',
  '选择当前显示记录（最多 100 条）': 'Select visible entries (up to 100)',
  '已选 {{count}} 条': '{{count}} selected',
  取消选择: 'Clear selection',
  撤销上次整理: 'Undo last entry edit',
  已撤销上次整理: 'Last entry edit undone',
  选择记录: 'Select entry',
  '选择记录 {{text}}': 'Select entry {{text}}',
  '这些记录属于同一次拆分或合并，将整组保留所选版本。':
    'These entries belong to a split or merge. Your choice applies to the entire group.',
  '整理已保存，可撤销上次整理': 'Entry edit saved. You can undo the last edit.',
  '确认预览后保存；整理前自动保留历史备份，可在所有记录中撤销上次整理。':
    'Review before saving. A backup is kept before editing; undo is available under All entries.',
  拆分时间: 'Split at',
  修改分类: 'Change category',
  保持不变: 'Keep unchanged',
  标签操作: 'Tag action',
  增加标签: 'Add tags',
  移除标签: 'Remove tags',
  替换全部标签: 'Replace all tags',
  '标签名称（逗号分隔）': 'Tag names (comma separated)',
  '已选择 {{count}} 条记录': 'Selected entries: {{count}}',
  '显示时区：{{zone}}': 'Display time zone: {{zone}}',
  '总时长：{{duration}}': 'Total duration: {{duration}}',
  清空标签: 'Clear tags',
  查看所选记录: 'View selected entries',
  '首次拆分或合并会启用记录整理格式，其他设备需更新到支持此功能的版本后才能继续同步。':
    'Your first split or merge enables the entry organization format. Update other devices to a compatible version before syncing them.',
  '仅合并连续且内容、分类、标签、任务归属一致的记录，保留原总时长。':
    'Merge only adjacent entries with matching content, categories, tags and task links. Total duration is preserved.',
  确认整理: 'Save entry edit',
  '已准备 {{done}} / {{total}} 项修改，中断后可继续；完成后统一发布。':
    'Prepared {{done}} / {{total}} changes. Interrupted uploads can resume; all changes publish together.',
  '仓库目录读取不完整，已停止同步，本机记录已保留':
    'The repository tree is incomplete. Sync stopped; local entries are safe.',
  '仓库返回的数据不完整，已停止同步，本机记录已保留':
    'The repository returned incomplete data. Sync stopped; local entries are safe.',
  '同步数据超过本机安全处理范围，本机记录已保留，可使用 CLI 同步':
    'Sync data exceeds the local safety limit. Local entries are safe; use the CLI to sync.',
  'GitHub 暂未完成批量读取，稍后自动重试':
    'GitHub could not complete the batch read. Retrying later.',
  '上传进度无法核对，已保留本机记录，请检查连接与备份':
    'Upload progress could not be verified. Local entries are safe; check the connection and backups.',
  '提交结果待确认，本机记录已保留，下次同步会先核对仓库':
    'The commit result is pending confirmation. Local entries are safe; the next sync will check the repository first.',
  'GitHub 未允许发布，请检查 Contents 写入权限及分支规则，上传进度已保留':
    'GitHub rejected publication. Check Contents write permission and branch rules; upload progress is saved.',

  全部: 'All',
  标记完成: 'Mark complete',

  长期任务: 'Long-term tasks',
  不归入长期任务: 'No long-term task',
  预算至少精确到整分钟: 'Enter budgets in whole minutes.',
  '长期任务已在其他位置修改，请重新打开':
    'This long-term task changed elsewhere. Reopen it before editing.',
  '周预算已在其他位置修改，请重新打开':
    'The weekly budget changed elsewhere. Reopen it before editing.',
  长期任务已保存: 'Long-term task saved',
  '超出预算 {{duration}}': '{{duration}} over budget',
  '剩余预算 {{duration}}': '{{duration}} remaining',
  让长期投入有迹可循: 'See your long-term efforts take shape',
  '写论文、学一门语言，都可以作为长期任务。直接记录时间，需要时再拆成具体待办。':
    'Write a thesis or learn a language. Track time directly, and add specific to-dos when useful.',
  新建长期任务: 'New long-term task',
  复盘周期: 'Review period',
  长期任务状态: 'Long-term task status',
  查看全部长期任务: 'View all long-term tasks',
  编辑长期任务: 'Edit long-term task',
  '本周投入 / 周预算': 'Weekly effort / budget',
  本月投入: 'Monthly effort',
  '累计投入 / 总预算': 'All-time effort / total budget',
  '本期安排 {{duration}}': 'Scheduled this period: {{duration}}',
  '本期完成 {{count}} 项待办': 'To-dos completed this period: {{count}}',
  '全天日程 {{count}} 项': 'All-day events: {{count}}',
  '预算有同步冲突，解决后显示比较结果':
    'Resolve the budget conflict to see the comparison.',
  安排日程: 'Schedule time',
  添加具体待办: 'Add a to-do',
  取消归档: 'Unarchive',
  移入回收站: 'Move to trash',
  具体待办: 'To-dos',
  '当前已完成 {{done}} / {{total}}，逾期未完成 {{overdue}}':
    'Currently completed: {{done}} / {{total}}. Overdue: {{overdue}}.',
  最近记录: 'Recent entries',
  从一个长期任务开始: 'Start with a long-term task',
  '例如“写论文”，设置每周 8 小时，开始记录每一次投入。':
    'Try Write my thesis, set eight hours per week, and track each session.',
  '周预算每周沿用默认值，可单周调整；月视图仅比较本月投入。累计投入对应整个长期任务，总预算用完不会自动标记完成。归档或删除保留关联记录。':
    'Weekly budgets use your default unless overridden. Monthly view shows effort within the month. All-time effort is compared with the total budget; reaching it does not mark the task complete. Archiving or deleting preserves linked records.',
  '可以直接计时，不必先创建待办。预算留空表示不限制。':
    'Track time directly without creating a to-do first. Leave budgets blank for no limit.',
  名称: 'Name',
  说明: 'Description',
  '总预算（小时）': 'Total budget (hours)',
  '默认周预算（小时）': 'Default weekly budget (hours)',
  '所选周预算（小时）': 'Selected week budget (hours)',
  沿用默认: 'Use default',
  '单周留空沿用默认，填 0 表示不安排投入。修改默认值影响所有未单独设置的周。':
    'Leave the week blank to use the default, or enter 0 for no planned effort. Changing the default affects every week without an override.',
  保存: 'Save',
  项目已删除或不存在: 'The long-term task was deleted or does not exist.',
  项目不存在: 'Long-term task not found.',
  预算日期无效: 'Invalid budget date.',
  '项目复盘日期范围须在 366 天以内':
    'The review date range must be within 366 days.',
  引用了不存在的项目: 'A referenced long-term task does not exist.',
  '项目名称、颜色、预算或日期无效':
    'Invalid long-term task name, color, budget or date.',
  '周预算日期须为周一，时长须为非负整数分钟':
    'Weekly budget dates must be Mondays and durations must be non-negative whole minutes.',
  '请指定长期任务 ID': 'Specify a long-term task ID.',
  '长期任务 ID 不存在或匹配不唯一':
    'The long-term task ID is missing or ambiguous.',
  请填写长期任务名称: 'Enter a long-term task name.',
  '请指定 --week 日期和 --minutes 分钟或 none':
    'Specify --week DATE and --minutes MINUTES or none.',
  '未知长期任务命令，请运行 lifelog help':
    'Unknown project command. Run lifelog help.',
  '搜索类型必须是 entry、task、plan、habit、note 或 project':
    'Search type must be entry, task, plan, habit, note or project.',
  '仓库配置无效，请检查所有者、仓库名称和分支':
    'Invalid repository configuration. Check the owner, repository name and branch.',
  '已重新连接并同步；原自动同步设置保持不变':
    'Reconnected and synced. Your automatic sync setting is unchanged.',
  '重新连接这个仓库？': 'Reconnect this repository?',
  连接并同步: 'Connect and sync',
  '将连接 {{repository}}（{{branch}}），合并本机恢复的数据与仓库现有记录。同一条记录不同的修改会保留双方版本供选择，不会直接用备份覆盖仓库。':
    'Connect to {{repository}} ({{branch}}) and merge restored local data with repository records. Different edits to the same record will be kept for you to choose; the backup will not overwrite the repository.',
  可重新连接之前的仓库: 'Reconnect your previous repository',
  '已填入 {{repository}}（{{branch}}）。确认连接前只保存到本机，不会自动同步。':
    '{{repository}} ({{branch}}) has been filled in. Changes stay on this device until you confirm the connection.',
  '已保存令牌，留空即可复用': 'Saved token available; leave blank to reuse',
  '此仓库已有可用的本机令牌。留空会复用，填写新令牌会替换；清除请使用下方按钮。':
    'A token for this repository is available on this device. Leave blank to reuse it or enter a new token to replace it. Use the button below to clear it.',
  '未找到此仓库的本机令牌，请填写后保存连接。其他仓库的令牌不会自动套用。':
    'No token is available for this repository on this device. Enter one before saving the connection. Tokens for other repositories are not reused automatically.',
  重新连接并同步: 'Reconnect and sync',

  '将载入 {{entries}} 条记录、{{tasks}} 项任务、{{plans}} 项日程、{{notes}} 条随手记、{{habits}} 个习惯和 {{habitLogs}} 条打卡。先保存当前数据备份，再替换本机工作区；仓库连接会断开。':
    'Load {{entries}} entries, {{tasks}} tasks, {{plans}} plans, {{notes}} notes, {{habits}} habits and {{habitLogs}} check-ins. Save a backup of current data first, then replace this device’s workspace and disconnect its repository.',
  '将恢复 {{entries}} 条记录、{{tasks}} 项任务、{{plans}} 项日程、{{notes}} 条随手记、{{habits}} 个习惯和 {{habitLogs}} 条打卡。当前数据会先保存为新的本机快照，恢复后需重新连接数据仓库。':
    'Restore {{entries}} entries, {{tasks}} tasks, {{plans}} plans, {{notes}} notes, {{habits}} habits and {{habitLogs}} check-ins. Current data will be saved as a new local snapshot first. Reconnect the repository after restoring.',
  '手机系统接口未就绪，请重新打开 App；不会改用浏览器存储':
    'The mobile system interface is unavailable. Reopen the app; browser storage will not be used as a fallback.',
  '手机系统操作失败，请重试；本机记录已保留':
    'The mobile system operation failed. Try again; local records have been preserved.',
  '手机工作区文件损坏或版本不受支持，未覆盖现有记录':
    'The mobile workspace file is damaged or unsupported. Existing records were not overwritten.',
  '无法访问手机安全凭据存储，令牌未改存为明文':
    'Secure credential storage is unavailable. The token was not stored as plain text.',
  '已取消文件操作，本机记录没有变化':
    'File operation cancelled. Local records were not changed.',
  '令牌保存在鸿蒙安全存储中；取消勾选后仅本次运行有效。令牌不会进入记录、数据仓库或备份。':
    'Tokens are kept in HarmonyOS secure storage, or only for this session if unchecked. Tokens never enter records, data repositories or backups.',
  '记录保存在此 App 的沙盒文件中。卸载应用会移除本机数据，请定期同步或导出完整备份。':
    'Records are stored in this app’s sandbox files. Uninstalling removes local data; sync or export a full backup regularly.',
  '手机与电脑 CLI 通过同一数据仓库同步，支持查询、导出和分析。':
    'Sync your phone and desktop CLI through the same data repository, with querying, export and analysis.',
  '正在检查本机记录… 已完成 {{done}} / {{total}} 个月':
    'Checking local records… {{done}} of {{total}} months complete',
  '正在打开手机工作区…': 'Opening the mobile workspace…',
  '手机接口尚未就绪。请重新打开 LifeLog；现有记录不会被覆盖。':
    'The mobile interface is not ready. Reopen LifeLog; existing records will not be overwritten.',

  '访问令牌无效或已过期，请更新令牌':
    'The access token is invalid or expired. Update your token.',
  '仓库权限不足，请检查 Contents 读写权限及仓库规则':
    'Repository access denied. Check Contents read/write permissions and repository rules.',
  '找不到仓库或分支，请确认权限及至少已有一次提交':
    'Repository or branch not found. Check access and ensure the branch has at least one commit.',
  'GitHub 请求失败 ({{status}})': 'GitHub request failed ({{status}})',
  '发现 {{count}} 处修改冲突，双方内容已保存在本机，请选择保留版本':
    'Conflicting changes: {{count}}. Both versions are saved locally; choose which version to keep.',
  ' / 预计 ': ' / estimated ',
  ' · 仍在计时': ' · Timer running',
  ' · 全天': ' · All day',
  ' · 冲突': ' · Conflict',
  ' · 周一开始': ' · Week starts Monday',
  ' · 实际 ': ' · Actual ',
  ' · 已完成': ' · Done',
  ' · 已结束记录': ' · Completed entries',
  ' · 已编辑': ' · Edited',
  ' · 已跳过': ' · Skipped',
  ' · 按日程开始日期归期，比较每个日程的完整计划与关联记录。计时中的投入单列；全天日程没有时长预算。':
    " · Grouped by each event's start date, comparing its full planned duration with linked entries. Running timers are listed separately; all-day events have no duration budget.",
  ' · 整组已取消': ' · Series cancelled',
  ' · 显示时区 ': ' · Display time zone ',
  ' · 正在计时': ' · Timer running',
  ' · 预计 {{value0}} 分钟': ' · Estimate {{value0}} min',
  ' 个分类。会先下载当前数据备份，再替换本机工作区；仓库连接会断开。':
    ' categories. Your current data will be downloaded as a backup before the local workspace is replaced and the repository is disconnected.',
  ' 个日程重叠：': ' overlapping events:',
  ' 个时段': ' time blocks',
  ' 处': ' conflicts',
  ' 处同步冲突需要处理，双方内容已保留。':
    ' sync conflicts need attention. Both versions have been kept.',
  ' 开始': ' started',
  ' 显示': ' display',
  ' 条': ' entries',
  ' 条实际记录': ' time entries',
  ' 条已有记录重叠': ' overlapping entries',
  ' 条提醒': ' reminders',
  ' 条记录 ·': ' entries ·',
  ' 条记录和 ': ' entries and ',
  ' 条）': ' entries)',
  ' 次': ' times',
  ' 统计已结束记录。重叠时长': ' Completed entries only. Overlapping time ',
  ' 至 ': ' to ',
  ' 记录': ' entries',
  ' 项': ' items',
  '10 分钟后': 'In 10 minutes',
  'App 退出后无法获取其他设备上的日程修改；下次打开并同步后更新。':
    'Changes from other devices are unavailable while the app is closed. The queue updates after you reopen and sync.',
  'CLI 正在频繁修改记录，请稍后重试；本次操作尚未保存':
    'The CLI is changing records frequently. Try again shortly; this operation has not been saved.',
  '工作区正在写入，请稍后重试；本次操作尚未保存':
    'The workspace is being written. Try again shortly; this operation has not been saved.',
  '工作区正在写入，请稍后重试；若为无 PID 的残留锁，请确认无任务后移除 .timeflow-local/write.lock':
    'The workspace is being written. Try again shortly; if a stale lock without a PID remains, confirm no task is running and remove .timeflow-local/write.lock.',
  'GitHub 官方完整教程': 'Full GitHub guide',
  'GitHub 暂时限流，稍后自动重试': 'GitHub rate limit reached. Retrying later.',
  'GitHub 配置教程': 'GitHub setup guide',
  'IANA 时区名称': 'IANA time zone',
  'Repository access 选择': 'Under Repository access, choose ',
  'Secrets、Variables、Webhooks、Secret scanning 都不用选， 其余权限保持默认。然后生成令牌并复制。':
    'Leave Secrets, Variables, Webhooks, Secret scanning and other permissions at their defaults. Then generate and copy the token.',
  'LifeLog 测试通知': 'LifeLog test notification',
  'Web 与 CLI 共享数据和统计核心，通过数据仓库同步记录。桌面 App 还可以与 CLI 共用本机文件。':
    'Web and CLI share the data and reporting core, syncing through your data repository. The desktop app can also share local files with the CLI.',
  'Web 预览版单次同步限制为 2000 个文件；请使用 CLI 处理更大仓库':
    'The Web preview supports up to 2,000 files per sync. Use the CLI for larger repositories.',
  'macOS 会在 App 完全退出后发送已排队的提醒。每次打开会补排未来 8 天内最近 60 条；日程修改和稍后提醒会更新队列。休眠、关机和专注模式可能延迟展示。':
    'macOS delivers queued reminders even after the app quits. Each launch queues the nearest 60 reminders within 8 days. Edits and snoozes update the queue. Sleep, shutdown and Focus may delay display.',
  'lifelog start --text "阅读"': 'lifelog start --text "Reading"',
  '{{value0}} {{value1}} {{value2}}%，查看记录':
    '{{value0}} {{value1}} {{value2}}%, view entries',
  '{{value0}} {{value1}} 新建日程 ({{value2}})':
    '{{value0}} {{value1}} Create event ({{value2}})',
  '{{value0}} · {{value1}}\n{{value2}} — {{value3}}':
    '{{value0}} · {{value1}}\n{{value2}} — {{value3}}',
  '{{value0}} · {{value1}}，{{value2}} — {{value3}}':
    '{{value0}} · {{value1}}, {{value2}} — {{value3}}',
  '{{value0}} · {{value1}}，查看日程': '{{value0}} · {{value1}}, view event',
  '{{value0}} 个': '{{value0}} items',
  '{{value0}} 个日程待处理': '{{value0}} reminders need attention',
  '{{value0}} 新建日程': '{{value0}} Create event',
  '{{value0}} 条待处理提醒': '{{value0}} pending reminders',
  '{{value0}} 至 {{value1}} · 全天': '{{value0}} to {{value1}} · All day',
  '· 创建时区': '· Created in',
  '· 每次分别记录投入': '· Track each occurrence separately',
  '“今天”包含尚未完成的往日计划和已到期任务。结束计时与完成任务分别操作；预计用时指整个任务，实际用时来自已结束的记录。':
    'Today includes unfinished past plans and overdue tasks. Stopping a timer and completing a task are separate actions. Estimates cover the whole task; actual time comes from completed entries.',
  '✓ 已完成': '✓ Done',
  '　截止：': '  Due: ',
  '一个想法、一段文字，或者稍后要用的信息……':
    'An idea, a thought, or something to remember…',
  一个记录可以有多个标签: 'An entry can have multiple tags',
  '一次分析最多支持 366 天': 'Reports support up to 366 days at a time',
  上一期: 'Previous period',
  上一页日历: 'Previous calendar page',
  '上次同步 ': 'Last synced ',
  '上次提交结果尚无法确认；已保留本地数据，请勿重复提交，先检查仓库历史':
    'The previous commit is still unconfirmed. Local data is safe. Check repository history before submitting again.',
  '上次提交结果待确认，下次同步会先核查。':
    'Previous commit is unconfirmed. The next sync will check it first.',
  上级分类: 'Parent category',
  下一期: 'Next period',
  '下一次任务已生成，请在下一次任务中修改重复规则':
    'The next task already exists. Edit its repeat rule instead.',
  '下一次已生成。重新打开本次不会重复生成；请在下一次任务中修改重复规则。':
    'The next task already exists. Reopening this one will not create another. Edit the repeat rule on the next task.',
  下一页日历: 'Next calendar page',
  不关联任务: 'No linked task',
  不关联日程: 'No linked event',
  不提醒: 'No reminder',
  '不是受支持的 LifeLog 数据格式': 'Unsupported LifeLog data format',
  不重复: 'Does not repeat',
  '与 ': 'Overlaps ',
  '与已有日程重叠；可调整时间，或勾选允许重叠后保存':
    'This overlaps an event. Adjust the time or allow the overlap before saving.',
  个使用中的分类: ' active categories',
  为这件待办安排具体时间: 'Schedule time for this task',
  书本: 'Book',
  仅显示已过去的时间: 'Elapsed time only',
  '仅编辑内容会保留原有重叠时段。':
    'Editing only the content preserves the existing overlap.',
  仅这一次: 'This occurrence only',
  今天: 'Today',
  '今天想完成什么？': 'What would you like to finish today?',
  今天暂时没有待办: 'No tasks for today',
  '今天还没有日程，给想做的事留一段时间。':
    'No events today. Make time for something you want to do.',
  '今天，专注当下': 'Today, stay focused',
  今日安排: "Today's schedule",
  '今日完成 ': 'Completed today ',
  今日已记录: 'Recorded today',
  今日待办: "Today's tasks",
  '仍有 ': 'Remaining: ',
  '从仓库载入已有工作区 ': 'Load an existing workspace from the repository ',
  '从仓库载入数据？': 'Load data from the repository?',
  从创建数据仓库到第一次同步: 'From a new data repository to your first sync',
  从第一段记录开始: 'Start with your first entry',
  仓库: 'Repository',
  '仓库可命名为 ': 'You could name it ',
  仓库名称: 'Repository name',
  '仓库属于另一个工作区，请先导出本地备份，再载入仓库':
    'This repository belongs to another workspace. Export a local backup before loading it.',
  仓库所有者: 'Repository owner',
  '仓库持续发生并发修改，稍后重试':
    'The repository keeps changing concurrently. Try again shortly.',
  仓库文件编码不受支持: 'Unsupported repository file encoding',
  '仓库权限不足：检查 Contents 是否为 Read and write；组织仓库还可能需要管理员批准令牌。':
    'Repository permission denied. Check that Contents is set to Read and write. Organization repositories may also require administrator approval.',
  仓库版本: 'Repository version',
  '仓库目录过大，读取不完整；已停止同步，未进行写入':
    'The repository directory is too large to read completely. Sync stopped without writing.',
  代码: 'Code',
  '令牌不会进入记录、备份或 Git 仓库，请勿放入源码或聊天消息。':
    'Tokens never enter records, backups or Git. Do not put them in source code or chat messages.',
  令牌已清除或更新: 'The token was cleared or updated',
  '令牌已清除或更新，已取消载入':
    'The token was cleared or updated. Loading cancelled.',
  '令牌已清除或更新，当前同步已停止':
    'The token was cleared or updated. Sync stopped.',
  '令牌无效或已过期：创建新令牌，并替换表单中的旧令牌。':
    'The token is invalid or expired. Create a new token and replace the old one in the form.',
  任务不存在: 'Task not found',
  任务分类: 'Task category',
  任务分类筛选: 'Filter tasks by category',
  '任务可以分多次计时，实际用时会自动累积。':
    'Work on a task across multiple sessions. Actual time adds up automatically.',
  任务名称: 'Task title',
  任务完成或删除时间无效: 'Invalid task completion or deletion time',
  任务已保存: 'Task saved',
  任务已删除或不存在: 'The task was deleted or does not exist',
  '任务已在其他位置修改，请关闭后重新打开，避免覆盖':
    'This task changed elsewhere. Close and reopen it to avoid overwriting changes.',
  '任务已在其他位置修改，请重新打开后操作':
    'This task changed elsewhere. Reopen it before continuing.',
  '任务已完成，下一次已安排到 {{value0}}':
    'Task completed. The next occurrence is scheduled for {{value0}}',
  '任务已完成，计时记录保留': 'Task completed. Time entries are preserved.',
  任务已恢复: 'Task restored',
  '任务已移入回收站，时间记录仍保留':
    'Task moved to trash. Time entries are preserved.',
  任务已重新打开: 'Task reopened',
  任务引用了不存在或重复的标签: 'Task references missing or duplicate tags',
  任务引用了不存在的分类: 'Task references a missing category',
  任务投入: 'Task time',
  '任务数据缺少 tasks-v1 能力声明':
    'Task data is missing the tasks-v1 capability',
  '任务日期无效，请使用 YYYY-MM-DD': 'Invalid task date. Use YYYY-MM-DD.',
  任务标签筛选: 'Filter tasks by tag',
  任务格式或标题无效: 'Invalid task format or title',
  任务详情与每次实际投入: 'Task details and work sessions',
  任务集合格式无效: 'Invalid task collection',
  '任务：': 'Task: ',
  体验示例数据: 'Try demo data',
  '你的数据，始终由你掌握。': 'Your data stays yours.',
  '例如：完成设计文档': 'e.g. Finish the design document',
  '例如：阅读论文，整理研究笔记':
    'e.g. Read a paper and organize research notes',
  保存一条: 'Save note',
  保存任务: 'Save to-do',
  保存修改: 'Save changes',
  保存分类: 'Save category',
  保存失败: 'Save failed',
  '保存失败：本机存储不足或事务被中断':
    'Save failed: local storage is full or the transaction was interrupted',
  保存日程: 'Save event',
  保存时区: 'Save time zone',
  '保存的令牌格式无法识别，请重新保存连接':
    'The saved token format is unrecognized. Save the connection again.',
  '保存第一段时间记录后，在这里查看各分类投入。':
    'Your category breakdown appears here after you save your first entry.',
  保存记录: 'Save entry',
  保存连接: 'Save connection',
  '保持创建时区的时间，旅行时换算显示。每月按同一日期，没有该日期的月份跳过；夏令时不存在的时间跳过，重复的时间取第一次。':
    'Keep the creation time zone and convert the display when travelling. Monthly repeats skip months without that date. Nonexistent daylight-saving times are skipped; repeated times use the first occurrence.',
  保留: 'Keep',
  '保留两边记录，以仓库身份继续同步。本机会自动保存合并前的恢复副本；同一条记录有冲突时保留两个版本供你选择。':
    "Keep records from both sides and continue with the repository's identity. A local recovery copy is saved before merging. Conflicting versions of the same record are kept for you to choose.",
  '保留原来的文字格式，也可以调整归属日期。':
    'Keep the original plain text. You can also change its date.',
  修改范围: 'Apply changes to',
  假设仓库地址是: 'For a repository at ',
  做了什么: 'What did you do?',
  做什么: 'What will you do?',
  '允许重叠记录（累计时长会分别计入）':
    'Allow overlapping entries (each contributes to cumulative time)',
  '允许重叠，仍然保存': 'Allow overlap and save',
  '先下载当前完整备份，然后以仓库内容替换本机工作区。请确认已经保存正确的仓库配置。':
    'Download a full backup first, then replace the local workspace with the repository. Check that you saved the correct connection.',
  '先前本机候选（': 'Earlier local version (',
  '先看看示例 ': 'Explore demo data ',
  '先记下来，稍后安排': 'Capture it now, plan it later',
  全天: 'All day',
  全天日期: 'All-day date',
  '全天日程按 {{value0}} 当天 09:00 提醒。':
    'All-day events notify at 09:00 in {{value0}}.',
  全天日程日期范围无效: 'Invalid all-day event date range',
  全部任务: 'All tasks',
  全部待办: 'All tasks',
  全部日期: 'All dates',
  全部日程: 'All events',
  全部标为已处理: 'Mark all as handled',
  全部记录: 'All entries',
  全部随手记: 'All notes',
  '关联任务（可选）': 'Linked task (optional)',
  '关联待办（可选）': 'Linked task (optional)',
  '关联日程（可选）': 'Linked event (optional)',
  关闭导航: 'Close navigation',
  关闭提示: 'Dismiss message',
  关闭本机系统通知: 'Turn off notifications on this device',
  写作: 'Writing',
  '冲突双方已保存在本机。选择后再次同步；处理前可导出完整备份。':
    'Both conflicting versions are saved locally. Choose one, then sync again. You can export a full backup before resolving conflicts.',
  '冲突已变化，请刷新': 'The conflict has changed. Refresh to continue.',
  准备一个私有数据仓库: 'Create a private data repository',
  准备开始一段新的投入: 'Ready for your next session',
  准备记录: 'Ready to record',
  分支: 'Branch',
  分析分类: 'Report category',
  分析开始日期: 'Report start date',
  分析标签: 'Report tag',
  分析结束日期: 'Report end date',
  分类: 'Category',
  分类与标签: 'Categories & tags',
  分类名称: 'Category name',
  '分类名称、颜色或样式无效': 'Invalid category name, color or style',
  分类图标: 'Category icon',
  分类外观: 'Category appearance',
  分类层级存在循环: 'Category hierarchy contains a cycle',
  分类已保存: 'Category saved',
  '分类已归档，历史记录保留':
    'Category archived. Historical entries are preserved.',
  分类已恢复: 'Category restored',
  分类投入: 'Time by category',
  分类投入分布: 'Time distribution by category',
  分类样式: 'Category style',
  分类父级不存在: 'Parent category not found',
  '创建 GitHub 仓库': 'Create a GitHub repository',
  创建细粒度访问令牌: 'Create a fine-grained access token',
  删除任务: 'Delete task',
  删除记录: 'Delete entry',
  删除随手记: 'Delete note',
  刷新: 'Refresh',
  前一天: 'Previous day',
  '勾选 Contents': 'Select Contents',
  单次重复日程请控制在一年以内: 'Keep each recurring event under one year',
  占比: 'Share',
  即将安排: 'Upcoming',
  历史备份不存在: 'Backup not found',
  去日历安排: 'Plan in calendar',
  发送测试通知: 'Send test notification',
  取消: 'Cancel',
  取消或恢复范围: 'Cancel or restore',
  取消日程: 'Cancel event',
  取消重复日程: 'Cancel recurring event',
  另一标签页正在同步: 'Another tab is syncing',
  '另有 {{value0}} 条尚未排队，请保持应用运行或稍后重新打开。':
    '{{value0}} more reminders are not queued. Keep the app running or open it again later.',
  '另有计时中投入 ': 'Running timer time: ',
  '可以填写多个标签，按项目、活动等维度筛选和分析。':
    'Use multiple tags to filter and analyze by project, activity and more.',
  '可以调整时间，或确认这是同时进行的活动。':
    'Adjust the time or confirm these activities happened simultaneously.',
  '可选，例如 90': 'Optional, e.g. 90',
  合并恢复副本格式无效: 'Invalid merge recovery copy',
  合并本机与仓库: 'Merge local data with repository',
  '合并本机与这个仓库？': 'Merge local data with this repository?',
  同步中: 'Syncing',
  '同步中…': 'Syncing…',
  同步失败: 'Sync failed',
  '同步锁已变化，已取消载入': 'The sync lock changed. Loading cancelled.',
  后一天: 'Next day',
  周: 'Week',
  周一: 'Mon',
  周三: 'Wed',
  周二: 'Tue',
  周五: 'Fri',
  周六: 'Sat',
  周四: 'Thu',
  周日: 'Sun',
  命令行也能分析: 'Analyze from the command line',
  咖啡: 'Coffee',
  '回到下方表单，保存并同步': 'Return to the form, save and sync',
  回收站: 'Trash',
  回收站是空的: 'Trash is empty',
  固定时区: 'Fixed time zone',
  固定时区已更新: 'Fixed time zone updated',
  图标: 'Icon',
  '在“访问令牌”里粘贴刚才的令牌，点击“保存连接”，默认会自动同步。也可以点击“立即同步”。 新设备会自动合并本机与仓库的记录，并保留合并前副本，不需要先从仓库载入。':
    'Paste the token into Access token and click Save connection. Sync starts automatically by default, or you can choose Sync now. New devices merge local and remote records and keep a recovery copy; you do not need to load the repository first.',
  '在仓库权限的选择窗口中，按下面的顺序操作：':
    'In the repository permissions window:',
  '在途批次已变化，请重新核对': 'The in-flight batch changed. Check again.',
  处理同步冲突: 'Resolve sync conflicts',
  '备份 ID 无效': 'Invalid backup ID',
  备份中的仓库关联信息无效: 'Invalid repository connection in backup',
  '备份中的冲突恢复信息无效，未替换本机数据':
    'Invalid conflict recovery data in backup. Local data was not replaced.',
  导出备份并恢复: 'Export backup and restore',
  直接恢复: 'Restore directly',
  '已保存，继续': 'Saved, continue',
  '浏览器无法确认下载是否完成。请检查备份已保存，再继续。':
    'Your browser can’t confirm the download. Check that the backup was saved before continuing.',
  '已恢复备份，当前处于离线状态。': 'Backup restored. You are offline.',
  备份并继续: 'Back up and continue',
  备注: 'Notes',
  复盘日期: 'Review date',
  多个标签用逗号分隔: 'Separate tags with commas',
  '多标签可重复归属，各标签时长不可直接相加。':
    'An entry may belong to several tags. Do not add tag totals together.',
  安排: 'Schedule',
  安排今天: 'Plan for today',
  '安排准备做的事，实际用时在执行后记录。':
    'Plan what you want to do. Record actual time after doing it.',
  安排到日历: 'Schedule in calendar',
  '安排要做的事，积累每次真实投入。':
    'Plan your work and build a record of time spent.',
  完成: 'Done',
  '完成 ': 'Completed ',
  '完成任务：': 'Complete task: ',
  '完成后按计划日期生成下一次；跳过已错过的日期，每次用时独立统计。每月重复遇到没有该日期的月份会跳过。':
    'Completing a task creates the next one from its planned date, skipping missed dates. Each occurrence tracks its own time. Monthly repeats skip months without the chosen date.',
  '完成和跳过由你确认，不会新增或停止计时。未记录投入表示到期但未确认、也没有关联记录；跳过的日程仍保留原计划和已有投入。':
    'Completion and skipping are manual; they do not start or stop timers. No time recorded means an overdue, unconfirmed event with no linked entries. Skipped events retain their plan and existing time entries.',
  完成或跳过只适用于单次日程:
    'Completion and skipping apply to a single event only',
  完成或跳过只适用于这一次:
    'Completion and skipping apply to this occurrence only',
  '完成日程：': 'Complete event: ',
  完成时间无效: 'Invalid completion time',
  '完整 ZIP 备份': 'Full ZIP backup',
  '完整备份包含日程、随手记、任务、记录、长期任务、习惯与打卡、分类外观、标签、删除标记与冲突信息。CSV 用于表格分析。':
    'A full backup includes events, notes, tasks, entries, long-term tasks, habits, check-ins, category styles, tags, deletion markers and conflicts. CSV is for spreadsheet analysis.',
  实心: 'Solid',
  实际: 'Actual',
  '实际 ': 'Actual ',
  '实际 · ': 'Actual · ',
  '实际时间记录始终保留。单独取消的日程可在“已取消”中恢复；取消此后日程可通过编辑整组的结束日期重新延长。':
    'Actual time entries are always preserved. Restore individually cancelled events from Cancelled. To restore future occurrences, extend the series end date.',
  实际记录的结束时间不能在未来: 'A time entry cannot end in the future',
  '对照计划与真实投入，逐步找到适合自己的节奏。':
    'Compare plans with time spent and find a rhythm that works for you.',
  导入备份: 'Import backup',
  '导入完成；请重新连接对应仓库':
    'Import complete. Reconnect the appropriate repository.',
  '导入这个工作区？': 'Import this workspace?',
  导出: 'Export',
  '导出 CSV': 'Export CSV',
  '导出 {{value0}} 的备份': 'Export backup from {{value0}}',
  导出分析: 'Export report',
  导出复盘: 'Export review',
  '导出完整记录 CSV': 'Export all entries as CSV',
  导出文字: 'Export text',
  导出最近一次合并前的副本: 'Export the latest pre-merge copy',
  导出筛选结果: 'Export filtered results',
  '将恢复 {{value0}} 条记录、{{value1}} 项任务和 {{value2}} 项日程。当前数据会先保存为新的本机快照，恢复后需重新连接数据仓库。':
    'Restore {{value0}} entries, {{value1}} tasks and {{value2}} events. Current data is saved as a new local snapshot first. Reconnect your data repository afterwards.',
  '将载入 ': 'This will load ',
  尚未备份到远端: 'Not yet backed up remotely',
  尚未开始: 'Not started',
  尚未连接仓库: 'No repository connected',
  尚未选日期: 'No date selected',
  展开: 'Expand',
  工作: 'Work',
  工作区导航: 'Workspace navigation',
  工作区尚未加载: 'Workspace has not loaded',
  '工作区或连接在同步期间变化，已停止应用旧结果':
    'The workspace or connection changed during sync. The old result was not applied.',
  '工作区正在打开，请稍后重试': 'Workspace is opening. Try again shortly.',
  工作区能力声明无效: 'Invalid workspace capability declaration',
  '已交给系统 ': 'Queued with the system: ',
  已删除: 'Deleted',
  '已到期 / 错过提醒': 'Due / missed reminder',
  已取消日程: 'Cancelled events',
  '已合并两个工作区并保留恢复副本；有内容冲突需要选择版本':
    'Workspaces merged and a recovery copy saved. Choose which conflicting versions to keep.',
  已合并并同步到仓库: 'Merged and synced to the repository',
  已同步: 'Synced',
  已处理: 'Handled',
  已安排: 'Scheduled',
  查看日历: 'View calendar',
  已安排到今天: 'Scheduled for today',
  已完成: 'Done',
  已开始任务计时: 'Task timer started',
  已开始日程计时: 'Event timer started',
  '已开始计时，记录已保存到本机': 'Timer started. Entry saved on this device.',
  已归档: 'Archived',
  '已恢复历史版本；恢复前的数据也已保留为快照，请重新连接仓库':
    'Historical version restored. A snapshot of the previous data was kept. Reconnect the repository.',
  已投入: 'Time spent',
  '已投入 ': 'Time spent ',
  '已授权仍无法写入：检查分支保护或仓库规则；如果提示 API 限流，请稍后重试。':
    'Still cannot write after authorization? Check branch protection and repository rules. If rate-limited, try again later.',
  '已提交测试通知；若未看到，请检查系统通知设置和勿扰模式。':
    'Test notification submitted. If you did not see it, check notification settings and Focus.',
  '已更换数据仓库，请确认后使用“合并本机与仓库”迁入当前工作区':
    'The data repository changed. Confirm it, then use Merge local data with repository to move this workspace.',
  '已有实际记录、单独改期的其他日程会保留。当前这次使用本次修改。':
    'Existing time entries and other individually rescheduled events are preserved. These edits apply to the current occurrence.',
  已添加任务: 'Task added',
  '已清除本机令牌，记录仍保留': 'Local token cleared. Records are preserved.',
  '已移到回收站，可在所有记录中恢复':
    'Moved to trash. Restore it from All entries.',
  '已结束记录按片段累计，重叠时间分别计入；未解决冲突的记录暂不计入。':
    'Completed sessions are added together; overlapping time counts separately. Entries with unresolved conflicts are excluded.',
  已自动保存: 'Saved automatically',
  已获得浏览器持久化存储许可: 'Browser persistent storage granted',
  已记录投入: 'Recorded time',
  已记录时间: 'Recorded time',
  已跳过: 'Skipped',
  已跳过这一次日程: 'This occurrence skipped',
  已载入远端工作区: 'Remote workspace loaded',
  '已连接标准 Git 仓库，请通过 CLI 同步':
    'Connected to a standard Git repository. Sync using the CLI.',
  '已连接的仓库工作区发生变化。请确认仓库后使用“合并本机与仓库”，原始数据会自动保留恢复副本。':
    "The connected repository's workspace changed. Confirm the repository and use Merge local data with repository. A recovery copy of your original data will be saved.",
  '已选择版本，请再次同步': 'Version selected. Sync again to continue.',
  '已逾期 · ': 'Overdue · ',
  已配置: 'Configured',
  '应用运行期间检查提醒；网页关闭或浏览器暂停期间不能保证准时送达。':
    'Reminders are checked while the app runs. Delivery is not guaranteed with the page closed or the browser suspended.',
  开启本机系统通知: 'Enable notifications on this device',
  开始: 'Start',
  开始一次任务计时: 'Start a task timer',
  '开始一次计时，或补记已发生的投入。':
    'Start a timer or add time you have already spent.',
  开始日期: 'Start date',
  '开始日程：': 'Start event: ',
  开始时: 'At start',
  开始时间: 'Start time',
  开始计时: 'Start timer',
  归档: 'Archive',
  '当前内容已变化，新的本机候选已保留，请重新查看后选择':
    'Content changed. The new local version was kept. Review the choices again.',
  '当前按 ': 'Displaying in ',
  当前没有正在计时的记录: 'No timer is running',
  '当前浏览器不支持系统通知，可使用应用内提醒':
    'This browser does not support system notifications. In-app reminders are available.',
  当前范围内没有可统计的记录: 'No entries to analyze in this range',
  当日已记录: 'Recorded that day',
  '彩色为已有记录，浅色为空白。可点击或拖选时段；重叠记录保存前需确认。':
    'Colored areas contain entries; light areas are gaps. Click or drag a time block. Saving an overlap requires confirmation.',
  待办: 'Task',
  待办任务: 'Tasks',
  待办重复结束日期: 'Task repeat end date',
  待办重复规则: 'Task repeat rule',
  待同步: 'Not synced',
  '待安排 · ': 'Unscheduled · ',
  待执行后比较: 'Compare after doing it',
  待确认: 'Unconfirmed',
  待补充: 'To be filled in',
  待补充内容: 'Add details later',
  待解决冲突: 'Unresolved conflict',
  待解决同步冲突: 'Unresolved sync conflict',
  待进行: 'Upcoming',
  '待重新安排 · ': 'Needs rescheduling · ',
  快速添加任务: 'Quick-add to-do',
  恢复: 'Restore',
  '恢复 {{value0}} 的备份': 'Restore backup from {{value0}}',
  恢复整组: 'Restore series',
  恢复日程: 'Restore event',
  恢复记录: 'Restore entry',
  '恢复这个历史版本？': 'Restore this historical version?',
  恢复重复日程: 'Restore recurring event',
  我的分类: 'My categories',
  我的工作区: 'My workspace',
  '截止 ': 'Due ',
  截止日期: 'Due date',
  所有分类: 'All categories',
  所有标签: 'All tags',
  所有记录: 'All entries',
  所选时段内的实际用时: 'Actual time in the selected range',
  手动同步模式: 'Manual sync mode',
  '打开 Fine-grained token 创建页面，名称填 LifeLog，有效期可先选 30 天，Resource owner 选择你自己的账号。':
    'Open the fine-grained token page. Name it LifeLog, start with a 30-day expiration, and choose your account as Resource owner.',
  '打开 LifeLog 的提醒中心查看，包括离线期间错过的提醒。':
    'Open LifeLog reminders to review them, including reminders missed while offline.',
  打开令牌创建页面: 'Open token creation page',
  打开导航: 'Open navigation',
  '打开应用、回到前台、开始或结束计时及保存修改后自动同步。离线先存本机，恢复联网后重试。':
    'Sync automatically on launch, return to the foreground, timer start or stop, and saved changes. Offline changes stay local and retry when the connection returns.',
  打开日历: 'Open calendar',
  '打开时间记录补记表单，不创建记录；用户填写并保存后才创建。':
    'Open the backfill form without creating an entry. An entry is created only after the user fills it in and saves.',
  打开补记表单: 'Open backfill form',
  '找不到仓库或分支：核对所有者、仓库名称和分支；确认令牌选中了该仓库，且仓库已有提交。':
    'Repository or branch not found. Check the owner, name and branch. Ensure the token includes this repository and the repository has an initial commit.',
  把待办排进日历: 'Schedule tasks in the calendar',
  '把要做的事放进日历，按实际发生的时间记录。':
    'Put plans in your calendar and record time as it happens.',
  投入时长: 'Time spent',
  投入记录: 'Time entries',
  投入趋势: 'Time trend',
  '按 ': 'By ',
  按日期查找随手记: 'Find notes by date',
  描边: 'Outline',
  '提交响应缺少确认信息；下次同步将核对远端':
    'The commit response lacked confirmation. The next sync will check the remote.',
  '提前 1 天': '1 day before',
  '提前 {{value0}} 分钟': '{{value0}} minutes before',
  提前提醒: 'Reminder',
  '提示“另一个工作区”：先导出本机备份，再使用“从仓库载入已有工作区”。':
    'If you see another workspace, export a local backup before loading the existing workspace from the repository.',
  提醒: 'Reminders',
  '提醒{{value0}}': 'Reminders{{value0}}',
  提醒时间无效: 'Invalid reminder time',
  提醒缺少能力声明: 'Reminder capability is missing',
  '提醒：': 'Reminder: ',
  '搜索 ': 'Search ',
  搜索任务: 'Search to-dos',
  搜索待办: 'Search tasks',
  搜索待安排任务: 'Search unscheduled tasks',
  搜索文字内容: 'Search note text',
  '搜索标题、备注': 'Search titles and notes',
  搜索记录: 'Search entries',
  '搜索记录内容…': 'Search entry text…',
  搜索随手记: 'Search notes',
  操作: 'Actions',
  操作失败: 'Operation failed',
  操作范围: 'Apply to',
  收起: 'Collapse',
  '查看全部 {{count}} 份备份': 'Show all {{count}} backups',
  收集箱: 'Inbox',
  改期: 'Reschedule',
  数据与设置: 'Data & settings',
  数据出口: 'Export your data',
  '数据包含无效或重复 ID': 'Data contains invalid or duplicate IDs',
  '数据发生修改时，在写入前每 15 分钟最多自动保留一份快照：保留最近 30 份，并额外保留近 14 天每天最后 1 份、近 8 周每周最后 1 份。恢复前会再保存当前版本。备份不包含令牌，也不会同步进数据仓库。':
    'When data changes, a snapshot is saved before writing, at most once every 15 minutes. LifeLog keeps the latest 30 snapshots plus the last snapshot of each day for 14 days and of each week for 8 weeks. Restoring first saves the current version. Backups exclude tokens and are not synced to your data repository.',
  '数据目录：': 'Data directory: ',
  整组已恢复: 'Series restored',
  整组日程: 'Entire series',
  '整组日程已取消，请选择恢复整组':
    'The series is cancelled. Choose Restore series.',
  '整组起始时间处于夏令时跳跃，请仅修改这一次或此后日程':
    'The series starts at a nonexistent daylight-saving time. Edit this occurrence or future occurrences instead.',
  文件夹: 'Folder',
  文件读取失败: 'Could not read the file',
  文字: 'Text',
  新分类: 'New category',
  新建任务: 'New to-do',
  新建分类: 'New category',
  新建日程: 'New event',
  新标签名称: 'New tag name',
  旅行: 'Travel',
  '旅行时自动换算显示；改动这里会按新的时区解释输入时间。':
    'Travel automatically converts displayed times. Changing this time zone reinterprets the times entered here.',
  无上级分类: 'No parent category',
  无效时间: 'Invalid time',
  无法保存提醒状态: 'Could not save reminder state',
  无法创建日程: 'Could not create event',
  无法开始计时: 'Could not start timer',
  '无法打开本地存储，请检查浏览器隐私模式或存储权限':
    'Could not open local storage. Check private browsing or storage permissions.',
  '无法接收桌面同步事件：': 'Could not receive desktop sync events: ',
  无法显示这个日期: 'Cannot display this date',
  无法选择时间: 'Cannot select this time',
  日: 'Day',
  日历: 'Calendar',
  日历安排: 'Calendar',
  日期: 'Date',
  日期与时段: 'Date & time',
  日期无效: 'Invalid date',
  '日期格式为 YYYY-MM-DD': 'Use YYYY-MM-DD for dates',
  日程不存在: 'Event not found',
  日程关联待办: 'Link event to a task',
  日程完成状态无效: 'Invalid event completion state',
  日程完成状态缺少能力声明:
    'Event completion state requires a capability declaration',
  日程已保存: 'Event saved',
  '日程已修改，请刷新': 'The event has changed. Please refresh.',
  '日程已修改，请重新打开后操作':
    'The event has changed. Reopen it to continue.',
  日程已取消或不存在: 'The event was cancelled or no longer exists',
  '日程已取消，实际记录保留': 'Event cancelled. Time entries were kept.',
  '日程已在其他位置修改，请保留输入并重新打开，避免覆盖新内容':
    'This event changed elsewhere. Keep your input and reopen it to avoid overwriting the changes.',
  日程已恢复: 'Event restored',
  日程已重新打开: 'Event reopened',
  日程引用了不存在或重复的标签: 'The event refers to missing or duplicate tags',
  日程引用了不存在的任务: 'The event refers to a missing task',
  日程引用了不存在的分类: 'The event refers to a missing category',
  日程提醒: 'Event reminders',
  '日程数据缺少 plans-v1 能力声明':
    'Event data requires the plans-v1 capability declaration',
  日程时区: 'Event time zone',
  日程时间格式无效: 'Invalid event time format',
  日程查询日期范围无效: 'Invalid event query date range',
  日程查询范围须在十年以内: 'Event queries must span less than ten years',
  日程格式或标题无效: 'Invalid event format or title',
  '日程结束时间须晚于开始时间，且需要有效时区':
    'The end must be after the start, with a valid time zone',
  日程集合格式无效: 'Invalid events collection',
  时区与旅行: 'Time zones & travel',
  时区模式: 'Time zone mode',
  时区设置无效: 'Invalid time zone settings',
  时长: 'Duration',
  时间分布: 'Time distribution',
  时间分析: 'Time analysis',
  '时间按 ': 'Times use ',
  时间覆盖: 'Time coverage',
  时间轴: 'Timeline',
  时间轴日期: 'Timeline date',
  时间随你转换: 'Time travels with you',
  明天: 'Tomorrow',
  '显示前 30 项，可搜索其他待办。':
    'Showing the first 30 tasks. Search to find others.',
  显示和报表时区: 'Display & report time zone',
  显示实际记录: 'Show time entries',
  暂不安排: 'Leave unscheduled',
  暂无备注: 'No notes',
  '暂时没有待处理提醒。在日历新建或编辑日程时设置提前提醒。':
    'No pending reminders. Set a reminder when creating or editing a calendar event.',
  月: 'Month',
  '有冲突，自动同步已暂停': 'Conflicts found. Auto-sync is paused.',
  '有同步冲突的日程或时间记录暂不计入。':
    'Events and time entries with sync conflicts are temporarily excluded.',
  未分类: 'Uncategorized',
  未填写内容: 'No description',
  未安排: 'Unscheduled',
  '未来 8 天内还有': 'More reminders in the next 8 days: ',
  '请在系统设置中允许 LifeLog 使用闹钟和提醒，然后返回应用':
    'Allow LifeLog to schedule alarms and reminders in system settings, then return to the app.',
  '未获得系统通知权限，可以继续使用应用内提醒':
    'System notifications are not allowed. In-app reminders still work.',
  '未获得系统通知权限，请检查浏览器设置':
    'Notifications are not allowed. Check your browser settings.',
  未记录投入: 'No time logged',
  未记录时段: 'Unrecorded time',
  未设置: 'Not set',
  未连接: 'Not connected',
  本周: 'This week',
  '本地优先 · 自由流动': 'Track your time. Keep your story.',
  本地存储: 'Local storage',
  本月: 'This month',
  本期: 'This period',
  本机: 'This device',
  本机历史备份: 'Local backups',
  '本机工作区清单缺失，未覆盖现有记录':
    'The local workspace manifest is missing. Existing entries were not overwritten.',
  '本机工作区状态文件缺失或格式不受支持，未覆盖现有记录':
    'The local workspace state file is missing or unsupported. Existing entries were not overwritten.',
  '本机已保存 ·': 'Saved locally · ',
  '本机已有正在计时的记录，请先结束':
    'A timer is already running on this device. Stop it first.',
  '本机数据在导入期间变化，请重新备份后重试':
    'Local data changed during import. Create another backup and try again.',
  本机版本: 'Local version',
  '本机记录在恢复期间变化，请重试':
    'Local entries changed during restore. Please try again.',
  '本次日程已完成，实际计时保持独立':
    'This occurrence is complete. Time tracking remains separate.',
  '条记录（含子分类）': ' entries (including subcategories)',
  柔和背景: 'Soft background',
  查看: 'View',
  '查看 {{value0}}': 'View {{value0}}',
  '查看{{value0}}的记录': 'View entries for {{value0}}',
  查看下一次任务: 'View next task',
  '查看全部 ': 'View all ',
  '查看全部 {{value0}} 项安排': 'View all {{value0}} events',
  查看冲突: 'Review conflicts',
  '查看另外 ': 'View other ',
  查看时间汇总: 'View time totals',
  '查看更多（还有 ': 'Show more (',
  查看标签: 'View tags',
  查看记录: 'View entries',
  '标准 Git 已配置': 'Git configured',
  标签: 'Tags',
  标签已添加: 'Tag added',
  标签投入: 'Time by tag',
  标签格式无效: 'Invalid tag format',
  样式: 'Style',
  '桌面 App 与 CLI 默认共用本机工作区，既能在窗口中操作，也能在终端中记录、查询、导出、分析和同步。':
    'The desktop app and CLI share a local workspace by default. Track, query, export, analyze and sync in a window or terminal.',
  '桌面 App 或 CLI 正在同步，稍后重试':
    'The desktop app or CLI is syncing. Try again shortly.',
  桌面令牌必须通过系统钥匙串保存:
    'Desktop tokens must be stored in the system keychain',
  '检测到手工移除的数据文件。预览版已停止同步，请恢复文件后用应用或 CLI 删除／归档，保留删除标记。':
    'Manually removed data files were detected. Sync has stopped. Restore the files, then delete or archive through the app or CLI to preserve deletion markers.',
  '正在体验独立示例，修改不会影响你的真实记录，也不会同步到仓库。':
    'You are exploring an isolated demo. Changes do not affect your data or sync to your repository.',
  正在做什么: 'What are you doing?',
  '正在做什么？也可以稍后填写': 'What are you doing? (optional)',
  '正在同步…': 'Syncing…',
  '正在同步，请完成后再修改连接':
    'Sync is in progress. Wait before changing the connection.',
  '正在打开本机工作区…': 'Opening local workspace…',
  正在计时: 'Timer running',
  '正在记录 · ': 'Tracking · ',
  '正在读取…': 'Loading…',
  '此仓库包含预览版尚不支持的远端冲突协议，请使用完整兼容客户端':
    'This repository uses a remote conflict protocol unsupported by this preview. Use a fully compatible client.',
  '此工作区包含当前预览版不支持的功能，请升级客户端':
    'This workspace uses features unsupported by this preview. Please update the client.',
  '此时段跨越夏令时变化，实际起止为 ':
    'This time range crosses a daylight saving change. Actual start and end: ',
  '此浏览器不支持安全同步锁，请使用其他浏览器或 CLI':
    'This browser does not support safe sync locking. Use another browser or the CLI.',
  '此范围内暂无带标签的已结束记录。可编辑记录添加标签，或调整日期范围。':
    'No completed entries with tags in this range. Add tags to entries or choose another range.',
  '此记录存在未解决冲突，请先在数据与设置中选择版本':
    'This entry has an unresolved conflict. Choose a version in Data & settings first.',
  '此预览版每批最多写入 100 个文件，请用 CLI 同步大量导入数据':
    'This preview writes up to 100 files per batch. Use the CLI to sync large imports.',
  '段计时进行中。完成任务不会结束这些计时。':
    ' timers are running. Completing this task will not stop them.',
  '每一个片段，都是时间的足迹。': 'Every moment leaves a trace.',
  每日随手记: 'Daily notes',
  '每条文字都按日期保存，以后可以搜索或按天回看。':
    'Notes are saved by date. Search them or revisit a day later.',
  没有已取消的日程: 'No cancelled events',
  '没有待办也可以直接新建日程。': 'You can create an event without a task.',
  没有找到匹配的随手记: 'No matching notes',
  '浏览器备份保存在当前网站的本地存储；清除网站数据会一起删除。重要版本请导出到文件。':
    'Browser backups are stored locally for this site. Clearing site data also removes them. Export important versions to a file.',
  '浏览器无法保存或清除令牌，请检查站点存储权限后重试':
    'The browser could not save or clear the token. Check site storage permissions and try again.',
  '浏览器未授予持久化许可，数据仍可使用，请保持备份':
    'Persistent storage was not granted. Your data remains usable; keep backups.',
  添加: 'Add',
  '添加一件想做的事，或到收集箱安排已有任务。':
    'Add something you want to do, or schedule an existing task from the inbox.',
  添加日程: 'Add event',
  添加标签: 'Add tag',
  '添加标签，用逗号分隔': 'Add tags, separated by commas',
  清除已保存的令牌: 'Clear saved token',
  清除筛选: 'Clear filters',
  灵感: 'Ideas',
  '点击“保存连接”应用此选项。令牌保存在当前浏览器，可随时清除；不会进入数据仓库或备份。共享设备建议不勾选。':
    'Click “Save connection” to apply. The token stays in this browser and can be cleared anytime. It is never included in your data repository or backups. Leave unchecked on shared devices.',
  '点击“保存连接”应用此选项。勾选后令牌保存在系统钥匙串；不勾选仅在本次运行中使用。可随时清除，不会进入记录文件、数据仓库或备份。':
    'Click “Save connection” to apply. If checked, the token is stored in the system keychain; otherwise it lasts for this session only. It can be cleared anytime and is never included in entries, repositories or backups.',
  '点击“安排”，或拖到一个时间格。': 'Click “Schedule” or drag to a time slot.',
  '点击开始，或补记已经完成的事情。':
    'Start a timer or log something you already finished.',
  '点击时间格新建；点击日程查看或改期。实线是计划，虚线是已经记录的投入。':
    'Click a time slot to create an event; click an event to view or reschedule. Solid borders indicate plans, dashed borders indicate logged time.',
  版本: 'Version',
  独立日程: 'Standalone event',
  现在提醒: 'Remind now',
  生活: 'Life',
  用逗号分隔: 'Separate with commas',
  '用逗号分隔，如：阅读, 研究': 'Separate with commas, e.g. reading, research',
  '用颜色与图标，让记录一目了然。':
    'Make entries easy to recognize with colors and icons.',
  申请持久化存储: 'Request persistent storage',
  留下一点今天的想法: 'Save a thought from today',
  的投入记录: ' time entries',
  的记录: ' entries',
  目标: 'Goals',
  '目标、思路、需要准备的内容': 'Goals, ideas, things to prepare',
  确认: 'Confirm',
  示例工作区: 'Demo workspace',
  示例模式: 'Demo mode',
  '示例模式不能替换真实工作区，请先返回我的数据':
    'Demo mode cannot replace your workspace. Return to your data first.',
  '示例模式不读取或修改你的备份。返回我的数据后可使用。':
    'Demo mode does not read or change your backups. Return to your data to use them.',
  示例模式不连接仓库: 'Demo mode does not connect to repositories',
  '示例模式不连接仓库，请先返回自己的工作区':
    'Demo mode does not connect to repositories. Return to your workspace first.',
  示例模式仅展示应用内提醒: 'Demo mode only shows in-app reminders',
  '离线中，本机记录已保存': 'Offline. Entries are saved locally.',
  '离线中，本机记录已保存，联网后自动同步':
    'Offline. Entries are saved locally and will sync when you reconnect.',
  '稍后提醒 {{value0}}': 'Snooze {{value0}}',
  稍后自动重试: 'Will retry automatically',
  立即创建备份: 'Create backup now',
  立即同步: 'Sync now',
  '等待令牌，填写后保存连接': 'Enter a token and save the connection',
  '等待同步…': 'Waiting to sync…',
  等待网络重试: 'Waiting to retry',
  筛选分类: 'Filter by category',
  筛选标签: 'Filter by tag',
  管理分类: 'Manage categories',
  粘贴令牌后保存连接: 'Paste a token and save the connection',
  '系统通知不可用，仍可在提醒中心查看':
    'System notifications are unavailable. Reminders are still shown in the reminder center.',
  '系统通知权限未开启，请在系统设置中允许 LifeLog 通知':
    'System notifications are disabled. Allow LifeLog notifications in system settings.',
  '系统通知需在页面右上角“提醒”中开启。':
    'Enable system notifications from “Reminders” in the top-right corner.',
  累计投入: 'Total time logged',
  累计时长: 'Total duration',
  '纯文字 · 按工作区设置同步 · Ctrl / ⌘ + Enter 保存':
    'Plain text · Synced with your workspace · Ctrl / ⌘ + Enter to save',
  结束: 'Stop',
  结束日期不能早于开始日期: 'The end date cannot be before the start date',
  '结束日期（含当天）': 'End date (inclusive)',
  结束时间: 'End time',
  结束时间必须晚于开始时间: 'End time must be after start time',
  同时调整上一条的结束时间: 'Also change the previous entry’s end time',
  同时调整下一条的开始时间: 'Also change the next entry’s start time',
  结束计时: 'Stop timer',
  '继续显示待办（已显示 ': 'Show more tasks (showing ',
  '继续显示记录（已显示 ': 'Show more entries (showing ',
  编辑: 'Edit',
  编辑任务: 'Edit to-do',
  '编辑分类 ': 'Edit category ',
  编辑日程: 'Edit event',
  编辑记录: 'Edit entry',
  编辑随手记: 'Edit note',
  '编辑／改期': 'Edit / reschedule',
  '网络连接失败或请求超时，本机记录已保留':
    'The connection failed or timed out. Your local entries are safe.',
  '自动 · ': 'Auto · ',
  自动同步: 'Auto-sync',
  自动同步已开启: 'Auto-sync enabled',
  自动跟随当前设备: 'Follow this device',
  自定义: 'Custom',
  至: 'to',
  范围内时长: 'Duration in range',
  补记: 'Log time',
  补记一段: 'Log time',
  补记一段时间: 'Log a time interval',
  补记实际: 'Log actual time',
  补记投入: 'Log time',
  '表内显示所选范围内时长；导出保留每条记录的完整起止时间和时长。':
    'The table shows duration within the selected range. Exports retain each entry’s full start, end and duration.',
  '表示主要归属，例如工作、学习；一条记录选择一个分类，可设置颜色、图标和层级。':
    'give an entry its primary home, such as Work or Learning. Each entry has one category, with a color, icon and optional hierarchy.',
  '表示多个维度，例如项目名、阅读、会议；一条记录可以有多个标签。记录时选择或填写，点击下方分类／标签可查看对应记录。':
    'provide multiple ways to group entries, such as a project, reading or meetings. An entry can have several tags. Add them while tracking; click a category or tag below to see its entries.',
  计划: 'Planned',
  '计划 ': 'Planned ',
  '计划哪天做、何时必须完成，可以分别设置。只填标题也能保存。':
    'Set the day you plan to work and the deadline separately. A title is enough to save.',
  计划复盘: 'Plan review',
  计划日期: 'Planned date',
  '计划日期晚于截止日期，保存后仍会显示逾期提醒。':
    'The planned date is after the deadline. Overdue reminders will still appear.',
  计划时长: 'Planned duration',
  '计划：': 'Planned: ',
  计时中: 'Running',
  '计时中 ': 'Running ',
  计时分类: 'Timer category',
  '计时已结束，可随时继续编辑内容':
    'Timer stopped. You can edit the description anytime.',
  计时标签: 'Timer tags',
  '记住此设备的令牌，重新打开后也能自动同步':
    'Remember the token on this device to sync after reopening',
  记录不存在: 'Entry not found',
  '记录保存在本机 JSON 文件中，桌面 App 与 CLI 共用同一份记录。CLI 的修改会自动出现在应用中，请定期同步或导出备份。':
    'Entries are saved as local JSON files shared by the desktop app and CLI. CLI changes appear automatically. Sync or export backups regularly.',
  '记录先保存在当前浏览器。清除站点数据会移除尚未备份的内容，请定期同步或导出。':
    'Entries are saved in this browser first. Clearing site data removes anything you haven’t backed up. Sync or export regularly.',
  记录关联任务: 'Entry task link',
  记录关联日程: 'Entry event link',
  记录内容或时区无效: 'Invalid entry description or time zone',
  记录已保存: 'Entry saved',
  '记录已在其他位置修改，当前输入未覆盖新版本。请重新编辑记录确认。':
    'This entry changed elsewhere. Your input did not overwrite the new version. Reopen the editor to review it.',
  '记录已在其他位置修改，未覆盖新内容。请重新打开编辑记录确认。':
    'This entry changed elsewhere. The new content was not overwritten. Reopen the editor to review it.',
  '记录已在其他位置结束或删除，请刷新':
    'This entry was stopped or deleted elsewhere. Please refresh.',
  '记录已在其他位置结束，草稿尚未覆盖原记录':
    'This entry was stopped elsewhere. Your draft has not overwritten it.',
  记录已恢复: 'Entry restored',
  记录引用了不存在的任务: 'The entry refers to a missing task',
  记录引用了不存在的分类: 'The entry refers to a missing category',
  记录引用了不存在的日程: 'The entry refers to a missing event',
  记录引用了不存在的标签: 'The entry refers to a missing tag',
  '记录时添加标签，或在这里新建。':
    'Add tags while tracking, or create one here.',
  记录明细: 'Entry details',
  记录格式或开始时间无效: 'Invalid entry format or start time',
  记录片段: 'Time entries',
  记录状态: 'Entry status',
  记点什么: 'Write a note',
  设置: 'Settings',
  '访问令牌（Contents 读写权限）': 'Access token (Contents: read and write)',
  '访问级别选 ': 'Set access to ',
  '试试其他筛选条件，或新增一段时间记录。':
    'Try other filters or add a time entry.',
  '试试调整筛选条件。': 'Try adjusting your filters.',
  该层级已经有同名分类:
    'A category with this name already exists at this level',
  请先保存仓库连接: 'Save the repository connection first',
  请先保存仓库配置: 'Save the repository configuration first',
  请先保存连接配置: 'Save the connection settings first',
  请先处理已保存的同步冲突: 'Resolve the saved sync conflicts first',
  '请先处理待确认提交或冲突，再连接工作区':
    'Review pending commits or conflicts before connecting a workspace',
  请先核对上次提交结果再切换仓库:
    'Verify the previous commit before switching repositories',
  请先结束当前计时: 'Stop the current timer first',
  请先解决这个日程的同步冲突: 'Resolve this event’s sync conflict first',
  请先返回我的数据: 'Return to your data first',
  '请先返回我的数据，再使用菜单栏记录':
    'Return to your data before tracking from the menu bar',
  '请先重新打开已完成任务，再开始计时':
    'Reopen the completed task before starting a timer',
  '请先重新打开日程，再开始计时': 'Reopen the event before starting a timer',
  请填写仅用于此仓库的访问令牌:
    'Enter an access token scoped to this repository',
  '请填写仓库所有者、名称和分支': 'Enter the repository owner, name and branch',
  '无法访问系统钥匙串，请解锁后重试。令牌不会保存为明文。':
    'Cannot access the system keychain. Unlock it and try again. Tokens will never be stored in plain text.',
  请填写令牌并保存连接: 'Enter a token and save the connection',
  请填写分类名称: 'Enter a category name',
  请填写完整日期和时间: 'Enter a complete date and time',
  请完整填写连接配置: 'Fill in all connection settings',
  '请恢复整组日程，或仅恢复这一次':
    'Restore the series, or restore just this occurrence',
  请检查日程日期和时间: 'Check the event’s date and time',
  请求中断: 'Request interrupted',
  请选择已经发生的日期和时间: 'Choose a date and time in the past',
  请选择有效日期: 'Choose a valid date',
  请选择有效的开始和结束日期: 'Choose valid start and end dates',
  '读取当前工作区指定日期范围的实际时间分析。':
    'Analyze actual time in the selected date range for the current workspace.',
  '读取期间本机数据或连接发生变化，已取消替换。请重新备份后重试':
    'Local data or connection settings changed during loading. Replacement was cancelled. Create a new backup and try again.',
  '读懂每一段投入的方向。': 'Understand where your time goes.',
  超出计划: 'Over plan',
  跳转日历日期: 'Go to calendar date',
  跳过: 'Skip',
  '跳过日程：': 'Skip event: ',
  '输入。默认优先选择未记录时段；重叠可确认后保存。内容、分类和标签都可以随时补充。':
    ' input. Gaps are selected by default; you can confirm overlaps before saving. Add a description, category or tags anytime.',
  运动: 'Exercise',
  '返回应用时重新检测系统时区。显示时间自动换算，原始时间点和实际时长不变。':
    'The system time zone is checked when you return to the app. Displayed times adjust automatically; original instants and elapsed durations stay the same.',
  返回我的数据: 'Back to my data',
  '返回我的数据 ': 'Back to my data ',
  返回日历: 'Back to calendar',
  '还有 ': 'Another ',
  '还没有历史快照。继续记录时会自动创建，也可以立即备份。':
    'No snapshots yet. They are created as you keep recording, or you can create one now.',
  还没有已完成任务: 'No completed tasks yet',
  '还没确定哪天做的事，可以先放在这里。':
    'Keep tasks here until you decide when to do them.',
  '这一天没有可补记的整分钟空白时段。':
    'This day has no empty interval of at least one minute.',
  '这条记录已在其他位置修改，请关闭后重新打开，避免覆盖':
    'This entry changed elsewhere. Close and reopen it to avoid overwriting changes.',
  '这条随手记已在其他位置修改，你的输入尚未覆盖新版本。请复制当前文字后重新打开。':
    'This note changed elsewhere. Your input has not overwritten the new version. Copy your text before reopening.',
  这次及以后: 'This and following',
  '这段时间已有记录；请调整时间，或勾选“允许重叠记录”后保存。':
    'This interval overlaps existing entries. Adjust the times or check “Allow overlapping entries” to save.',
  '这段时间没有符合条件的日程。先到日历安排一件事。':
    'No matching events in this period. Schedule something in the calendar first.',
  '这段时间还未发生，或不足一分钟':
    'This interval is in the future or shorter than one minute',
  这里还没有任务: 'No tasks here yet',
  这里还没有记录: 'No entries here yet',
  '这里连接的是保存你个人时间记录的数据仓库。仅在本机记录时，无需配置。':
    'Connect a data repository for your personal time entries. No configuration is needed for local-only tracking.',
  进行中: 'In progress',
  进行时段: 'Time in progress',
  '远端工作区清单被移除，已停止同步，请恢复数据文件':
    'The remote workspace manifest was removed. Sync stopped; restore the data files.',
  '远端还没有 LifeLog 工作区': 'No LifeLog workspace on the remote yet',
  连接仓库: 'Connect repository',
  '连接失败时，检查这几项': 'If the connection fails, check these',
  '连接已保存；开启自动同步且令牌可用时将自动连接':
    'Connection saved. It will connect automatically when auto-sync is on and a token is available.',
  '连接已变化，请重新同步': 'The connection changed. Sync again.',
  '连接已有分支的私有仓库，记录以独立 JSON 文件保存。首次连接会自动合并本机与仓库记录，并在本机保留合并前的恢复副本。':
    'Connect a private repository with an existing branch. Entries are stored as separate JSON files. The first connection merges local and remote entries and keeps a local recovery copy.',
  '选择 Contents 读写权限': 'Allow Contents read and write',
  选择时间区间进行补记: 'Select an interval to log',
  通知授权和处理状态仅保存在本机:
    'Notification permission and handled state are stored only on this device',
  重复: 'Repeat',
  '重复到（可留空）': 'Repeat until (optional)',
  '重复到（可选）': 'Repeat until (optional)',
  重复待办的下一次任务不存在: 'The next recurring task is missing',
  重复待办缺少能力声明: 'Recurring tasks require a capability declaration',
  '重复待办需要有效的计划日期、时区和重复规则':
    'Recurring tasks need a valid planned date, time zone and recurrence rule',
  '重复日程包含同一次安排的多个例外，请先解决同步冲突':
    'This recurring event has multiple exceptions for one occurrence. Resolve the sync conflict first.',
  重复日程来源无效: 'Invalid recurring event source',
  重复日程缺少能力声明: 'Recurring events require a capability declaration',
  重复日程集合格式无效: 'Invalid recurring events collection',
  重复结束日期不能早于开始日期:
    'The recurrence end date cannot be before the start date',
  '重复规则已在其他位置修改，请保留输入后重新打开，避免覆盖新内容':
    'The recurrence rule changed elsewhere. Keep your input and reopen it to avoid overwriting changes.',
  重复规则无效: 'Invalid recurrence rule',
  重复频率: 'Repeat frequency',
  重新打开: 'Reopen',
  '重新打开任务：': 'Reopen task: ',
  '重新打开或唤醒后会补列最近 30 天内未处理的提醒。':
    'On reopening or waking, unhandled reminders from the last 30 days are listed.',
  '随手留下文字，以后按日期或内容查找。':
    'Save a quick thought and find it later by date or text.',
  随手记: 'Notes',
  随手记不存在: 'Note not found',
  随手记内容: 'Note content',
  '随手记已保存到本机，自动同步沿用工作区设置':
    'Note saved locally. Auto-sync follows your workspace settings.',
  随手记已恢复: 'Note restored',
  随手记已更新: 'Note updated',
  随手记已移入回收站: 'Note moved to trash',
  '随手记数据缺少 daily-notes-v1 能力声明':
    'Notes require the daily-notes-v1 capability declaration',
  随手记日期: 'Note date',
  '随手记格式无效，请填写日期和文字内容':
    'Invalid note format. Enter a date and text.',
  随手记集合格式无效: 'Invalid notes collection',
  随时记录: 'Track anytime',
  音乐: 'Music',
  '项提醒。已处理只关闭这条提醒，不会把待办标记为完成。':
    ' reminders. Dismissing a reminder does not complete its task.',
  '备份超过 64 MB 导入上限，请使用 CLI 恢复；本机记录没有变化':
    'This backup exceeds the 64 MB import limit. Restore it with the CLI; local records are unchanged.',
  '备份文件不是有效的 JSON，可能已损坏或未下载完整；本机记录没有变化':
    'This backup file is not valid JSON and may be damaged or incomplete; local records are unchanged.',
  预计总用时: 'Estimated total time',
  '预计总用时（分钟）': 'Estimated total time (minutes)',
  '预计用时应为大于 0 的整数分钟，或留空':
    'Enter a positive whole number of minutes, or leave blank',
  颜色: 'Color',
  '颜色、图标和样式会同步用于选择器、时间轴及分析。':
    'Colors, icons and styles also appear in pickers, the timeline and analysis.',
  '默认在此浏览器记住令牌，重新打开后继续同步；可取消勾选或随时清除。':
    'Tokens are remembered in this browser by default so sync can resume after reopening. Uncheck the option or clear the token anytime.',
  '默认把令牌保存到系统钥匙串，重新打开后继续同步；可取消勾选或随时清除。':
    'Tokens are stored in the system keychain by default so sync can resume after reopening. Uncheck the option or clear the token anytime.',
  '（在新标签页打开）': ' (opens in a new tab)',
  '（在浏览器中打开）': ' (opens in browser)',
  '（已删除）': ' (deleted)',
  '（已取消）': ' (cancelled)',
  '（已完成）': ' (completed)',
  '（已归档）': ' (archived)',
  '（当天 09:00）': ' (09:00 that day)',
  '（读写）': ' (read and write)',
  '＋ 全天日程': '+ All-day event',
  '， 然后只选上一步的数据仓库。':
    ', then select only the data repository from the previous step.',
  '，以仓库实际分支为准': ', matching the repository’s actual branch',
  '，可切换月视图或选择其他日期。':
    '. Switch to month view or select another date.',
  '，可补记': ', available to log',
  '，可见性选 Private（私有）， 并添加 README，让默认分支已有一次提交。已经有数据仓库可跳过这一步。':
    '. Choose Private and add a README to create an initial commit on the default branch. Skip this step if you already have a data repository.',
  '，尚未发生': ', in the future',
  '，已有记录，重叠需确认': ', already logged; confirm to overlap',
  '，时间覆盖已去重。进行中与未解决冲突不计入。':
    '. Coverage excludes overlaps. Running entries and unresolved conflicts are excluded.',
  '，最晚至 {{value0}}': ', through {{value0}}',
  '；只统计已结束、未删除且无冲突的记录。可调整日期或清除筛选。':
    '. Only completed entries that are not deleted and have no conflicts are counted. Adjust the dates or clear filters.',
  '；未送出的提醒会稍后自动重试。':
    '. Undelivered reminders will retry automatically.',
  'LifeLog · 时间记录与生活档案': 'LifeLog · Time tracking & life journal',
  界面语言: 'Interface language',
  跟随系统: 'System default',
  '语言偏好仅保存在此设备，不随工作区同步。':
    'Language is saved on this device and does not sync with your workspace.',
  '语言已切换，但当前浏览器无法保存偏好，重新打开后可能恢复默认。':
    'Language changed, but this browser could not save your preference. It may reset when reopened.',
  每天: 'Daily',
  每个工作日: 'Weekdays',
  每周: 'Weekly',
  每月: 'Monthly',
  已有记录: 'Time logged',
  '打开 LifeLog': 'Open LifeLog',
  '正在读取本机记录…': 'Loading local entries…',
  '补记时间…': 'Log time…',
  '退出 LifeLog': 'Quit LifeLog',
  '关于 LifeLog': 'About LifeLog',
  '隐藏 LifeLog': 'Hide LifeLog',
  隐藏其他: 'Hide Others',
  全部显示: 'Show All',
  撤销: 'Undo',
  重做: 'Redo',
  剪切: 'Cut',
  拷贝: 'Copy',
  粘贴: 'Paste',
  全选: 'Select All',
  '正在读取保存的连接。如果系统弹出钥匙串提示，请在系统窗口中允许或拒绝；拒绝后仍可使用本地记录。':
    'Loading the saved connection. If the system requests keychain access, allow or deny it in the system dialog. Local tracking remains available if you deny access.',
  'LifeLog 无法启动。请重新打开 App；本机记录仍保存在工作区文件夹。':
    'LifeLog could not start. Reopen the app. Your local entries remain in the workspace folder.',
  提醒数量: '{{count}} reminders need attention',
  提醒数量_one: '{{count}} reminder needs attention',
  提醒数量_other: '{{count}} reminders need attention',
  记录数量: '{{count}} entries',
  记录数量_one: '{{count}} entry',
  记录数量_other: '{{count}} entries',
  '未来 8 天内还有 {{count}} 项提醒。':
    '{{count}} more reminders in the next 8 days.',
  '工作区及本机备份目录必须是普通目录，不能是符号链接':
    'Workspace and backup directories must be regular directories, not symlinks.',
  '本机备份目录必须是普通目录，不能是符号链接':
    'The backup directory must be a regular directory, not a symlink.',
  '本机备份必须是普通 JSON 文件': 'Local backups must be regular JSON files',
  本机备份格式或创建时间无效: 'Invalid backup format or creation time',
  '工作区未初始化，请先运行 lifelog init':
    'Workspace not initialized. Run lifelog init first.',
  '记录 ID 不存在或匹配不唯一': 'Entry ID was not found or is ambiguous',
  '请指定随手记 ID': 'Specify a note ID',
  '随手记 ID 不存在或匹配不唯一': 'Note ID was not found or is ambiguous',
  '--text 和 --file 只能使用一个': 'Use either --text or --file, not both',
  '--file 需要文本文件路径': '--file requires a text file path',
  '--text 需要文字内容': '--text requires text',
  '请指定任务 ID': 'Specify a task ID',
  '任务 ID 不存在或匹配不唯一': 'Task ID was not found or is ambiguous',
  '请指定日程 ID': 'Specify an event ID',
  '日程 ID 不存在或匹配不唯一': 'Event ID was not found or is ambiguous',
  全天日期与具体时间不能同时指定:
    'Do not specify all-day dates and timed intervals together',
  全天日期范围无效: 'Invalid all-day date range',
  '请同时指定 --from 和 --to': 'Specify both --from and --to',
  '--through 需要同时指定 --date': '--through requires --date',
  '日程需要 --from 与 --to，或 --date 全天日期':
    'Events require --from and --to, or --date for an all-day event',
  '与已有日程重叠，如需继续请加 --allow-overlap':
    'This overlaps an existing event. Add --allow-overlap to continue.',
  分类不存在或名称不唯一: 'Category was not found or its name is ambiguous',
  '该记录存在冲突，请先使用 conflicts resolve 处理':
    'This entry has a conflict. Use conflicts resolve first.',
  'Git 命令失败': 'Git command failed',
  远端使用了当前预览版不支持的冲突协议:
    'The remote uses a conflict protocol unsupported by this preview',
  '桌面端有尚未确认的仓库提交，请先打开桌面 App 完成同步确认，再使用 CLI 同步或更换仓库':
    'The desktop app has an unconfirmed repository commit. Open it to confirm sync before using CLI sync or changing repositories.',
  '请先配置 remote set': 'Configure remote set first',
  '已更换数据仓库，请确认后运行 sync --merge-workspace，合并前副本会自动保留':
    'The data repository has changed. Confirm with sync --merge-workspace. A recovery copy is kept before merging.',
  '请先使用 conflicts resolve 处理冲突':
    'Use conflicts resolve to resolve conflicts first',
  '工作区或仓库连接在同步期间变化，已停止应用旧结果；重新连接后再同步':
    'The workspace or connection changed during sync. Old results were discarded. Reconnect and sync again.',
  无效分支名称: 'Invalid branch name',
  '远端清单被删除，请恢复文件后再同步':
    'The remote manifest was deleted. Restore it before syncing.',
  '已连接的仓库工作区发生变化，请确认后运行 sync --merge-workspace':
    'The connected repository workspace changed. Confirm with sync --merge-workspace.',
  '已自动合并工作区，有冲突需运行 conflicts list 处理':
    'Workspaces were merged. Review conflicts with conflicts list.',
  '同步发现冲突，双方已保存；请运行 conflicts list':
    'Sync found conflicts and kept both versions. Run conflicts list.',
  '远端持续变化，请稍后重试': 'The remote keeps changing. Try again later.',
  '目录已有工作区，不会覆盖':
    'A workspace already exists in this directory. It will not be overwritten.',
  '需要 --text 或 --file': 'Specify --text or --file',
  '需要 --text、--file 或 --date': 'Specify --text, --file or --date',
  请先恢复已删除的随手记: 'Restore the deleted note first',
  '需要 --output 文本文件路径': 'Specify a text file path with --output',
  '未知随手记命令，请运行 lifelog help':
    'Unknown note command. Run lifelog help.',
  请输入日程标题: 'Enter an event title',
  请先恢复已取消日程: 'Restore the cancelled event first',
  '范围应为 this、future 或 all': 'Scope must be this, future or all',
  '修改重复规则需指定重复日程、--scope all 或 future 及有效频率':
    'To change recurrence, specify a recurring event, --scope all or future, and a valid frequency.',
  '未知日程命令，请运行 lifelog help':
    'Unknown event command. Run lifelog help.',
  请输入任务标题: 'Enter a task title',
  请先恢复已删除任务: 'Restore the deleted task first',
  未知任务视图: 'Unknown task view',
  '未知习惯命令，请运行 lifelog help':
    'Unknown habit command. Run lifelog help.',
  '未知待办命令，请运行 lifelog help':
    'Unknown task command. Run lifelog help.',
  '本机没有正在计时的记录，请用 --id 指定':
    'No timer is running on this device. Specify an entry with --id.',
  记录已结束或已删除: 'The entry was already stopped or deleted',
  '需要 --from 和 --to': 'Specify --from and --to',
  请输入分类名称: 'Enter a category name',
  分类名称已存在: 'Category name already exists',
  '请指定备份 ID 和 --output FILE': 'Specify a backup ID and --output FILE',
  '用法：backup list / create / export ID --output FILE / restore ID':
    'Usage: backup list / create / export ID --output FILE / restore ID',
  '请指定 JSON 文件': 'Specify a JSON file',
  '需要 Git 仓库 URL 或路径': 'Specify a Git repository URL or path',
  '不要将令牌或密码放在仓库 URL 中，请使用 Git 凭证助手或 SSH':
    'Do not put tokens or passwords in repository URLs. Use a Git credential helper or SSH.',
  '请指定 --use local 或 --use remote': 'Specify --use local or --use remote',
  冲突不存在: 'Conflict not found',
  '未知命令。运行 lifelog help 查看用法':
    'Unknown command. Run lifelog help for usage.',
  '另一个 LifeLog 任务正在{{value0}}；请稍后重试。无法确认归属的锁不会自动删除：.timeflow-local/{{value1}}':
    'Another LifeLog task is {{value0}}. Try again later. Unrecognized locks are not removed automatically: .timeflow-local/{{value1}}',
  同步: 'syncing',
  写入: 'writing',
  '未能保存恢复备份，本次修改尚未写入：{{value0}}':
    'Could not save a recovery backup. Changes have not been written: {{value0}}',
  无法打开系统钥匙串: 'Cannot open the system keychain',
  钥匙串暂时不可用: 'The keychain is temporarily unavailable',
  钥匙串中的连接格式无法识别:
    'The saved keychain connection format is unrecognized',
  '无法读取系统钥匙串，请解锁钥匙串后重新打开 App':
    'Cannot read the system keychain. Unlock it and reopen the app.',
  '无法清除系统钥匙串中的令牌，请解锁后重试':
    'Cannot clear the keychain token. Unlock the keychain and try again.',
  令牌连接信息不完整: 'Token connection details are incomplete',
  无法保存令牌: 'Cannot save the token',
  '无法写入系统钥匙串，令牌未保存':
    'Cannot write to the system keychain. The token was not saved.',
  链接无效: 'Invalid link',
  只允许打开网页链接: 'Only web links can be opened',
  无法打开系统浏览器: 'Cannot open the system browser',
  '显示语言必须是 auto、zh-CN 或 en': 'Language must be auto, zh-CN or en',
  事项数量: '{{count}} items',
  事项数量_one: '{{count}} item',
  事项数量_other: '{{count}} items',
  随手记数量: '{{count}} notes',
  随手记数量_one: '{{count}} note',
  随手记数量_other: '{{count}} notes',
  '当前按 {{zone}} 显示': 'Displaying in {{zone}}',
  '查看更多，剩余 {{count}} 条': 'Show more ({{count}} remaining)',
  关闭: 'Close',
  '选择页面，或切换示例与我的数据。':
    'Choose a page, or switch between demo and personal data.',
  '全天，无时长预算': 'All day, no time budget',
  与计划一致: 'On plan',
  '比计划多 {{duration}}': '{{duration}} over plan',
  '比计划少 {{duration}}': '{{duration}} under plan',
  全局搜索: 'Search workspace',
  '全局搜索 · Ctrl / ⌘ K': 'Search workspace · Ctrl / ⌘ K',
  搜索整个工作区: 'Search the entire workspace',
  '查找记录、任务、日程和随手记，点击结果打开。':
    'Find entries, tasks, events and notes. Select a result to open it.',
  '输入关键词、分类或标签…': 'Search by keyword, category or tag…',
  搜索类型: 'Result type',
  所有类型: 'All types',
  包含回收站: 'Include trash',
  '找到 {{count}} 项结果': '{{count}} results found',
  '多个关键词用空格分隔，搜索只在本机进行。':
    'Separate keywords with spaces. Search stays on this device.',
  搜索结果: 'Search results',
  存在同步冲突: 'Sync conflict',
  暂无可定位的重复实例: 'No occurrence available to open',
  '暂无可定位的重复实例，请在日历查看此规则。':
    'No occurrence is available to open. Check this rule in the calendar.',
  '没有匹配结果，试试减少关键词或包含回收站。':
    'No matches. Try fewer keywords or include trash.',
  请输入搜索关键词: 'Enter a search query',
  '搜索类型必须是 entry、task、plan 或 note':
    'Search type must be entry, task, plan or note',
  '搜索数量须为 1 至 1000，偏移量须为非负整数':
    'Search limit must be 1 to 1000; offset must be a non-negative integer',
  时间记录: 'Time entry',
  日程: 'Event',
  搜索: 'Search',
  未填写说明: 'No description',
  已恢复: 'Restored',
  '正在搜索…': 'Searching…',
  单次实例: 'Individual occurrence',
  重复规则: 'Recurrence rule',
  '这条时间记录已删除，恢复后可继续编辑。':
    'This time entry is in the trash. Restore it to edit again.',
  '这条随手记已删除，恢复后可继续编辑。':
    'This note is in the trash. Restore it to edit again.',
  '找到 {{count}} 项结果_one': '{{count}} result found',
  '找到 {{count}} 项结果_other': '{{count}} results found',
  颜色预设: 'Preset colors',
  '选择颜色 {{color}}': 'Choose color {{color}}',
  颜色值: 'Hex color',
  自定义颜色: 'Custom color',
  色调: 'Hue',
  饱和度: 'Saturation',
  明暗: 'Lightness',
  每日投入: 'Daily effort',
  分类分布: 'Category share',
  周期对比: 'Compare periods',
  统计图表: 'Analysis charts',
  分类堆叠: 'Effort by category',
  '点色块查看记录，点日期回顾当天。':
    'Select a segment for entries or a date to review that day.',
  每日分类投入: 'Daily effort by category',
  '{{date}}，{{category}}，{{duration}}，查看记录':
    '{{date}}, {{category}}, {{duration}}, view entries',
  '回顾 {{date}}': 'Review {{date}}',
  前七天: 'Previous seven days',
  后七天: 'Next seven days',
  新增投入: 'New activity',
  无记录: 'No entries',
  导出对比: 'Export comparison',
  对比方式: 'Comparison mode',
  相同进度: 'Same progress',
  完整前期: 'Full previous period',
  前期: 'Previous',
  '排除冲突 {{conflicts}} 条，进行中 {{running}} 条':
    'Excluded: {{conflicts}} conflicted, {{running}} running',
  '比较的是已记录投入；未记录不代表没有发生。本期最多计算到当前时刻。':
    'Compares logged time. Missing entries do not mean nothing happened. Current totals stop at the current cutoff.',
  '前期较短：对应日期不存在，截止到前期末。':
    'The previous period is shorter: that date does not exist, so the cutoff is its end.',
  '前期截止时间遇到夏令时跳跃，已移至下一个有效时刻。':
    'The previous cutoff falls in a daylight-saving gap and moves to the next valid time.',
  '按本地日历位置对齐，夏令时可能使两期小时数不同；重复小时取第一次。':
    'Aligned by local calendar time. Daylight saving can change elapsed hours; repeated hours use their first occurrence.',
  '本期 {{category}}，查看记录': 'Current {{category}}, view entries',
  '前期 {{category}}，查看记录': 'Previous {{category}}, view entries',
  '两期均没有可统计的记录。': 'Neither period has completed entries.',
  图表记录明细: 'Chart entry details',
  对应记录: 'Matching entries',
  关闭明细: 'Close details',
  '这里的时长仅计算图表选中范围内的部分；点击可编辑原记录。':
    'Durations include only the selected chart interval. Select an entry to edit the original.',
  查看更多: 'Show more',
  '只统计已结束、未删除且无冲突的记录。分类颜色在图表与图例中保持一致。':
    'Only completed, undeleted, conflict-free entries are counted. Chart and legend use the same category colors.',
  每日回顾: 'Daily review',
  每日回顾日期: 'Daily review date',
  这一天的记录: 'Your day in records',
  未记录时长: 'Unrecorded time',
  '按 {{zone}} 回顾。未记录时长只看已过去部分，不含进行中及冲突记录的覆盖。':
    'Reviewing in {{zone}}. Unrecorded time covers elapsed time only; running and conflicted entries do not count as coverage.',
  实际时间线: 'Actual timeline',
  '这一天还没有时间记录。': 'No time entries on this day.',
  '有冲突，未计入统计': 'Conflicted, excluded from totals',
  进行中估算: 'Running estimate',
  当天随手记: 'Notes from this day',
  写一条: 'Write a note',
  '随手记按记录时选定的日期归档，不计入投入时长。':
    'Notes stay on their chosen date and do not add to tracked time.',
  '这一天还没有随手记。': 'No notes on this day.',
  '有冲突，请先处理': 'Resolve conflict first',
  标签与任务投入: 'Tags and tasks',
  回顾这一天: 'Review this day',
  '完整前期保留全部记录，本期尚未结束时，两期长度可能不同。':
    'The full previous period includes all its entries. If the current period is unfinished, their lengths can differ.',
  快捷记录: 'Quick record',
  快捷记录小窗: 'Quick record window',
  打开置顶小窗: 'Open floating window',
  返回完整界面: 'Back to full view',
  '下一段做什么？': 'What comes next?',
  '可以留空，之后再补充': 'Leave blank and fill in later',
  快捷分类: 'Quick category',
  切换活动: 'Switch activity',
  '结束当前一段，并在同一时刻开始下一段。':
    'End the current activity and start the next at the same instant.',
  '另外还有 {{count}} 条计时，本次操作不改变它们。':
    '{{count}} other timers are left unchanged.',
  随手留一句: 'Leave a quick note',
  写下此刻想记住的事: 'Something you want to remember',
  保存随手记: 'Save note',
  重试刚才的操作: 'Retry the last action',
  取消重试: 'Cancel retry',
  '小窗已置顶，关闭窗口仍继续计时。':
    'This window stays on top. Closing it keeps your timer running.',
  '记录先保存在本机，自动同步沿用当前工作区设置。':
    "Saved locally first. Auto-sync follows this workspace's settings.",
  '请先保存或取消当前编辑，再退出应用。':
    'Save or cancel the current edit before quitting the app.',
  快捷记录已保存: 'Quick record saved',
  '快捷记录有未保存的内容，请先保存或清空后退出':
    'Quick record has unsaved changes. Save or clear them before quitting.',
  '工作区已变化，请重新打开快捷记录':
    'The workspace changed. Reopen quick record.',
  快捷操作标识无效: 'Invalid quick action identifier',
  '当前计时已变化，请重新选择': 'The current timer changed. Select it again.',
  快捷计时必须从进行中开始: 'A quick timer must start as an ongoing entry.',
  '无法切换小窗，请重试或重新打开应用':
    'Could not change window mode. Retry or reopen the app.',
  放弃本次输入: 'Discard this input',
  '桌面卡片暂未刷新，记录已保存在 App 中':
    'The home screen card has not refreshed. Your records are saved in the app.',
  '随时开始，记录此刻': 'Start whenever you like',
  '本机有 {{count}} 条计时，显示其中一条':
    '{{count}} timers on this device · showing one',
  '点击开始，说明和分类可随后补充':
    'Start now; add a description and category later',
  '点击后打开 App 保存 · 联网同步需运行 App':
    'Opens app to save · syncs while app runs',
  '请先保存或关闭当前编辑，再点击桌面快捷入口':
    'Save or close your current edit, then tap the home screen action again.',
  '请长按手机桌面空白处，在小组件中添加 LifeLog 计时':
    'Long-press an empty area on your home screen and add the LifeLog timer widget.',
  添加桌面卡片: 'Add desktop card',
  '长按 LifeLog 图标，在服务卡片中添加「LifeLog 统计与记录」。':
    'Long-press the LifeLog icon and add LifeLog Stats & Record from service cards.',
  添加桌面计时卡: 'Add timer widget',
  '也可长按 App 图标，打开快捷记录或随手记。':
    'You can also long-press the app icon for quick records or notes.',
  一天的活动时钟: 'Daily activity clock',
  '从上方零点顺时针阅读；空白表示没有已结束记录，重叠活动分圈显示。':
    'Read clockwise from midnight at the top. Gaps have no completed records; overlapping activities use separate rings.',
  '这一天实际有 {{hours}} 小时，刻度按真实时间展开，保留跳过或重复的小时。':
    'This day contains {{hours}} actual hours. The scale preserves skipped or repeated hours.',
  '图中最多显示六层重叠，全部记录保留在下方明细。':
    'The clock shows up to six overlapping layers. All records remain in the list below.',
  加载更多: 'Load more',
  时钟日期: 'Clock date',
  聚合粒度: 'Group by',
  按日: 'Daily',
  按周: 'Weekly',
  按月: 'Monthly',
  投入折线图: 'Recorded time trend',
  选择一个时间段: 'Select a period',
  尚未到来: 'In the future',
  '折线表示已记录的累计投入，按周从周一开始；零值不代表没有活动，未来不连线。':
    'The line shows recorded time. Weeks start on Monday; zero does not mean no activity. Future periods are not connected.',
  时间分布图: 'Time map',
  '每行一天，色块表示活动发生的位置；点击色块编辑，点击日期回顾。':
    'Each row is a day. Tap an activity to edit it or a date to review the day.',
  '实际 {{hours}} 小时，按全天比例展开':
    '{{hours}} actual hours, scaled to the full day',
  更多重叠记录见当天回顾: 'See the day review for more overlapping records',
  上一年: 'Previous year',
  下一年: 'Next year',
  导出年度回顾: 'Export year review',
  '年度视图使用整年范围，沿用当前分类和标签筛选；本年只统计到现在。':
    'The year view uses the full calendar year and current category/tag filters. Current-year time is counted only up to now.',
  有投入的天数: 'Days with records',
  有投入日均: 'Average per recorded day',
  查看季度: 'View quarter',
  '{{month}} 月': 'Month {{month}}',
  一: 'Mon',
  二: 'Tue',
  三: 'Wed',
  四: 'Thu',
  五: 'Fri',
  六: 'Sat',
  '有其他记录，筛选投入为零':
    'Other records exist; no time matches this filter',
  未记录: 'Unrecorded',
  '颜色越深，已记录投入越多；虚线表示未记录，浅实色表示有其他记录但筛选投入为零。':
    'Darker cells mean more recorded time. Dashed cells are unrecorded; pale solid cells have other records but no matching time.',
  这一年的生活档案: 'Your year in records',
  投入最多的一天: 'Most recorded time in a day',
  '这一年留下 {{count}} 条随手记（不受时长筛选影响）。':
    '{{count}} notes this year (unaffected by time filters).',
  当天记录视图: 'Day record view',
  时钟图: 'Activity clock',
  折线图: 'Trend line',
  年度回顾: 'Year review',
  快捷窗口视图: 'Quick window view',
  今日统计: 'Today’s insights',
  '图形显示前 300 条，全部记录可在明细中查看。':
    'The chart shows the first 300 records. All records are available in the list.',
  重叠增量: 'Overlap increment',
  '长按 LifeLog 图标，在服务卡片中添加「LifeLog 计时」。':
    'Long-press the LifeLog icon and add LifeLog Timer from Service widgets.',
  往年今日: 'On this day',
  '查看往年同月同日留下的时间记录和随手记；只显示有内容的日期。':
    'Explore this date in previous years. Only dates with records or notes appear.',
  '往年的这一天还没有留下记录。':
    'No records on this date in previous years yet.',
  '{{entries}} 条记录，{{notes}} 条随手记':
    '{{entries}} records, {{notes}} notes',
  比较并解决冲突: 'Review and resolve conflict',
  '先比较双方修改，再预览保存结果。未确认前，双方候选都会保留。':
    'Compare both versions, then preview the result. Both candidates are kept until you confirm.',
  比较并解决: 'Compare and resolve',
  解决方式: 'Resolution',
  保留本机版本: 'Keep local version',
  保留仓库版本: 'Keep repository version',
  逐字段合并: 'Merge fields',
  自动合并: 'Automatic merge',
  选择要保留的修改: 'Choose changes to keep',
  '删除、身份变化或整组整理冲突需要选择完整版本。':
    'Deletion, identity changes and grouped edits require choosing a complete version.',
  拼接双方文字并编辑: 'Combine both texts and edit',
  手工整理文字: 'Edit merged text',
  在此输入最终要保存的完整文字: 'Enter the complete text to save',
  '填写后将以此处完整文字为准；上方保留双方原文供参考。':
    'Once edited, this complete text will be saved. Both original versions remain above for reference.',
  共同原始版本: 'Common original version',
  保存结果预览: 'Result preview',
  确认保存结果: 'Confirm and save result',
  此版本不包含这条数据: 'This version does not contain this item',
  这处冲突需要整条选择版本:
    'This conflict requires choosing a complete version',
  请选择每个冲突字段的版本: 'Choose a version for each conflicting field',
  '冲突候选已更新，请关闭后重新查看；当前输入尚未保存':
    'The conflict candidates have changed. Close and reopen the review; your current input has not been saved.',
  内容: 'Content',
  标题: 'Title',
  开始时区: 'Start timezone',
  结束时区: 'End timezone',
  记录方式: 'Recording method',
  删除时间: 'Deleted at',
  归档时间: 'Archived at',
  完成时间: 'Completed at',
  预计分钟: 'Estimated minutes',
  时间安排: 'Schedule',
  后续待办: 'Next task',
  执行结果: 'Outcome',
  重复实例: 'Occurrence',
  扩展信息: 'Extensions',
  '总预算（分钟）': 'Total budget (minutes)',
  '默认周预算（分钟）': 'Default weekly budget (minutes)',
  周开始日期: 'Week starting',
  每周起始日: 'First day of week',
  类型: 'Type',
  结束日期: 'End date',
  频率: 'Frequency',
  提前分钟: 'Minutes before',
  启用: 'Enabled',
  更新时间: 'Updated at',
  创建时间: 'Created at',
  标识: 'ID',
  格式版本: 'Format version',
  创建设备: 'Created on device',
  系列标识: 'Series ID',
  序号: 'Sequence',
  起始日期: 'Anchor date',
  工作区偏好: 'Workspace preferences',
  是: 'Yes',
  否: 'No',
  跟随设备: 'Follow device',
  指定时间: 'Timed',
  柔和: 'Soft',
  纯色: 'Solid',
  每日统计: 'Daily statistics',
  '投入（时:分）': 'Effort (h:mm)',
  '打开刷新 · 仅统计已结束记录': 'Open to refresh · Finished records only',
  这一天还没有记录: 'No records for this day',
  '已排除冲突；重叠记录按投入累加':
    'Conflicts excluded; overlapping effort adds up',
  其他分类: 'Other categories',
  '长按 LifeLog 图标，在服务卡片中添加「LifeLog 统计」。':
    'Long-press LifeLog and add “LifeLog Statistics” from service cards.',
  '请长按手机桌面空白处，在小组件中添加 LifeLog 统计':
    'Long-press an empty space on your home screen and add LifeLog Statistics from widgets.',
  添加桌面统计卡: 'Add statistics widget',
  分钟: 'Minutes',
  时区: 'Timezone',
  重复日程: 'Recurring schedule',
  周预算: 'Weekly budget',
  计时: 'Timer',
  '已向系统请求添加卡片，请在桌面确认。':
    'Widget request sent. Confirm the addition on your home screen.',
  '没有弹出添加窗口？请长按桌面空白处，在小组件中找到 LifeLog。':
    'No add dialog? Touch and hold an empty area on your home screen, then find LifeLog in Widgets.',
  今日日程: 'Today’s agenda',
  今天暂无后续安排: 'No more plans today',
  记下此刻的想法: 'Capture a thought',
  下一项: 'Up next',
  '还有 {{count}} 项安排': '{{count}} more planned items',
  '长按 LifeLog 图标，在服务卡片中选择「统计与记录」「日程」或「随记」。':
    'Long-press LifeLog, then choose Statistics & timer, Agenda, or Notes from service cards.',
  统计与记录卡: 'Statistics & record card',
  日程卡: 'Agenda card',
  随记卡: 'Note card',
  '右键点击 Mac 桌面，选择「编辑小组件」，搜索 LifeLog 并添加。':
    'Right-click the Mac desktop, choose Edit Widgets, then find LifeLog and add a widget.',
  '桌面卡片操作失败，请重新打开 App；本机记录已保留':
    'The widget action failed. Reopen the app; local records are safe.',
  此安装版本尚未启用系统桌面小组件:
    'System desktop widgets are not enabled in this installation.',
  '已放弃这段不足 1 分钟的计时': 'Discarded the timer under 1 minute',
  记录时间太短: 'Time entry is too short',
  '这段计时不足 1 分钟。LifeLog 按分钟记录时间，可以减少多设备时间差带来的重叠。你可以继续计时、补足到 1 分钟，或放弃这条记录。':
    'This timer is under 1 minute. LifeLog records time in whole minutes to reduce overlaps caused by clock differences between devices. You can keep timing, round it up to 1 minute, or discard this entry.',
  继续计时: 'Keep timing',
  放弃记录: 'Discard entry',
  '补足到 1 分钟': 'Round up to 1 min',
  '记录时间太短，结束时间至少要比开始时间晚 1 分钟':
    'Time entry is too short. End time must be at least 1 minute after start time.',
  '这段计时不足 1 分钟，未结束；可加 --round-up 补足到 1 分钟，或用 --discard 放弃这条记录':
    'This timer is under 1 minute and was not stopped. Use --round-up to round up to 1 minute, or --discard to discard this entry.',
  另一台设备正在计时: 'Another device is timing',
  '另一台设备正在记录「{{name}}」（从 {{time}} 开始）。同时开始新的计时会与它重叠，确定仍要开始吗？':
    'Another device is recording “{{name}}” (started at {{time}}). Starting a new timer now will overlap with it. Start anyway?',
  仍然开始: 'Start anyway',
  本机设备: 'This device',
  '设备名称（可选）': 'Device name (optional)',
  '例如：iPhone、公司电脑': 'e.g. iPhone, Work laptop',
  保存设备名称: 'Save device name',
  设备名称已保存: 'Device name saved',
  '名称只保存在这台设备上；开始计时时会写入该条记录，方便其他设备认出是哪台设备在计时。留空则显示“另一台设备”。':
    'The name is stored only on this device. New timers include it so your other devices can tell which device is timing. Leave it empty to show “Another device”.',
  '{{device}} 正在计时': '{{device}} is timing',
  '{{device}} 正在记录「{{name}}」（从 {{time}} 开始）。同时开始新的计时会与它重叠，确定仍要开始吗？':
    '{{device}} is recording “{{name}}” (started at {{time}}). Starting a new timer now will overlap with it. Start anyway?',
  '这段计时刚开始，还不足 1 分钟。你可以继续计时，或放弃这条记录。':
    'This timer just started and is under 1 minute. You can keep timing or discard this entry.',
  '同步数据约 {{files}} 个文件、{{size}} MB（网页端上限 {{fileLimit}} 个 / {{byteLimit}} MB）。':
    'Sync data is about {{files}} files, {{size}} MB (web limit {{fileLimit}} files / {{byteLimit}} MB).',
  '已接近上限，建议先导出完整 ZIP 备份；超过后可使用 CLI 同步。':
    'Approaching the limit. Export a full ZIP backup now; if you exceed it, sync with the CLI.',
  '同步完成，有 {{count}} 条新同步的记录与已有时间重叠，可在“所有记录”中查看调整':
    'Sync finished. {{count}} synced entries overlap existing time. Review them in “All entries”.',
  '当前网页位于共享的 github.io 域名下，同域名下其他页面也能读取浏览器存储，建议不要勾选记住令牌，或为网页绑定独立域名。':
    'This site is on a shared github.io domain, where other sites on the same domain can read browser storage. Avoid remembering the token here, or use a custom domain.',
  界面出现异常: 'Something went wrong',
  '本机记录仍保存在此设备上，没有丢失。你可以重新加载应用，或先导出一份完整 ZIP 备份。':
    'Your local records are still safe on this device. Reload the app, or export a full ZIP backup first.',
  重新加载: 'Reload',
  '导出完整 ZIP 备份': 'Export full ZIP backup',
  '正在导出…': 'Exporting…',
  已导出本机完整备份: 'Local backup exported',
  错误详情: 'Error details',
  '新版本已就绪，重新加载即可更新。':
    'A new version is ready. Reload to update.',
  '正在更新…': 'Updating…',
  创建并选用: 'Create and select',
  新建: 'New',
  '同一重复日程共 {{count}} 次待处理':
    '{{count}} unhandled reminders from this repeating event',
  '全部 {{count}} 次已处理': 'Mark all {{count}} as handled',
  外观: 'Appearance',
  浅色: 'Light',
  深色: 'Dark',
  语言与外观: 'Language & appearance',
  '中英双语与深浅色，可跟随系统':
    'Chinese/English and light/dark, follows system',
  '外观偏好仅保存在此设备，不随工作区同步。':
    'Appearance is stored on this device only and is not synced with the workspace.',
  '语言与外观偏好仅保存在此设备，不随工作区同步。':
    'Language and appearance are stored on this device only and are not synced with the workspace.',
  '外观已切换，但当前浏览器无法保存偏好，重新打开后可能恢复默认。':
    'Appearance changed, but this browser could not save the preference; it may reset after reopening.',
  '终端命令行（CLI）': 'Command-line interface (CLI)',
  'Windows 安装器会自带 lifelog 命令并加入当前用户的 PATH（新开的终端窗口生效），卸载应用时自动移除。':
    'The Windows installer ships the lifelog command and adds it to your user PATH (takes effect in newly opened terminals), and removes it when you uninstall the app.',
  '应用已自带 lifelog 命令，默认与本应用共用工作区和系统钥匙串。打开应用后会在 ~/.local/bin 建立受管链接（不覆盖其他程序），并按需在 zsh 配置中追加受管 PATH 块。':
    'The app ships the lifelog command, sharing the workspace and OS keychain with this app by default. Opening the app installs an owned link in ~/.local/bin (never overwriting other tools) and appends a managed PATH block to your zsh profile when needed.',
  '已在终端就绪（lifelog 命令可直接使用）':
    'Ready in your terminal (the lifelog command works directly).',
  '终端入口未启用：~/.local/bin/lifelog 已被其他程序占用':
    'Terminal entry disabled: ~/.local/bin/lifelog is owned by another tool.',
  终端入口尚未建立: 'Terminal entry is not set up yet.',
  '请先把应用拖入“应用程序”文件夹并重新打开，再建立终端入口':
    'Drag the app into Applications and reopen it before setting up the terminal entry.',
  当前安装包未附带命令行工具:
    'This installation does not include the command-line tool.',
  当前设备由系统安装器管理或不支持此功能:
    'This device is installer-managed or does not support this feature.',
  '已写入受管 PATH 块：': 'Managed PATH block written to:',
  '建立/修复终端入口': 'Set up / repair terminal entry',
  '移除终端入口（卸载应用前可点此清理）':
    'Remove terminal entry (use before uninstalling)',
  '移除只会清理我们建立的链接与标记配置块，不会删除工作区数据。':
    'Removal only cleans our owned link and marked profile block; workspace data is kept.',
  命令行入口操作失败: 'Could not update the command-line entry.',
} satisfies Record<keyof typeof zhCN, string>;
