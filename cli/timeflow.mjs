#!/usr/bin/env -S node --experimental-strip-types
import {
  addProject,
  updateProject,
  setProjectBudget,
  projectReport,
  projectReportCsv,
} from '../lib/projects.ts';
import {
  addHabit,
  addHabitLog,
  setHabitTotal,
  habitDayVersion,
  habitIndex,
  habitStatistics,
  habitPeriod,
  habitWeek,
  habitsCsv,
  pauseHabit,
  updateHabit,
  startHabit,
  removeHabitLog,
  assertHabitEditable,
  ALL_WEEKDAYS,
} from '../lib/habits.ts';
import {
  cacheThreshold,
  compactGitCache,
  maintainGitCache,
  recoverGitCache,
  storageBytes,
} from './repository-cache.mjs';
import { fileStore, commandScope } from './file-store.mjs';
import { agentCommand } from './agent.mjs';
import { compactRecovery, expandRecovery } from '../lib/merge-base.ts';
import { createHash } from 'node:crypto';
import { prepareTransfer } from './transfer-journal.mjs';
import { exportBeforeChange, readZip } from './review-export.mjs';
import { hasUserData } from '../lib/workspace-review.ts';
import { checkOptions } from './options.mjs';
import { migratePaths } from './migrate-paths.mjs';
import { restoreDifferences, restoreKind } from '../lib/restore-review.ts';
import { conflictDifferences } from '../lib/conflict-list.ts';
import { remoteSnapshot, hasTree } from './git-snapshot.mjs';
import { HELP_EN } from './help.en.mjs';
import {
  repeatEntry,
  organizeEntries,
  undoEntryEdit,
  entryEditPreview,
} from '../lib/entry-organizer.ts';
import { resolveEntryGroup } from '../lib/entry-edit-conflicts.ts';
import { planTimerStop, runningTimers } from '../lib/entry-time.ts';
import { applyQuickAction } from '../lib/quick-actions.ts';
import {
  buildSearchIndex,
  searchWorkspace,
  searchSnippet,
} from '../lib/workspace-search.ts';
import { createI18n, provideEnglishCatalog } from '../lib/i18n/index.ts';
import { en as englishCatalog } from '../locales/en.ts';
import {
  localRepositoryKey,
  verifyRestoredRepository,
} from './backup-recovery.mjs';
import {
  parseBackup,
  restoredProgress,
  MAX_IMPORT_BYTES,
} from '../lib/backup-format.ts';
import { AppError } from '../lib/errors.ts';
import { resolveLocale, languagePreference } from '../lib/i18n/locale.ts';
import {
  readFile,
  writeFile,
  mkdir,
  rename,
  rm,
  readdir,
  access,
  lstat,
  link,
  open,
} from 'node:fs/promises';
import { resolve, join, dirname, relative, sep, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import {
  createWorkspace,
  uid,
  clone,
  validateWorkspace,
  addEntry,
  updateEntry,
  ensureTags,
  report,
  periodRange,
  rangeBounds,
  shiftDate,
  dateKey,
  systemZone,
  validDate,
  zonedInputToISO,
  toFiles,
  fromFiles,
  mergeWorkspaces,
  canonical,
  csv,
  COLORS,
  ICONS,
  combineConflicts,
  workspaceFingerprint,
} from '../lib/core.ts';
import {
  addTask,
  updateTask,
  completeTask,
  setTaskRepeat,
  recordTask,
  taskList,
  taskStats,
} from '../lib/tasks.ts';
import { addNote, updateNote, listNotes, notesText } from '../lib/notes.ts';
import {
  addPlan,
  arrangeTask,
  setPlanOutcome,
  recordPlan,
  planList,
  planStats,
  planOverlaps,
} from '../lib/plans.ts';
import {
  createSeries,
  editOccurrence,
  getPlan,
  recurrenceNames,
} from '../lib/recurrence.ts';
import { planReview, reviewCsv } from '../lib/plan-review.ts';
import { effortIndex } from '../lib/effort.ts';
import {
  localBackup,
  isBackupId,
  expiredBackupIds,
  nextBackupTimestamp,
} from '../lib/local-backup.ts';
import { reminderItems } from '../lib/reminders.ts';
import { joinWorkspace } from '../lib/join-workspace.ts';
import { githubRemote } from '../lib/desktop-state.ts';
const args = process.argv.slice(2),
  pos = [],
  flags = Object.create(null);
let duplicateOption = false;
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) {
    const k = args[i].slice(2);
    if (Object.hasOwn(flags, k)) duplicateOption = true;
    flags[k] =
      k !== 'json' &&
      k !== 'help' &&
      args[i + 1] &&
      !args[i + 1].startsWith('--')
        ? args[++i]
        : true;
  } else pos.push(args[i]);
}
const requestedLanguage = flags.lang ?? process.env.TIMEFLOW_LANG ?? 'auto';
const cliLocale = resolveLocale(languagePreference(requestedLanguage), [
  process.env.LC_ALL ||
    process.env.LC_MESSAGES ||
    process.env.LANG ||
    Intl.DateTimeFormat().resolvedOptions().locale,
]);
provideEnglishCatalog(englishCatalog);
const { tr, message: localizeMessage } = createI18n(cliLocale);
const dir = resolve(
    String(
      flags.path ||
        process.env.TIMEFLOW_DIR ||
        join(homedir(), '.local/share/timeflow'),
    ),
  ),
  local = join(dir, '.timeflow-local'),
  statePath = join(local, 'state.json');
const zone = String(flags.timezone || systemZone()),
  now = () => new Date().toISOString();
const HELP = `LifeLog · 时间记录与生活档案
Usage: timeflow <command> [--path DATA_DIRECTORY] [--json] [--lang auto|zh-CN|en]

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
  start/add/edit 可加 --habit ID|none，沿用 Git 同步和备份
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
note export --output FILE [--date DATE] [--search 文字]  导出纯文字
plan add 标题 --from 时间 --to 时间    新建日程，可填未来时间
plan add 标题 --date DATE [--through DATE]  全天日程，包含结束日
plan list [--from DATE --to DATE] [--deleted] [--search 文字]
plan show ID / plan report ID          日程详情与计划、实际投入
plan add 标题 ... --repeat daily|weekdays|weekly|monthly [--until DATE]
                 --remind 0|5|10|15|30|60|1440（分钟）
plan edit/delete ID --scope this|future|all    重复日程修改范围
plan review [--from DATE --to DATE] [--format csv]  计划与实际复盘
plan reminders                         待处理提醒时间表（不发系统通知）
plan edit ID [--title 标题] [--from 时间 --to 时间|--date DATE]
plan start ID                         从日程开始计时
plan delete ID / plan restore ID       取消或恢复，保留实际记录
plan done ID / plan skip ID / plan reopen ID    完成、跳过或重新打开这一次
  可选 --task ID --category 分类 --tag 标签 --notes 备注 --allow-overlap
  实际记录 add/start/edit/list 可用 --plan ID 关联日程
task add 标题 [--plan DATE或DATETIME] [--deadline DATE或DATETIME] [--estimate 分钟]
task add/edit ... [--remind 提前分钟或none | --remind-deadline 提前分钟 | --remind-at DATETIME]
              [--notes 备注] [--category 分类] [--tag 标签,标签]
task list [--view today|inbox|upcoming|all|completed|deleted] [--search 文本]
task show ID / task report ID          查看任务详情、预计与实际投入
task edit ID [--title 标题] [--plan DATE|none] [--deadline DATE|none]
             [--estimate 分钟|none] [--notes 备注] [--category 分类|none] [--tag 标签]
task done ID / task reopen ID          完成或重新打开，不会结束计时
task add/edit ... --repeat daily|weekdays|weekly|monthly|none [--until DATE]
task delete ID / task restore ID       移入回收站或恢复，保留投入记录
task arrange ID --from TIME --to TIME [--remind 分钟|none]
task start ID                         从任务开始计时，继承标题、分类、标签
start / add / edit 支持 --task ID，edit --task none 解除关联
category add 名称 [--color HEX] [--icon 名称]
export --output FILE [--format json|csv|zip]
import FILE [--replace]                合并 ZIP 或工作区 JSON，替换须先预览
migrate-paths [--git] [--rollback ID] 预览本机或所连 Git 分支的按日转换
  加 --apply --expect-review 版本值执行同一计划，保留反向路径记录
cache status / clear                  查看空间占用或校验后仅保留已确认的浅层 Git 数据
backup compact FILE --output NEW_FILE 校验并另存紧凑 JSON，不打开工作区
backup list / create                  列出本机快照或立即创建快照
backup export ID --output FILE        导出某个本机快照（不含连接令牌）
backup restore ID                     恢复快照并断开远端
  整体恢复必须先 --preview [--details]，确认时改用 --expect-review 版本值 [restore-review-v1]
remote set URL [--branch main]         配置 GitHub、Gitee 或本地 Git 远端
sync                                  通过标准 Git 同步
     [--merge-workspace]               确认迁入另一个已有工作区
  导入、恢复、合并、批量修改和迁移时可加 --backup FILE.zip 先导出，否则直接继续
conflicts list                        查看保留的本机／远端冲突候选
conflicts resolve ID --use local|remote

doctor                                校验文件、引用及本地恢复状态

--path 默认 ~/.local/share/timeflow，可设置 TIMEFLOW_DIR。
--lang 覆盖 TIMEFLOW_LANG，其次跟随系统语言（LC_ALL / LC_MESSAGES / LANG）。
界面语言不改变 JSON 字段、用户内容或导出格式。
说明可开始前、进行中、结束后填写。原始 JSON 可直接阅读和管理。
`;
function out(value) {
  console.log(
    flags.json
      ? JSON.stringify(value, null, 2)
      : typeof value === 'string'
        ? value
        : JSON.stringify(value, null, 2),
  );
}
async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}
async function atomic(p, text, batch) {
  await createDirectoriesSynced(dirname(p));
  const tmp = p + '.tmp-' + (batch?.tag ?? uid());
  const file = await open(tmp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(tmp, p);
    if (!batch) await syncDirectory(dirname(p));
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}
async function statIfPresent(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
async function createDirectoriesSynced(path) {
  const kind = await statIfPresent(path);
  if (kind) {
    // Export destinations may have user-selected symlink parents. Workspace
    // calls additionally reject links through checkWorkspacePath below.
    if (kind.isDirectory() || kind.isSymbolicLink()) return;
    throw new AppError('storage.path', { path });
  }
  const parent = dirname(path);
  await createDirectoriesSynced(parent);
  try {
    await mkdir(path, { mode: 0o700 });
    await syncDirectory(parent);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const current = await lstat(path);
    if (!current.isDirectory() || current.isSymbolicLink())
      throw new AppError('storage.path', { path });
  }
}
async function checkWorkspacePath(path, directory = false) {
  const suffix = relative(dir, path);
  const fail = () => new AppError('storage.path', { path: suffix || dir });
  if (isAbsolute(suffix) || suffix === '..' || suffix.startsWith('..' + sep))
    throw fail();
  const root = await lstat(dir);
  if (!root.isDirectory() || root.isSymbolicLink()) throw fail();
  let current = dir;
  const parts = suffix ? suffix.split(sep) : [];
  for (const [i, part] of parts.entries()) {
    current = join(current, part);
    const kind = await statIfPresent(current);
    if (!kind) continue;
    const needsDirectory = i < parts.length - 1 || directory;
    if (
      kind.isSymbolicLink() ||
      (needsDirectory ? !kind.isDirectory() : !kind.isFile())
    )
      throw fail();
  }
}
async function readWorkspaceText(path) {
  await checkWorkspacePath(path);
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
async function atomicWorkspace(path, text, batch) {
  await checkWorkspacePath(path);
  await createDirectoriesSynced(dirname(path));
  await checkWorkspacePath(path);
  await atomic(path, text, batch);
}
function dataDirectory(path) {
  return /^(?:entries(?:\/\d{4}(?:\/\d{2})?)?|categories|tags|tasks|notes|plans|plan-series|projects|project-budgets|habits|habit-logs|templates)$/.test(
    path,
  );
}
function dataPath(path) {
  // oxlint-disable-next-line no-control-regex -- Reject control bytes in untrusted repository paths.
  if (typeof path !== 'string' || /[\\\x00-\x1f\x7f]/.test(path)) return false;
  return (
    path === 'manifest.json' ||
    path === 'preferences.json' ||
    /^(?:entries\/\d{4}\/\d{2}|categories|tags|tasks|notes|plans|plan-series|projects|project-budgets|habits|habit-logs|templates)\/[^./][^/]*\.json$/.test(
      path,
    )
  );
}
async function syncDirectory(path) {
  if (process.platform === 'win32') return;
  const file = await open(path, 'r');
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}
async function backupDirectory() {
  for (const path of [dir, local]) {
    const kind = await lstat(path);
    if (!kind.isDirectory() || kind.isSymbolicLink())
      throw new Error('工作区及本机备份目录必须是普通目录，不能是符号链接');
  }
  const path = join(local, 'backups');
  try {
    await mkdir(path, { mode: 0o700 });
    await syncDirectory(local);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const kind = await lstat(path);
  if (!kind.isDirectory() || kind.isSymbolicLink())
    throw new Error('本机备份目录必须是普通目录，不能是符号链接');
  return path;
}
async function readLocalBackup(id) {
  if (!isBackupId(id)) throw new Error('备份 ID 无效');
  const path = join(await backupDirectory(), id);
  const kind = await lstat(path);
  if (!kind.isFile() || kind.isSymbolicLink())
    throw new Error('本机备份必须是普通 JSON 文件');
  const text = await readFile(path, 'utf8'),
    raw = JSON.parse(text);
  if (
    raw.format !== 'timeflow-backup' ||
    raw.version !== 1 ||
    Date.parse(raw.exportedAt) !== Number(id.slice(0, 13))
  )
    throw new Error('本机备份格式或创建时间无效');
  validateWorkspace(raw.workspace);
  return {
    text,
    info: {
      id,
      createdAt: raw.exportedAt,
      entries: raw.workspace.entries.length,
      bytes: Buffer.byteLength(text),
    },
  };
}
async function listLocalBackups() {
  const directory = await backupDirectory();
  const ids = (await readdir(directory)).filter(isBackupId).sort().reverse();
  const snapshots = [];
  for (const id of ids) snapshots.push((await readLocalBackup(id)).info);
  return snapshots;
}
async function createLocalBackup(workspace, meta) {
  const snapshots = (await readdir(await backupDirectory()))
    .filter(isBackupId)
    .map((id) => ({ id }));
  const now = Date.now();
  const timestamp = nextBackupTimestamp(snapshots, now);
  const id = `${String(timestamp).padStart(13, '0')}-${uid()}.json`;
  const contents = JSON.stringify(
    localBackup(workspace, meta, new Date(timestamp).toISOString()),
    null,
    2,
  );
  const directory = await backupDirectory();
  await atomicWorkspace(join(directory, id), contents);
  const { info } = await readLocalBackup(id);
  for (const expired of expiredBackupIds([...snapshots, info])) {
    await rm(join(directory, expired));
    await syncDirectory(directory);
  }
  return info;
}
async function scan(root = dir, prefix = '', profile = 'full') {
  await checkWorkspacePath(join(root, prefix), true);
  const files = {};
  const targets = [];
  for (const entry of await readdir(join(root, prefix), {
    withFileTypes: true,
  })) {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.name.startsWith('.')) continue;
    if (
      profile !== 'full' &&
      ['entries', 'notes', 'habit-logs', 'project-budgets'].includes(path) &&
      path !== profile
    )
      continue;
    if (profile === 'basic' && ['plans', 'tasks', 'plan-series'].includes(path))
      continue;
    const directory = dataDirectory(path);
    if (!directory && !dataPath(path)) continue;
    if (
      entry.isSymbolicLink() ||
      (directory ? !entry.isDirectory() : !entry.isFile())
    )
      throw new AppError('storage.path', { path });
    if (directory) Object.assign(files, await scan(root, path, profile));
    else targets.push(path);
  }
  // Keep file order deterministic, and limit simultaneous descriptors on
  // large imports or a cold rebuild. All reads retain the component checks.
  for (let i = 0; i < targets.length; i += 16) {
    const names = targets.slice(i, i + 16);
    const values = await Promise.all(
      names.map((name) => readWorkspaceText(join(root, name))),
    );
    names.forEach((name, j) => {
      if (values[j] === null) throw new AppError('entryEdit.changed');
      files[name] = values[j];
    });
  }
  return files;
}
const incremental = fileStore({
  dir,
  local,
  statePath,
  scan,
  readWorkspaceText,
  atomicWorkspace,
  dataPath,
  recover,
});
async function selected(scope) {
  return (scope && (await incremental.read(scope))) || load();
}
async function load() {
  const metadata = await readWorkspaceText(statePath);
  if (metadata === null)
    throw new Error('工作区未初始化，请先运行 timeflow init');
  const meta = JSON.parse(metadata),
    workspace = fromFiles(await scan());
  if (!workspace) throw new AppError('storage.journal');
  expandRecovery(workspace, meta);
  return { meta, workspace };
}
async function recover() {
  const p = join(local, 'transaction.json');
  const contents = await readWorkspaceText(p);
  if (contents !== null) {
    let tx, transfer;
    try {
      tx = JSON.parse(contents);
      if (tx && Object.hasOwn(tx, 'transfer')) {
        transfer = await prepareTransfer(
          tx,
          dir,
          local,
          readWorkspaceText,
          dataPath,
        );
        tx.files = tx.catalog;
      }
      const object = (value) =>
        value && typeof value === 'object' && !Array.isArray(value);
      if (
        !object(tx) ||
        !object(tx.files) ||
        !object(tx.meta) ||
        !Array.isArray(tx.removed) ||
        !Object.hasOwn(tx.files, 'manifest.json') ||
        !Object.hasOwn(tx.files, 'preferences.json')
      )
        throw new Error('shape');
      for (const [name, text] of Object.entries(tx.files)) {
        if (!dataPath(name) || typeof text !== 'string')
          throw new Error('file');
        JSON.parse(text);
      }
      if (
        tx.removed.some(
          (name) => !dataPath(name) || Object.hasOwn(tx.files, name),
        )
      )
        throw new Error('removal');
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('storage.journal');
    }
    // Validate every destination before the first write, including paths that
    // would otherwise be reached only late in replay. Preserve invalid journals.
    await checkWorkspacePath(statePath);
    for (const name of [...Object.keys(tx.files), ...tx.removed])
      await checkWorkspacePath(join(dir, name));
    if (tx.migration !== undefined) {
      const before = tx.migration;
      const paths = [...tx.removed, ...Object.keys(tx.files)];
      if (
        !before ||
        typeof before !== 'object' ||
        Array.isArray(before) ||
        Object.keys(before).length !== paths.length
      )
        throw new AppError('storage.journal');
      for (const path of paths) {
        const digest = before[path];
        const removed = !Object.hasOwn(tx.files, path);
        if (
          typeof digest !== 'string' ||
          (digest !== '' && !/^[a-f0-9]{64}$/.test(digest)) ||
          (removed && (!digest || !path.startsWith('entries/')))
        )
          throw new AppError('storage.journal');
        const body = await readWorkspaceText(join(dir, path));
        if (
          body === null
            ? removed || !digest
            : body === tx.files[path] ||
              createHash('sha256').update(body).digest('hex') === digest
        )
          continue;
        throw new AppError('migration.interrupted');
      }
    }
    // Match the native journal. An interrupted replay can already have
    // published a file (or removed one) without syncing its directory.
    const writes = Object.entries(tx.files);
    const batch =
      transfer || writes.length > 3 || tx.removed.length > 1
        ? {
            dirs: new Set(),
            tag:
              'll-' +
              createHash('sha256').update(contents).digest('hex').slice(0, 32),
          }
        : undefined;
    for await (const page of transfer ? transfer.pages() : [writes])
      for (const [name, text] of page) {
        const path = join(dir, name);
        const current = await readWorkspaceText(path);
        if (batch) {
          batch.dirs.add(dirname(path));
          const tmp = path + '.tmp-' + batch.tag;
          const kind = await statIfPresent(tmp);
          if (kind && !kind.isFile())
            throw new AppError('storage.path', { path: name });
          if (kind) await rm(tmp);
        }
        if (current !== text) await atomicWorkspace(path, text, batch);
      }
    for (const name of tx.removed) {
      const path = join(dir, name);
      await checkWorkspacePath(path);
      try {
        await rm(path);
        if (batch) batch.dirs.add(dirname(path));
        else await syncDirectory(dirname(path));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        if (batch && (await statIfPresent(dirname(path))))
          batch.dirs.add(dirname(path));
      }
    }
    if (batch) {
      const { dirs } = batch;
      // A previous writer may have stopped just after creating a parent.
      // Set iteration visits the ancestors added here, up to the workspace.
      for (const path of dirs) if (path !== dir) dirs.add(dirname(path));
      for (const path of [...dirs].sort((a, b) => b.length - a.length)) {
        await checkWorkspacePath(path, true);
        await syncDirectory(path);
      }
    }
    await atomicWorkspace(statePath, JSON.stringify(tx.meta, null, 2));
    await rm(p);
    await syncDirectory(local);
    if (transfer)
      await rm(transfer.folder, { recursive: true, force: true }).catch(
        () => {},
      );
  }
}
async function lockOwner(path) {
  const directory = await lstat(path).catch(() => null);
  if (!directory?.isDirectory() || directory.isSymbolicLink())
    return { pid: 0, token: null };
  for (const name of ['pid', 'token'])
    if ((await lstat(join(path, name)).catch(() => null))?.isSymbolicLink())
      return { pid: 0, token: null };
  const pidText = (
    await readFile(join(path, 'pid'), 'utf8').catch(() => '')
  ).trim();
  const pid = /^\d+$/.test(pidText) ? Number(pidText) : 0;
  return {
    pid: Number.isSafeInteger(pid) && pid > 0 ? pid : 0,
    token: await readFile(join(path, 'token'), 'utf8').catch(() => null),
  };
}
function deadOwner(owner) {
  if (!owner.pid) return false;
  try {
    process.kill(owner.pid, 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}
async function reclaimLock(path) {
  const previous = await lockOwner(path);
  if (!deadOwner(previous)) return;
  // One reclaimer owns this marker. After acquiring it, verify that this is
  // still the same dead lock rather than a newer process's lock directory.
  try {
    await mkdir(join(path, '.reclaim'));
  } catch {
    return;
  }
  const current = await lockOwner(path);
  if (
    current.pid === previous.pid &&
    current.token === previous.token &&
    deadOwner(current)
  )
    await rm(path, { recursive: true, force: true });
}
async function acquireLock(name, timeout) {
  await createDirectoriesSynced(dir);
  await checkWorkspacePath(dir, true);
  await checkWorkspacePath(local, true);
  await createDirectoriesSynced(local);
  await checkWorkspacePath(local, true);
  const path = join(local, name),
    token = uid(),
    deadline = Date.now() + timeout;
  while (true) {
    try {
      await mkdir(path);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      await reclaimLock(path);
      if (Date.now() >= deadline)
        throw Object.assign(
          new Error(
            tr(
              '另一个 LifeLog 任务正在{{value0}}；请稍后重试。无法确认归属的锁不会自动删除：.timeflow-local/{{value1}}',
              {
                value0: tr(name === 'sync.lock' ? '同步' : '写入'),
                value1: name,
              },
            ),
          ),
          { code: 3 },
        );
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }
  try {
    await writeFile(join(path, 'token'), token);
    await writeFile(join(path, 'pid'), String(process.pid));
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
  return async () => {
    const owner = await lockOwner(path);
    if (owner.pid === process.pid && owner.token === token)
      await rm(path, { recursive: true, force: true });
  };
}
async function lock(fn) {
  const release = await acquireLock('write.lock', 2000);
  try {
    await recover();
    return await fn();
  } finally {
    await release();
  }
}
async function save(workspace, meta) {
  validateWorkspace(workspace);
  const previous = (await exists(join(dir, 'manifest.json')))
    ? await scan()
    : {};
  // Refuse to overwrite a foreign or per-record workspace.
  fromFiles(previous);
  const files = toFiles(workspace);
  const tx = {
    // Both CLI and native recovery apply listed writes and explicit removals.
    // Retain the root pair required by older native journal validators.
    files: Object.fromEntries(
      Object.entries(files).filter(
        ([name, text]) =>
          name === 'manifest.json' ||
          name === 'preferences.json' ||
          previous[name] !== text,
      ),
    ),
    removed: Object.keys(previous).filter((p) => !(p in files)),
    meta: clone(meta),
  };
  compactRecovery(workspace, tx.meta);
  await atomicWorkspace(join(local, 'transaction.json'), JSON.stringify(tx));
  await recover();
}
function entryBy(w, id) {
  const matches = w.entries.filter((e) => e.id.startsWith(id || ''));
  if (matches.length !== 1) throw new Error('记录 ID 不存在或匹配不唯一');
  return matches[0];
}
function noteBy(w, id) {
  if (typeof id !== 'string' || !id) throw new Error('请指定随手记 ID');
  const matches = w.notes.filter((n) => n.id.startsWith(id));
  if (matches.length !== 1) throw new Error('随手记 ID 不存在或匹配不唯一');
  return matches[0];
}
async function noteInput() {
  if (flags.text !== undefined && flags.file !== undefined)
    throw new Error('--text 和 --file 只能使用一个');
  if (flags.file !== undefined) {
    if (typeof flags.file !== 'string')
      throw new Error('--file 需要文本文件路径');
    return await readFile(resolve(flags.file), 'utf8');
  }
  if (flags.text !== undefined) {
    if (typeof flags.text !== 'string') throw new Error('--text 需要文字内容');
    return flags.text;
  }
  return undefined;
}
function noteFilters() {
  return {
    date: flags.date && String(flags.date),
    search: flags.search && String(flags.search),
    deleted: !!flags.deleted,
  };
}
function taskBy(w, id) {
  if (typeof id !== 'string' || !id) throw new Error('请指定任务 ID');
  const matches = w.tasks.filter((t) => t.id.startsWith(id));
  if (matches.length !== 1) throw new Error('任务 ID 不存在或匹配不唯一');
  return matches[0];
}
function planBy(w, id) {
  if (typeof id !== 'string' || !id) throw new Error('请指定日程 ID');
  const exact = getPlan(w, id);
  if (exact) return exact;
  const matches = w.plans.filter((p) => p.id.startsWith(id));
  if (matches.length !== 1) throw new Error('日程 ID 不存在或匹配不唯一');
  return matches[0];
}
function habitBy(w, id) {
  const matches = (w.habits || []).filter(
    (h) => h.id === id || h.id.startsWith(String(id)),
  );
  if (matches.length !== 1) throw new Error(tr('习惯不存在'));
  return matches[0];
}
function habitGoalInput(h) {
  const g = h?.goals.at(-1);
  const frequency =
    flags.frequency ||
    (g?.period === 'week'
      ? g.daysPerWeek
        ? 'weekly-days'
        : 'weekly-total'
      : g?.weekdays.length < 7
        ? 'weekdays'
        : 'daily');
  if (!['daily', 'weekdays', 'weekly-days', 'weekly-total'].includes(frequency))
    throw new Error(tr('习惯目标或频率无效'));
  const bound = flags.bound ?? g?.bound ?? 'min';
  if (
    !['min', 'max', 'range'].includes(bound) ||
    (bound !== 'range' && flags.upper !== undefined)
  )
    throw new Error(tr('习惯目标或频率无效'));
  const rule = flags.match ?? g?.match?.by ?? 'direct';
  if (
    !['direct', 'category', 'tag'].includes(rule) ||
    (rule === 'direct' && flags['match-id'] !== undefined)
  )
    throw new Error(tr('习惯目标或频率无效'));
  return {
    ...(rule !== 'direct'
      ? {
          match: {
            by: rule,
            id: flags['match-id'] ?? (g?.match?.by === rule ? g.match.id : ''),
          },
        }
      : {}),
    ...(bound !== 'min' ? { bound } : {}),
    ...(bound === 'range' ? { upper: Number(flags.upper ?? g?.upper) } : {}),
    target: Number(flags.target ?? g?.target ?? 1),
    period: frequency.startsWith('weekly') ? 'week' : 'day',
    daysPerWeek:
      frequency === 'weekly-days'
        ? Number(flags.days ?? g?.daysPerWeek ?? 3)
        : null,
    weekdays:
      frequency === 'weekdays'
        ? flags.weekdays
          ? String(flags.weekdays).split(',').map(Number)
          : g?.weekdays || [1, 2, 3, 4, 5]
        : ALL_WEEKDAYS,
  };
}
function habitInput(w) {
  if (
    flags['goal-alert'] !== undefined &&
    !['on', 'off'].includes(flags['goal-alert'])
  )
    throw new Error(tr('习惯目标或频率无效'));
  return {
    ...(flags['goal-alert'] !== undefined
      ? { progressReminder: flags['goal-alert'] === 'on' }
      : {}),
    ...(flags.name !== undefined ? { name: String(flags.name) } : {}),
    ...(flags.notes !== undefined ? { notes: String(flags.notes) } : {}),
    ...(flags.color !== undefined ? { color: String(flags.color) } : {}),
    ...(flags.icon !== undefined ? { icon: String(flags.icon) } : {}),
    ...(flags.step !== undefined ? { step: Number(flags.step) } : {}),
    ...(flags.group !== undefined ? { timeOfDay: String(flags.group) } : {}),
    ...(flags.project !== undefined ? { projectId: projectReference(w) } : {}),
    ...(flags.category !== undefined ? { categoryId: categoryId(w) } : {}),
    ...(flags.tag !== undefined
      ? { tagIds: ensureTags(w, String(flags.tag).split(',')) }
      : {}),
    ...(flags.remind !== undefined
      ? {
          reminder:
            flags.remind === 'none'
              ? null
              : {
                  time: String(flags.remind),
                  mode: flags['fixed-zone'] ? 'fixed' : 'local',
                  timeZone: zone,
                },
        }
      : {}),
  };
}
function projectBy(w, id) {
  if (typeof id !== 'string' || !id) throw new Error('请指定长期任务 ID');
  const matches = w.projects.filter((p) => p.id === id || p.id.startsWith(id));
  if (matches.length !== 1) throw new Error('长期任务 ID 不存在或匹配不唯一');
  return matches[0];
}
function projectReference(w) {
  return flags.project === 'none' ? null : projectBy(w, flags.project).id;
}
function projectInput() {
  const budget = (value) => (value === 'none' ? null : Number(value));
  return {
    ...(flags.name !== undefined ? { name: String(flags.name) } : {}),
    ...(flags.notes !== undefined ? { notes: String(flags.notes) } : {}),
    ...(flags.color !== undefined ? { color: String(flags.color) } : {}),
    ...(flags.budget !== undefined
      ? { totalBudgetMinutes: budget(flags.budget) }
      : {}),
    ...(flags['weekly-budget'] !== undefined
      ? { defaultWeeklyBudgetMinutes: budget(flags['weekly-budget']) }
      : {}),
  };
}
function planInput(w, previous) {
  let schedule = previous?.schedule;
  if (flags.date !== undefined) {
    if (flags.from !== undefined || flags.to !== undefined)
      throw new Error('全天日期与具体时间不能同时指定');
    const first = String(flags.date),
      last = String(flags.through || flags.date);
    if (!validDate(first) || !validDate(last) || last < first)
      throw new Error('全天日期范围无效');
    const end = new Date(last + 'T12:00Z');
    end.setUTCDate(end.getUTCDate() + 1);
    schedule = {
      kind: 'all-day',
      startDate: first,
      endDate: end.toISOString().slice(0, 10),
    };
  } else if (flags.from !== undefined || flags.to !== undefined) {
    if (typeof flags.from !== 'string' || typeof flags.to !== 'string')
      throw new Error('请同时指定 --from 和 --to');
    schedule = {
      kind: 'timed',
      start: zonedInputToISO(flags.from, zone),
      end: zonedInputToISO(flags.to, zone),
      timeZone: zone,
    };
  } else if (flags.through !== undefined)
    throw new Error('--through 需要同时指定 --date');
  if (!schedule) throw new Error('日程需要 --from 与 --to，或 --date 全天日期');
  if (
    (!previous || canonical(previous.schedule) !== canonical(schedule)) &&
    !flags['allow-overlap'] &&
    planOverlaps(w, schedule, zone, previous?.id).length
  )
    throw new Error('与已有日程重叠，如需继续请加 --allow-overlap');
  return {
    schedule,
    ...(flags.remind !== undefined
      ? {
          reminder:
            flags.remind === 'none'
              ? null
              : { minutesBefore: Number(flags.remind), timeZone: zone },
        }
      : {}),
    ...(flags.title !== undefined ? { title: String(flags.title) } : {}),
    ...(flags.notes !== undefined ? { notes: String(flags.notes) } : {}),
    ...(flags.task !== undefined
      ? { taskId: flags.task === 'none' ? null : taskBy(w, flags.task).id }
      : {}),
    ...(flags.project !== undefined ? { projectId: projectReference(w) } : {}),
    ...(flags.category !== undefined ? { categoryId: categoryId(w) } : {}),
    ...(flags.tag !== undefined
      ? previous
        ? { tagIds: ensureTags(w, String(flags.tag).split(',')) }
        : { tags: String(flags.tag).split(',') }
      : {}),
  };
}
function taskInput(w, creating = false) {
  if (
    ['remind', 'remind-deadline', 'remind-at'].filter(
      (key) => flags[key] !== undefined,
    ).length > 1
  )
    throw new Error('一次只能选择一种待办提醒');
  const timing = (value, field) => {
    if (value === undefined) return {};
    if (String(value).includes('T')) {
      const at = inputTime(value);
      return {
        [field + 'Date']: dateKey(at, zone),
        [field + 'At']: { at, timeZone: zone },
      };
    }
    return {
      [field + 'Date']: value === 'none' ? null : String(value),
      [field + 'At']: null,
    };
  };
  return {
    ...(creating && flags.repeat && flags.repeat !== 'none'
      ? {
          repeat: {
            frequency: String(flags.repeat),
            until: flags.until ? String(flags.until) : null,
          },
          timeZone: zone,
        }
      : {}),
    ...(flags.title !== undefined ? { title: String(flags.title) } : {}),
    ...(flags.notes !== undefined ? { notes: String(flags.notes) } : {}),
    ...timing(flags.plan, 'planned'),
    ...timing(flags.deadline, 'deadline'),
    ...(flags['remind-at'] !== undefined
      ? {
          reminder: {
            basis: 'custom',
            at: inputTime(flags['remind-at']),
            timeZone: zone,
          },
        }
      : flags['remind-deadline'] !== undefined
        ? {
            reminder: {
              basis: 'deadline',
              minutesBefore: Number(flags['remind-deadline']),
            },
          }
        : flags.remind !== undefined
          ? {
              reminder:
                flags.remind === 'none'
                  ? null
                  : { basis: 'planned', minutesBefore: Number(flags.remind) },
            }
          : {}),
    ...(flags.estimate !== undefined
      ? {
          estimateMinutes:
            flags.estimate === 'none' ? null : Number(flags.estimate),
        }
      : {}),
    ...(flags.project !== undefined ? { projectId: projectReference(w) } : {}),
    ...(flags.category !== undefined ? { categoryId: categoryId(w) } : {}),
    ...(flags.tag !== undefined
      ? creating
        ? { tags: String(flags.tag).split(',') }
        : { tagIds: ensureTags(w, String(flags.tag).split(',')) }
      : {}),
  };
}
function record(w, input, deviceId, taskId = flags.task, planId = flags.plan) {
  const fields = {
    ...input,
    ...(flags.habit !== undefined
      ? { habitId: flags.habit === 'none' ? null : habitBy(w, flags.habit).id }
      : {}),
    ...(flags.text !== undefined ? { description: String(flags.text) } : {}),
    ...(flags.project !== undefined ? { projectId: projectReference(w) } : {}),
    ...(flags.category !== undefined ? { categoryId: categoryId(w) } : {}),
    ...(flags.tag !== undefined ? { tags: String(flags.tag).split(',') } : {}),
  };
  if (planId && planId !== 'none')
    return recordPlan(
      w,
      planBy(w, planId).id,
      {
        ...fields,
        ...(taskId
          ? { taskId: taskId === 'none' ? null : taskBy(w, taskId).id }
          : {}),
      },
      deviceId,
    );
  return taskId
    ? recordTask(w, taskBy(w, taskId).id, fields, deviceId)
    : addEntry(w, fields, deviceId);
}
function shortChoice(entry, at) {
  if (flags.keep && flags.discard)
    throw new Error(tr('只能选择保留或放弃其中一项'));
  const plan = planTimerStop(entry, Date.parse(at));
  if (plan.kind === 'invalid') throw new AppError('timer.reversed');
  if (plan.kind === 'short' && !flags.keep && !flags.discard)
    throw new Error(
      tr(
        '不足 1 分钟，计时仍在继续。用 --keep 保留实际时长，或用 --discard 放弃。',
      ),
    );
  if (plan.kind !== 'short') return;
  return flags.discard ? 'discard' : flags.keep ? 'keep' : undefined;
}
function beginTimer(w, m, create) {
  const at = now(),
    running = runningTimers(w.entries, m.deviceId).all;
  if (flags.switch && flags.parallel)
    throw new Error(tr('只能选择 --parallel 或 --switch ID'));
  if (running.length && !flags.switch && !flags.parallel)
    throw new Error(
      tr('已有计时，请使用 --parallel 并行或 --switch ID 切换。'),
    );
  const target = flags.switch ? entryBy(w, flags.switch) : undefined;
  if (target && (target.deletedAt || target.endedAt))
    throw new AppError('timer.stale');
  const id = uid();
  applyQuickAction(
    w,
    m,
    {
      id,
      workspaceId: w.manifest.workspaceId,
      kind: target ? 'switch' : 'start',
      stopId: target?.id,
      shortChoice: target ? shortChoice(target, at) : undefined,
      input: { startedAt: at, endedAt: null, timeZone: zone },
    },
    create,
  );
  return w.entries.find((e) => e.id === id);
}
function categoryId(w) {
  if (!flags.category || flags.category === 'none') return null;
  const c = w.categories.filter(
    (c) => c.id === flags.category || c.name === flags.category,
  );
  if (c.length !== 1) throw new Error('分类不存在或名称不唯一');
  return c[0].id;
}
function inputTime(value) {
  return zonedInputToISO(String(value), zone);
}
async function mutate(fn) {
  const apply = (w, meta, before) => {
    const result = fn(w, meta);
    if (pos[0] !== 'conflicts')
      for (const c of meta.conflicts || []) {
        if (c.collection === 'preferences') continue;
        if (
          canonical(before[c.collection].find((e) => e.id === c.entityId)) !==
          canonical(w[c.collection].find((e) => e.id === c.entityId))
        )
          throw new Error('该记录存在冲突，请先使用 conflicts resolve 处理');
      }
    return result;
  };
  return lock(async () => {
    const scope = commandScope(pos, flags);
    if (scope && flags.backup === undefined) {
      const saved = await incremental.mutate(scope, apply);
      if (saved) return saved.result;
    }
    const { workspace: w, meta } = await load();
    await exportBeforeChange(flags.backup, w, meta);
    const before = clone(w);
    const result = apply(w, meta, before);
    meta.revision++;
    if (workspaceFingerprint(before) !== workspaceFingerprint(w))
      meta.localRevision = (meta.localRevision || 0) + 1;
    await save(w, meta);
    return result;
  });
}
function git(cache, args, options = {}) {
  const r = spawnSync('git', ['--git-dir=' + cache, ...args], {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
    ...options,
  });
  if (r.error) throw r.error;
  if (r.status !== 0)
    throw new Error((r.stderr || r.stdout || 'Git 命令失败').trim());
  return r.stdout.trimEnd();
}
function remoteKey(remote) {
  const github = githubRemote(remote);
  return github
    ? `${github.provider}:${github.owner.toLowerCase()}/${github.repo.toLowerCase()}:${github.branch}`
    : localRepositoryKey(remote);
}
function requireConfirmedFlight(meta) {
  if (meta.flight && !meta.recoveryPending)
    throw new Error(
      '桌面端有尚未确认的仓库提交，请先打开桌面 App 完成同步确认，再使用 CLI 同步或更换仓库',
    );
}
async function inspectCache(command) {
  if (command !== 'status' && command !== 'clear')
    throw new AppError('cache.usage');
  const release = await acquireLock('sync.lock', 200);
  try {
    await recoverGitCache(local, git);
    const cache = join(local, 'repository.git');
    await checkWorkspacePath(cache, true);
    return await lock(async () => {
      const { workspace, meta } = await load();
      const businessBytes = Object.values(toFiles(workspace)).reduce(
        (sum, body) => sum + Buffer.byteLength(body),
        0,
      );
      const backupBytes = await storageBytes(join(local, 'backups'));
      let result;
      if (command === 'clear') {
        if (meta.flight || meta.historyRemaining || meta.syncOwner)
          throw new AppError('cache.unconfirmed');
        result = await compactGitCache(local, meta.baselineHead, git);
      }
      return {
        businessBytes,
        backupBytes,
        gitCacheBytes: await storageBytes(cache),
        budgetBytes: await cacheThreshold(cache),
        ...(result
          ? { reclaimedBytes: result.reclaimed, verified: result.verified }
          : {}),
      };
    });
  } finally {
    await release();
  }
}
async function sync() {
  const release = await acquireLock('sync.lock', 200);
  try {
    await recoverGitCache(local, git);
    await checkWorkspacePath(join(local, 'repository.git'), true);
    const result = await syncLocked();
    try {
      if (result.commit) await maintainGitCache(local, result.commit, git);
    } catch {
      // Maintenance cannot turn a confirmed commit into an unknown result.
      await recoverGitCache(local, git).catch(() => {});
      result.cacheMaintenance = 'deferred';
    }
    return result;
  } finally {
    await release();
  }
}
async function syncLocked() {
  let captured = await lock(load),
    meta = captured.meta;
  requireConfirmedFlight(meta);
  if (
    meta.historyProgress &&
    meta.historyProgress.key !== remoteKey(meta.remote)
  )
    throw new AppError('storage.incomplete');
  if (!meta.remote) throw new Error('请先配置 remote set');
  const selectedRemote = JSON.stringify(meta.remote);
  const connectionRevision = meta.connectionRevision || 0;
  const movingRepository = meta.linkedRemoteKey
    ? meta.linkedRemoteKey !== remoteKey(meta.remote)
    : !!meta.linkedRemote && meta.linkedRemote !== selectedRemote;
  if (movingRepository && !flags['merge-workspace'])
    throw new Error(
      '已更换数据仓库，请确认后运行 sync --merge-workspace，可加 --backup FILE.zip',
    );
  if (meta.conflicts?.length)
    throw Object.assign(new Error('请先使用 conflicts resolve 处理冲突'), {
      code: 6,
    });
  const guard = (current) => {
    if (
      current.workspace.manifest.workspaceId !==
        captured.workspace.manifest.workspaceId ||
      JSON.stringify(current.meta.remote) !== selectedRemote ||
      (current.meta.connectionRevision || 0) !== connectionRevision
    )
      throw new Error(
        '工作区或仓库连接在同步期间变化，已停止应用旧结果；重新连接后再同步',
      );
  };
  const cache = join(local, 'repository.git');
  if (!(await exists(cache))) {
    const r = spawnSync('git', ['init', '--bare', cache], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
  }
  {
    const branch = meta.remote.branch;
    const r = spawnSync('git', ['check-ref-format', 'refs/heads/' + branch], {
      encoding: 'utf8',
    });
    if (r.status !== 0) throw new Error('无效分支名称');
    git(cache, ['config', 'remote.origin.url', meta.remote.url]);
    let protectedRevision;
    async function protectJoin(current) {
      if (flags.backup === undefined) return;
      const rev = current.meta.localRevision ?? 0;
      if (protectedRevision !== undefined) {
        if (rev !== protectedRevision) throw new AppError('backup.staleReview');
        return;
      }
      await exportBeforeChange(flags.backup, current.workspace, current.meta);
      protectedRevision = rev;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const advertised = git(cache, [
        'ls-remote',
        '--heads',
        'origin',
        'refs/heads/' + branch,
      ]);
      let head = advertised.split(/\s/)[0] || null;
      if (head && !hasTree(cache, head)) {
        git(cache, [
          'fetch',
          '--depth=1',
          '--no-tags',
          'origin',
          'refs/heads/' + branch,
        ]);
        head = git(cache, ['rev-parse', 'FETCH_HEAD']);
      }
      const remote = remoteSnapshot(
        cache,
        head,
        git,
        movingRepository || meta.recoveryPending ? null : meta,
      );
      if (
        meta.recoveryPending &&
        remote &&
        remote.manifest.workspaceId !== captured.workspace.manifest.workspaceId
      ) {
        if (!flags['merge-workspace']) throw new AppError('backup.unverified');
        captured = await lock(async () => {
          const current = await load();
          guard(current);
          await protectJoin(current);
          current.meta.baseline = null;
          current.meta.baselineHead = null;
          current.meta.flight = null;
          delete current.meta.recoveryPending;
          current.meta.revision++;
          await save(current.workspace, current.meta);
          return current;
        });
        meta = captured.meta;
      }
      if (meta.recoveryPending) {
        const apply = verifyRestoredRepository(
          cache,
          git,
          remoteKey(meta.remote),
          head,
          remote,
          captured,
        );
        captured = await lock(async () => {
          const current = await load();
          guard(current);
          const verified = apply(current);
          await save(verified.workspace, verified.meta);
          return verified;
        });
        meta = captured.meta;
        if (meta.conflicts.length)
          throw new AppError('sync.conflicts', {
            count: meta.conflicts.length,
          });
      }
      if (
        meta.historyRemaining &&
        (!remote ||
          (meta.historyProgress?.ready &&
            remote.manifest.workspaceId !== meta.linkedWorkspaceId))
      )
        throw new AppError('storage.incomplete');
      if (!remote && meta.baseline)
        throw new Error('远端清单被删除，请恢复文件后再同步');
      if (
        remote &&
        (remote.manifest.workspaceId !==
          captured.workspace.manifest.workspaceId ||
          (movingRepository && attempt === 0))
      ) {
        captured = await lock(async () => {
          const current = await load();
          guard(current);
          if (
            (current.meta.linkedWorkspaceId || current.meta.baseline) &&
            !flags['merge-workspace']
          )
            throw new Error(
              '已连接的仓库工作区发生变化，请确认后运行 sync --merge-workspace',
            );
          if (
            hasUserData(remote) &&
            hasUserData(current.workspace) &&
            !flags['merge-workspace']
          )
            throw new AppError('sync.mergeReview');
          await protectJoin(current);
          const joined = joinWorkspace(current.workspace, remote);
          current.meta.baseline = clone(remote);
          delete current.meta.historyRemaining;
          delete current.meta.historyProgress;
          current.meta.baselineHead = head;
          current.meta.linkedWorkspaceId = remote.manifest.workspaceId;
          current.meta.linkedRemote = selectedRemote;
          current.meta.linkedRemoteKey = remoteKey(current.meta.remote);
          current.meta.conflicts = combineConflicts(
            current.meta.conflicts || [],
            joined.conflicts,
          );
          current.meta.revision++;
          await save(joined.workspace, current.meta);
          return { workspace: joined.workspace, meta: current.meta };
        });
        meta = captured.meta;
        if (meta.conflicts.length)
          throw Object.assign(
            new Error('已合并工作区，有冲突需运行 conflicts list 处理'),
            { code: 6 },
          );
      }
      const merged = remote
        ? mergeWorkspaces(meta.baseline, captured.workspace, remote)
        : { workspace: captured.workspace, conflicts: [] };
      if (merged.conflicts.length) {
        await lock(async () => {
          const current = await load();
          guard(current);
          const additional = mergeWorkspaces(
            captured.workspace,
            current.workspace,
            merged.workspace,
          );
          current.meta.conflicts = combineConflicts(
            current.meta.conflicts || [],
            merged.conflicts,
            additional.conflicts,
          );
          current.meta.baseline = remote;
          delete current.meta.historyRemaining;
          delete current.meta.historyProgress;
          current.meta.baselineHead = head;
          current.meta.revision++;
          await save(additional.workspace, current.meta);
        });
        throw Object.assign(
          new Error('同步发现冲突，双方已保存；请运行 conflicts list'),
          { code: 6 },
        );
      }
      const previous = remote ? toFiles(remote) : {},
        files = toFiles(merged.workspace);
      let commit = head;
      if (canonical(previous) !== canonical(files)) {
        const index = join(local, 'sync-index-' + uid());
        const env = {
          ...process.env,
          GIT_INDEX_FILE: index,
          GIT_AUTHOR_NAME: 'LifeLog',
          GIT_AUTHOR_EMAIL: 'timeflow@local.invalid',
          GIT_COMMITTER_NAME: 'LifeLog',
          GIT_COMMITTER_EMAIL: 'timeflow@local.invalid',
        };
        try {
          git(cache, head ? ['read-tree', head] : ['read-tree', '--empty'], {
            env,
          });
          // This index belongs to a bare cache. --index-info accepts both
          // additions and removals without consulting a working directory.
          const changes = [];
          for (const [path, text] of Object.entries(files)) {
            if (previous[path] === text) continue;
            const sha = git(cache, ['hash-object', '-w', '--stdin'], {
              input: text,
            });
            changes.push('100644 ' + sha + '\t' + path + '\0');
          }
          for (const path of Object.keys(previous))
            if (!Object.hasOwn(files, path))
              changes.push('0 ' + '0'.repeat(head.length) + '\t' + path + '\0');
          if (changes.length)
            git(cache, ['update-index', '-z', '--index-info'], {
              env,
              input: changes.join(''),
            });
          const tree = git(cache, ['write-tree'], { env });
          commit = git(
            cache,
            [
              'commit-tree',
              tree,
              ...(head ? ['-p', head] : []),
              '-m',
              'LifeLog · 同步时间记录',
            ],
            { env },
          );
          try {
            git(cache, ['push', 'origin', commit + ':refs/heads/' + branch]);
          } catch (error) {
            if (
              attempt < 2 &&
              /rejected|fetch first|non-fast-forward/.test(error.message)
            )
              continue;
            throw error;
          }
        } finally {
          await rm(index, { force: true });
        }
      }
      await lock(async () => {
        const current = await load();
        guard(current);
        const integrated = mergeWorkspaces(
          captured.workspace,
          current.workspace,
          merged.workspace,
        );
        current.meta.baseline = clone(merged.workspace);
        delete current.meta.historyRemaining;
        delete current.meta.historyProgress;
        current.meta.baselineHead = commit;
        current.meta.linkedWorkspaceId = merged.workspace.manifest.workspaceId;
        current.meta.linkedRemote = selectedRemote;
        current.meta.linkedRemoteKey = remoteKey(current.meta.remote);
        current.meta.conflicts = combineConflicts(
          current.meta.conflicts || [],
          integrated.conflicts,
        );
        current.meta.lastSyncedAt = now();
        current.meta.autoBlocked = null;
        current.meta.autoBlockedError = null;
        current.meta.autoFailures = 0;
        current.meta.nextAutoAttemptAt = 0;
        current.meta.revision++;
        await save(integrated.workspace, current.meta);
      });
      return { status: 'synced', commit, repository: meta.remote.url };
    }
    throw new Error('远端持续变化，请稍后重试');
  }
}
async function run() {
  if (pos[0] === 'agent') {
    const result = await agentCommand({
      args: pos.slice(1),
      flags,
      locale: cliLocale,
      initialized: async () =>
        (await statIfPresent(statePath)) ||
        (await statIfPresent(join(local, 'transaction.json'))),
      preferences: async () =>
        JSON.parse(await readWorkspaceText(join(dir, 'preferences.json'))),
      lock,
      store: incremental,
    });
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
    return;
  }
  checkOptions(pos, flags, duplicateOption);
  if (!['auto', 'zh-CN', 'en'].includes(requestedLanguage))
    throw new Error(tr('显示语言必须是 auto、zh-CN 或 en'));
  const [cmd, sub, arg] = pos;
  if (!cmd || cmd === 'help' || flags.help) {
    out(cliLocale === 'en' ? HELP_EN : HELP);
    process.exit(0);
  }
  if (cmd === 'migrate-paths') {
    out(
      await migratePaths(flags, {
        git,
        local,
        statePath,
        dir,
        remoteKey,
        scan,
        lock,
        acquireLock,
        recover,
        atomicWorkspace,
        readWorkspaceText,
      }),
    );
  } else if (cmd === 'init') {
    await lock(async () => {
      if (await exists(join(dir, 'manifest.json')))
        throw new Error('目录已有工作区，不会覆盖');
      const ignore = join(dir, '.gitignore');
      const current = (await readWorkspaceText(ignore)) || '';
      await save(createWorkspace(), {
        version: 1,
        deviceId: uid(),
        revision: 0,
        localRevision: 0,
        baseline: null,
        baselineHead: null,
        conflicts: [],
        remote: null,
        flight: null,
        lastSyncedAt: null,
      });
      if (!current.includes('.timeflow-local/'))
        await atomicWorkspace(
          ignore,
          current + '\n.timeflow-local/\n*.tmp-*\n',
        );
    });
    out({ status: 'initialized', path: dir });
  } else if (cmd === 'search') {
    const query = pos.slice(1).join(' ').trim();
    if (!query) throw new Error(tr('请输入搜索关键词'));
    const kind = flags.type;
    if (
      kind &&
      !['entry', 'task', 'plan', 'note', 'project', 'habit'].includes(kind)
    )
      throw new Error(tr('搜索类型必须是 entry、task、plan、note 或 project'));
    const limit = flags.limit === undefined ? 50 : Number(flags.limit);
    const offset = flags.offset === undefined ? 0 : Number(flags.offset);
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 1000 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new Error(tr('搜索数量须为 1 至 1000，偏移量须为非负整数'));
    const { workspace, meta } = await lock(load);
    const result = searchWorkspace(
      buildSearchIndex(workspace, meta.conflicts),
      query,
      { kind, includeDeleted: !!flags.deleted, limit, offset },
    );
    const labels = {
      entry: tr('时间记录'),
      task: tr('待办任务'),
      plan: tr('日程'),
      note: tr('每日随手记'),
      project: tr('长期任务'),
      habit: tr('习惯'),
    };
    out(
      flags.json
        ? result
        : [
            tr('找到 {{count}} 项结果', { count: result.total }),
            ...result.items.map(
              (item) =>
                `${labels[item.kind]} · ${item.id}${item.deleted ? ' · ' + tr('回收站') : ''}${item.conflict ? ' · ' + tr('存在同步冲突') : ''}\n  ${searchSnippet(item.title || item.text, query, 100).replace(/\s+/g, ' ')}`,
            ),
          ].join('\n'),
    );
  } else if (cmd === 'habit') {
    const date = String(flags.date || dateKey(Date.now(), zone));
    if (sub === 'add')
      out(
        await mutate((w, m) =>
          addHabit(
            w,
            {
              ...habitInput(w),
              name: arg || '',
              kind: String(flags.kind || 'check'),
              unit: String(flags.unit || 'times'),
              startDate: date,
              goal: habitGoalInput(),
            },
            m.deviceId,
          ),
        ),
      );
    else if (
      [
        'check',
        'skip',
        'set',
        'start',
        'edit',
        'pause',
        'resume',
        'archive',
        'unarchive',
      ].includes(sub)
    )
      out(
        await mutate((w, m) => {
          const h = habitBy(w, arg);
          assertHabitEditable(w, h.id, m.conflicts || []);
          if (sub === 'start')
            return beginTimer(w, m, (ws, at) =>
              startHabit(ws, h.id, m.deviceId, zone, at),
            );
          if (sub === 'edit')
            return updateHabit(
              w,
              h.id,
              habitInput(w),
              [
                'target',
                'frequency',
                'days',
                'weekdays',
                'match',
                'match-id',
                'bound',
                'upper',
              ].some((k) => flags[k] !== undefined)
                ? habitGoalInput(h)
                : undefined,
              date,
            );
          if (sub === 'pause' || sub === 'resume')
            return pauseHabit(w, h.id, date, sub === 'pause');
          if (sub === 'archive' || sub === 'unarchive') {
            pauseHabit(w, h.id, date, sub === 'archive');
            return updateHabit(w, h.id, {
              archivedAt: sub === 'archive' ? now() : null,
            });
          }
          if (sub === 'set')
            return setHabitTotal(
              w,
              h.id,
              date,
              zone,
              Number(flags.amount),
              m.deviceId,
              habitDayVersion(w, h.id, date),
              flags.note === undefined ? undefined : String(flags.note),
            );
          return addHabitLog(
            w,
            h.id,
            {
              date,
              timeZone: zone,
              status: sub === 'skip' ? 'skipped' : 'progress',
              amount:
                flags.amount === undefined ? undefined : Number(flags.amount),
              note: String(flags.note || ''),
            },
            m.deviceId,
          );
        }),
      );
    else if (sub === 'uncheck')
      out(
        await mutate((w, m) => {
          const logs = w.habitLogs.filter(
            (l) => l.id === arg || l.id.startsWith(String(arg)),
          );
          if (logs.length !== 1) throw new Error(tr('习惯打卡记录不存在'));
          assertHabitEditable(w, logs[0].habitId, m.conflicts || []);
          return removeHabitLog(w, logs[0].id);
        }),
      );
    else if (['list', 'show', 'report'].includes(sub)) {
      const { workspace: w, meta } = await lock(load);
      if (sub === 'list') out(w.habits.filter((h) => !h.deletedAt));
      else if (sub === 'show') out(habitBy(w, arg));
      else {
        const today = dateKey(Date.now(), zone),
          from = String(flags.from || shiftDate(today, -27)),
          to = String(flags.to || today);
        const index = habitIndex(
          w,
          habitWeek(from),
          shiftDate(habitWeek(to), 6),
          meta.conflicts || [],
        );
        const selected = arg
          ? [habitBy(w, arg)]
          : w.habits.filter((h) => !h.deletedAt);
        if (flags.format === 'csv')
          process.stdout.write(
            habitsCsv(
              { ...w, habits: selected },
              from,
              to,
              meta.conflicts || [],
            ),
          );
        else
          out(
            selected.map((h) => ({
              habit: h,
              ...habitStatistics(h, from, to, index, today),
              current: habitPeriod(h, to, index),
              conflict: index.blocked.has(h.id),
            })),
          );
      }
    } else throw new Error('Unknown habit command; run timeflow help');
  } else if (cmd === 'project') {
    if (sub === 'add') {
      if (!arg) throw new Error('请填写长期任务名称');
      out(
        await mutate((w, m) =>
          addProject(w, { name: arg, ...projectInput() }, m.deviceId),
        ),
      );
    } else if (
      [
        'edit',
        'done',
        'reopen',
        'archive',
        'unarchive',
        'delete',
        'restore',
      ].includes(sub)
    ) {
      out(
        await mutate((w) =>
          updateProject(
            w,
            projectBy(w, arg).id,
            sub === 'edit'
              ? projectInput()
              : sub === 'done' || sub === 'reopen'
                ? { completedAt: sub === 'done' ? now() : null }
                : sub === 'archive' || sub === 'unarchive'
                  ? { archivedAt: sub === 'archive' ? now() : null }
                  : { deletedAt: sub === 'delete' ? now() : null },
          ),
        ),
      );
    } else if (sub === 'budget') {
      if (typeof flags.week !== 'string' || flags.minutes === undefined)
        throw new Error('请指定 --week 日期和 --minutes 分钟或 none');
      out(
        await mutate((w, m) =>
          setProjectBudget(
            w,
            projectBy(w, arg).id,
            flags.week,
            flags.minutes === 'none' ? null : Number(flags.minutes),
            m.deviceId,
          ),
        ),
      );
    } else if (sub === 'list' || sub === 'show' || sub === 'report') {
      const { workspace: w, meta } = await lock(load);
      if (sub === 'list')
        out(
          w.projects.filter((p) =>
            flags.deleted ? !!p.deletedAt : !p.deletedAt,
          ),
        );
      else if (sub === 'show') out(projectBy(w, arg));
      else {
        const range = periodRange(flags.month ? 'month' : 'week', zone);
        // Budgets cover full calendar weeks; periodRange is a to-date helper.
        if (flags.month) {
          const end = new Date(range.from + 'T12:00Z');
          end.setUTCMonth(end.getUTCMonth() + 1);
          end.setUTCDate(0);
          range.to = end.toISOString().slice(0, 10);
        } else range.to = shiftDate(range.from, 6);
        const result = projectReport(
          w,
          String(flags.from || range.from),
          String(flags.to || range.to),
          zone,
          Date.now(),
          meta.conflicts || [],
        );
        if (arg)
          result.rows = result.rows.filter(
            (r) => r.project?.id === projectBy(w, arg).id,
          );
        if (arg)
          result.total = {
            actualMs: result.rows[0].actualMs,
            plannedMs: result.rows[0].plannedMs,
            runningMs: result.rows[0].runningMs,
            completedInPeriod: result.rows[0].completedInPeriod,
            overdueTasks: result.rows[0].overdueTasks,
          };
        if (flags.format === 'csv')
          process.stdout.write(projectReportCsv(result));
        else out(result);
      }
    } else throw new Error('未知长期任务命令，请运行 timeflow help');
  } else if (cmd === 'note') {
    if (sub === 'add') {
      const text = await noteInput();
      if (text === undefined) throw new Error('需要 --text 或 --file');
      out(
        await mutate((w, m) =>
          addNote(
            w,
            String(flags.date || dateKey(Date.now(), zone)),
            text,
            m.deviceId,
          ),
        ),
      );
    } else if (sub === 'edit' || sub === 'delete' || sub === 'restore') {
      const text = sub === 'edit' ? await noteInput() : undefined;
      if (sub === 'edit' && text === undefined && flags.date === undefined)
        throw new Error('需要 --text、--file 或 --date');
      out(
        await mutate((w) => {
          const n = noteBy(w, arg);
          if (n.deletedAt && sub !== 'restore')
            throw new Error('请先恢复已删除的随手记');
          return updateNote(
            w,
            n.id,
            sub === 'edit'
              ? {
                  ...(text !== undefined ? { text } : {}),
                  ...(flags.date !== undefined
                    ? { date: String(flags.date) }
                    : {}),
                }
              : { deletedAt: sub === 'delete' ? now() : null },
          );
        }),
      );
    } else if (sub === 'list' || sub === 'show' || sub === 'export') {
      const { workspace: w } = await lock(load);
      if (sub === 'show') out(noteBy(w, arg));
      else {
        const notes = listNotes(w, noteFilters());
        if (sub === 'export') {
          if (typeof flags.output !== 'string')
            throw new Error('需要 --output 文本文件路径');
          await writeFile(resolve(flags.output), notesText(notes), 'utf8');
          out({
            status: 'exported',
            notes: notes.length,
            output: resolve(flags.output),
          });
        } else out(notes);
      }
    } else throw new Error('未知随手记命令，请运行 timeflow help');
  } else if (cmd === 'plan') {
    if (sub === 'add') {
      if (!arg) throw new Error('请输入日程标题');
      out(
        await mutate((w, m) => {
          const p = addPlan(w, { title: arg, ...planInput(w) }, m.deviceId);
          if (!flags.repeat || flags.repeat === 'none') return p;
          const series = createSeries(w, p, {
            frequency: String(flags.repeat),
            until: flags.until ? String(flags.until) : null,
          });
          w.plans = w.plans.filter((v) => v.id !== p.id);
          return series;
        }),
      );
    } else if (['done', 'skip', 'reopen'].includes(sub)) {
      if (flags.scope && flags.scope !== 'this')
        throw new Error('完成或跳过只适用于这一次');
      out(
        await mutate((w) =>
          setPlanOutcome(
            w,
            planBy(w, arg).id,
            sub === 'done' ? 'completed' : sub === 'skip' ? 'skipped' : null,
          ),
        ),
      );
    } else if (['edit', 'delete', 'restore'].includes(sub)) {
      out(
        await mutate((w) => {
          const p = planBy(w, arg);
          if (p.deletedAt && sub !== 'restore')
            throw new Error('请先恢复已取消日程');
          const scope = String(flags.scope || 'this');
          if (!['this', 'future', 'all'].includes(scope))
            throw new Error('范围应为 this、future 或 all');
          const series = w.planSeries.find(
            (s) => s.id === p.occurrence?.seriesId,
          );
          const rule =
            flags.repeat || flags.until !== undefined
              ? {
                  frequency: String(
                    flags.repeat || series?.recurrence.frequency,
                  ),
                  until:
                    flags.until === 'none'
                      ? null
                      : String(flags.until || series?.recurrence.until || '') ||
                        null,
                }
              : undefined;
          if (
            rule &&
            (!series ||
              scope === 'this' ||
              !Object.hasOwn(recurrenceNames, rule.frequency))
          )
            throw new Error(
              '修改重复规则需指定重复日程、--scope all 或 future 及有效频率',
            );
          return editOccurrence(
            w,
            p.id,
            sub === 'edit'
              ? planInput(w, p)
              : { deletedAt: sub === 'delete' ? now() : null },
            scope,
            rule,
          );
        }),
      );
    } else if (sub === 'start') {
      out(
        await mutate((w, m) =>
          beginTimer(w, m, (ws, at) =>
            record(
              ws,
              { startedAt: at, endedAt: null, timeZone: zone, source: 'timer' },
              m.deviceId,
              flags.task,
              arg,
            ),
          ),
        ),
      );
    } else if (sub === 'review' || sub === 'reminders') {
      const { workspace: w, meta } = await lock(load);
      if (sub === 'reminders')
        out(reminderItems(w, Date.now(), zone, meta.conflicts || []));
      else {
        const range = periodRange('week', zone);
        const review = planReview(
          w,
          String(flags.from || range.from),
          String(flags.to || range.to),
          zone,
          Date.now(),
          meta.conflicts || [],
        );
        if (flags.format === 'csv') process.stdout.write(reviewCsv(review));
        else out(review);
      }
    } else if (sub === 'list' || sub === 'show' || sub === 'report') {
      const { workspace: w, meta } = await lock(load);
      if (sub === 'list')
        out(
          planList(
            w,
            {
              from: flags.from && String(flags.from),
              to: flags.to && String(flags.to),
              deleted: !!flags.deleted,
              search: flags.search && String(flags.search),
            },
            zone,
          ),
        );
      else {
        const p = planBy(w, arg);
        out({
          plan: p,
          ...planStats(
            w,
            p.id,
            Date.now(),
            (meta.conflicts || [])
              .filter((c) => c.collection === 'entries')
              .map((c) => c.entityId),
          ),
        });
      }
    } else throw new Error('未知日程命令，请运行 timeflow help');
  } else if (cmd === 'task') {
    if (sub === 'arrange') {
      out(
        await mutate((w, m) => {
          const task = taskBy(w, arg);
          return arrangeTask(
            w,
            task.id,
            {
              title: task.title,
              categoryId: task.categoryId,
              notes: task.notes,
              tags: task.tagIds.map(
                (id) => w.tags.find((t) => t.id === id).name,
              ),
              ...planInput(w),
            },
            m.deviceId,
          );
        }),
      );
    } else if (sub === 'add') {
      if (!arg) throw new Error('请输入任务标题');
      out(
        await mutate((w, m) =>
          addTask(w, { title: arg, ...taskInput(w, true) }, m.deviceId),
        ),
      );
    } else if (['edit', 'done', 'reopen', 'delete', 'restore'].includes(sub)) {
      out(
        await mutate((w) => {
          const task = taskBy(w, arg);
          if (task.deletedAt && sub !== 'restore')
            throw new Error('请先恢复已删除任务');
          if (sub === 'done') return completeTask(w, task.id);
          if (
            sub === 'edit' &&
            (flags.repeat !== undefined || flags.until !== undefined)
          ) {
            updateTask(w, task.id, {
              ...taskInput(w),
              ...(flags.repeat === 'none' ? { recurrence: null } : {}),
            });
            return setTaskRepeat(
              w,
              task.id,
              flags.repeat === 'none'
                ? null
                : {
                    frequency: String(
                      flags.repeat || task.recurrence?.frequency || '',
                    ),
                    until:
                      flags.until === 'none'
                        ? null
                        : String(flags.until || task.recurrence?.until || '') ||
                          null,
                  },
              zone,
            );
          }
          return updateTask(
            w,
            task.id,
            sub === 'edit'
              ? taskInput(w)
              : sub === 'done'
                ? { completedAt: now() }
                : sub === 'reopen'
                  ? { completedAt: null }
                  : { deletedAt: sub === 'delete' ? now() : null },
          );
        }),
      );
    } else if (sub === 'start') {
      if (!arg) throw new Error('请指定任务 ID');
      out(
        await mutate((w, m) =>
          beginTimer(w, m, (ws, at) =>
            record(
              ws,
              { startedAt: at, endedAt: null, timeZone: zone, source: 'timer' },
              m.deviceId,
              arg,
            ),
          ),
        ),
      );
    } else if (sub === 'list') {
      const { workspace: w, meta } = await lock(load);
      const view = String(flags.view || 'all');
      if (
        !['today', 'inbox', 'upcoming', 'all', 'completed', 'deleted'].includes(
          view,
        )
      )
        throw new Error('未知任务视图');
      const excluded = (meta.conflicts || [])
        .filter((c) => c.collection === 'entries')
        .map((c) => c.entityId);
      const byTask = effortIndex(w.entries, 'taskId', excluded);
      out(
        taskList(w, view, dateKey(Date.now(), zone), {
          zone,
          search: flags.search && String(flags.search),
          categoryId: flags.category ? categoryId(w) || 'none' : undefined,
        }).map((task) => {
          const {
            entries: _entries,
            running,
            ...stats
          } = taskStats(w, task.id, Date.now(), excluded, byTask);
          return { ...task, ...stats, runningCount: running.length };
        }),
      );
    } else if (sub === 'show' || sub === 'report') {
      const { workspace: w, meta } = await lock(load);
      const task = taskBy(w, arg),
        excluded = (meta.conflicts || [])
          .filter((c) => c.collection === 'entries')
          .map((c) => c.entityId);
      out({ task, ...taskStats(w, task.id, Date.now(), excluded) });
    } else throw new Error('未知任务命令，请运行 timeflow help');
  } else if (cmd === 'repeat')
    out(
      await mutate((w, m) =>
        beginTimer(w, m, (ws, at) => {
          const source = entryBy(w, sub);
          return repeatEntry(
            { ...ws, entries: [source] },
            source.id,
            m.deviceId,
            zone,
            at,
            m.conflicts,
          );
        }),
      ),
    );
  else if (['split', 'merge', 'bulk-edit'].includes(cmd)) {
    const run = (w, m) => {
      const ids = String(sub || '')
        .split(',')
        .map((id) => entryBy(w, id).id);
      const request =
        cmd === 'split'
          ? {
              kind: 'split',
              ids,
              at: inputTime(flags.at || ''),
              timeZone: zone,
            }
          : cmd === 'merge'
            ? { kind: 'merge', ids }
            : {
                kind: 'bulk',
                ids,
                ...(flags.category !== undefined
                  ? { categoryId: categoryId(w) }
                  : {}),
                ...(flags['tag-mode'] !== undefined
                  ? {
                      tags: {
                        mode: String(flags['tag-mode']),
                        names: String(flags.tags || '').split(','),
                      },
                    }
                  : {}),
              };
      if (flags.apply) return organizeEntries(w, m, request);
      return {
        preview: true,
        ...entryEditPreview(w, request, m.conflicts),
        request,
        requiresClientUpgrade:
          request.kind !== 'bulk' &&
          !w.manifest.requiredFeatures.includes('entry-organization-v1'),
      };
    };
    if (flags.apply) out(await mutate(run));
    else {
      const { workspace, meta } = await lock(() =>
        selected(commandScope(pos, flags)),
      );
      out(run(workspace, meta));
    }
  } else if (cmd === 'undo-entry-edit')
    out(
      await mutate((w, m) => {
        undoEntryEdit(w, m);
        return { undone: true };
      }),
    );
  else if (cmd === 'start')
    out(
      await mutate((w, m) =>
        beginTimer(w, m, (ws, at) =>
          record(
            ws,
            { startedAt: at, endedAt: null, timeZone: zone, source: 'timer' },
            m.deviceId,
          ),
        ),
      ),
    );
  else if (cmd === 'stop')
    out(
      await mutate((w, m) => {
        const running = runningTimers(w.entries, m.deviceId).all;
        if (!flags.id && running.length > 1)
          throw new Error(tr('正在进行多项计时，请用 --id 选择要结束的记录。'));
        const e = flags.id ? entryBy(w, flags.id) : running[0];
        if (!e) throw new Error('本机没有正在计时的记录，请用 --id 指定');
        if (e.endedAt || e.deletedAt) throw new Error('记录已结束或已删除');
        const at = now(),
          choice = shortChoice(e, at);
        if (choice === 'discard')
          return updateEntry(w, e.id, { deletedAt: at });
        applyQuickAction(w, m, {
          id: uid(),
          workspaceId: w.manifest.workspaceId,
          kind: 'stop',
          entryId: e.id,
          at,
          timeZone: zone,
          shortChoice: choice,
        });
        return flags.text !== undefined
          ? updateEntry(w, e.id, { description: String(flags.text) })
          : entryBy(w, e.id);
      }),
    );
  else if (cmd === 'add')
    out(
      await mutate((w, m) => {
        if (!flags.from || !flags.to) throw new Error('需要 --from 和 --to');
        return record(
          w,
          {
            startedAt: inputTime(flags.from),
            endedAt: inputTime(flags.to),
            timeZone: zone,
          },
          m.deviceId,
        );
      }),
    );
  else if (cmd === 'edit')
    out(
      await mutate((w) => {
        const e = entryBy(w, sub);
        return updateEntry(w, e.id, {
          ...(flags.habit !== undefined
            ? {
                habitId:
                  flags.habit === 'none' ? null : habitBy(w, flags.habit).id,
              }
            : {}),
          ...(flags.task !== undefined
            ? {
                taskId: flags.task === 'none' ? null : taskBy(w, flags.task).id,
              }
            : {}),
          ...(flags.text !== undefined
            ? { description: String(flags.text) }
            : {}),
          ...(flags.plan !== undefined
            ? {
                planId: flags.plan === 'none' ? null : planBy(w, flags.plan).id,
              }
            : {}),
          ...(flags.from
            ? { startedAt: inputTime(flags.from), startTimeZone: zone }
            : {}),
          ...(flags.to
            ? { endedAt: inputTime(flags.to), endTimeZone: zone }
            : {}),
          ...(flags.project !== undefined
            ? { projectId: projectReference(w) }
            : {}),
          ...(flags.category ? { categoryId: categoryId(w) } : {}),
          ...(flags.tag
            ? { tagIds: ensureTags(w, String(flags.tag).split(',')) }
            : {}),
        });
      }),
    );
  else if (cmd === 'delete' || cmd === 'restore')
    out(
      await mutate((w) => {
        const e = entryBy(w, sub);
        return updateEntry(w, e.id, {
          deletedAt: cmd === 'delete' ? now() : null,
        });
      }),
    );
  else if (cmd === 'list') {
    const { workspace: w } = await lock(() =>
      selected(
        flags.date
          ? {
              range: rangeBounds(String(flags.date), String(flags.date), zone),
            }
          : null,
      ),
    );
    const taskId = flags.task ? taskBy(w, flags.task).id : null;
    const planId = flags.plan ? planBy(w, flags.plan).id : null;
    // Resolve each filter once. Running a full report for every entry made a
    // single-day query quadratic in the size of the entire workspace.
    const datedIds = flags.date
      ? new Set(
          report(w, String(flags.date), String(flags.date), zone).entries.map(
            (entry) => entry.id,
          ),
        )
      : null;
    out(
      w.entries.filter(
        (e) =>
          (flags.deleted ? !!e.deletedAt : !e.deletedAt) &&
          (!taskId || e.taskId === taskId) &&
          (!planId || e.planId === planId) &&
          (!datedIds || datedIds.has(e.id)),
      ),
    );
  } else if (cmd === 'report') {
    const range =
      flags.from && flags.to
        ? { from: String(flags.from), to: String(flags.to) }
        : flags.date
          ? { from: String(flags.date), to: String(flags.date) }
          : periodRange(
              flags.month ? 'month' : flags.week ? 'week' : 'day',
              zone,
            );
    const { workspace: w, meta } = await lock(() =>
      selected({
        range: rangeBounds(range.from, range.to, zone),
      }),
    );
    const r = report(w, range.from, range.to, zone, {
      categoryId: flags.category ? categoryId(w) : undefined,
      excludedIds: (meta.conflicts || [])
        .filter((c) => c.collection === 'entries')
        .map((c) => c.entityId),
    });
    out({ ...r, entries: undefined });
  } else if (cmd === 'status') {
    const { workspace: w, meta } = await lock(load);
    out({
      path: dir,
      timeZone: zone,
      running: w.entries.filter((e) => !e.endedAt && !e.deletedAt),
      entryCount: w.entries.filter((e) => !e.deletedAt).length,
      conflicts: meta.conflicts?.length || 0,
      lastSyncedAt: meta.lastSyncedAt,
      dirty:
        !meta.baseline ||
        workspaceFingerprint(w) !== workspaceFingerprint(meta.baseline),
    });
  } else if (cmd === 'category' && sub === 'add')
    out(
      await mutate((w) => {
        if (!arg) throw new Error('请输入分类名称');
        if (w.categories.some((c) => c.name === arg))
          throw new Error('分类名称已存在');
        const c = {
          id: uid(),
          name: arg,
          color: String(flags.color || COLORS[0]),
          icon: String(flags.icon || ICONS[0]),
          style: 'soft',
          parentId: null,
          createdAt: now(),
          updatedAt: now(),
          archivedAt: null,
        };
        w.categories.push(c);
        return c;
      }),
    );
  else if (cmd === 'export') {
    const { workspace, meta } = await lock(load);
    if (meta.historyRemaining) throw new AppError('storage.incomplete');
    if (flags.format === 'zip') {
      if (!flags.output) throw new AppError('backup.destination');
      await exportBeforeChange(flags.output, workspace, meta);
      out({ exported: flags.output });
    } else {
      const content =
        flags.format === 'csv'
          ? csv(workspace, undefined, zone)
          : JSON.stringify(
              localBackup(
                workspace,
                {
                  ...meta,
                  linkedRemoteKey:
                    meta.linkedRemoteKey ||
                    (meta.baseline || meta.flight
                      ? remoteKey(meta.remote)
                      : null),
                },
                now(),
              ),
              null,
              2,
            );
      if (flags.output) {
        await atomic(resolve(String(flags.output)), content);
        out({ exported: String(flags.output) });
      } else console.log(content);
    }
  } else if (cmd === 'cache') out(await inspectCache(sub));
  else if (cmd === 'backup' && sub === 'compact') {
    // Large legacy exports contain indentation for the workspace, baseline
    // and snapshots. Validate on desktop before emitting a new offline file.
    if (!arg || typeof flags.output !== 'string')
      throw new AppError('file.compactUsage');
    const target = resolve(flags.output);
    if (await statIfPresent(target)) throw new AppError('file.compactExists');
    const raw = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        await readFile(resolve(arg)),
      ),
    );
    const { workspace, recovery } = parseBackup(raw);
    const compact = JSON.stringify(
      localBackup(workspace, recovery, raw.exportedAt),
    );
    const bytes = Buffer.byteLength(compact);
    const staged = target + '.tmp-' + uid();
    await atomic(staged, compact);
    try {
      // Exclusive publication keeps even a concurrent destination intact.
      await link(staged, target);
      await syncDirectory(dirname(target));
    } finally {
      await rm(staged, { force: true });
    }
    out({
      bytes,
      entries: workspace.entries.length,
      fitsImportLimit: bytes <= MAX_IMPORT_BYTES,
    });
  } else if (cmd === 'backup' && sub !== 'restore') {
    if (sub === 'list') out(await lock(listLocalBackups));
    else if (sub === 'create')
      out(
        await lock(async () => {
          const { workspace, meta } = await load();
          if (meta.historyRemaining) throw new AppError('storage.incomplete');
          return createLocalBackup(workspace, meta);
        }),
      );
    else if (sub === 'export') {
      if (!arg || !flags.output)
        throw new Error('请指定备份 ID 和 --output FILE');
      const { text } = await lock(() => readLocalBackup(arg));
      await atomic(resolve(String(flags.output)), text);
      out({ exported: String(flags.output) });
    } else
      throw new Error(
        '用法：backup list / create / export ID --output FILE / restore ID',
      );
  } else if (cmd === 'import' || (cmd === 'backup' && sub === 'restore')) {
    if (!sub) throw new Error('请指定 ZIP 或 JSON 文件');
    const restoringSnapshot = cmd === 'backup';
    const { workspace: incoming, recovery } =
      !restoringSnapshot && sub.toLowerCase().endsWith('.zip')
        ? await readZip(resolve(sub))
        : parseBackup(
            JSON.parse(
              restoringSnapshot
                ? (await lock(() => readLocalBackup(arg))).text
                : await readFile(resolve(sub), 'utf8'),
            ),
          );
    out(
      await lock(async () => {
        const current = await load();
        if (flags.replace || restoringSnapshot) {
          const version = createHash('sha256')
            .update(
              JSON.stringify([
                'restore-review-v1',
                dir,
                restoringSnapshot ? ['snapshot', arg] : ['file', resolve(sub)],
                current.workspace,
                current.meta.revision,
                current.meta.connectionRevision,
                current.meta.conflicts,
                incoming,
                recovery,
              ]),
            )
            .digest('hex');
          if (flags.preview) {
            const { changes, counts, otherWorkspace } = restoreDifferences(
              current.workspace,
              incoming,
            );
            return {
              preview: true,
              version,
              counts,
              otherWorkspace,
              changes: changes.map((c) => ({
                collection: c.collection,
                id: c.entityId,
                action: restoreKind(c),
                fields: conflictDifferences(c),
                ...(flags.details
                  ? { current: c.local, backup: c.remote }
                  : {}),
              })),
            };
          }
          if (flags['expect-review'] !== version)
            throw new AppError('backup.staleReview');
          if (current.meta.historyRemaining)
            throw new AppError('storage.incomplete');
          if (current.meta.syncOwner) throw new AppError('sync.busy');
          await exportBeforeChange(
            flags.backup,
            current.workspace,
            current.meta,
          );
          delete current.meta.approvedTarget;
          Object.assign(current.meta, restoredProgress(incoming, recovery));
          delete current.meta.historyRemaining;
          delete current.meta.historyProgress;
          current.meta.remote = null;
          current.meta.entryUndo = null;
          current.meta.syncOwner = null;
          current.meta.autoBlocked = null;
          current.meta.autoBlockedError = null;
          current.meta.autoFailures = 0;
          current.meta.nextAutoAttemptAt = 0;
          current.meta.joinBackups = [
            ...new Map(
              [
                ...(current.meta.joinBackups || []),
                ...(recovery?.joinBackups || []),
              ].map((snapshot) => [snapshot.id, snapshot]),
            ).values(),
          ];
          current.meta.linkedRemote = null;
          current.meta.connectionRevision =
            (current.meta.connectionRevision || 0) + 1;
          current.meta.conflicts = recovery?.conflicts || [];
          current.meta.revision++;
          current.meta.localRevision = (current.meta.localRevision || 0) + 1;
          await save(incoming, current.meta);
        } else {
          await exportBeforeChange(
            flags.backup,
            current.workspace,
            current.meta,
          );
          const merged = mergeWorkspaces(null, current.workspace, incoming);
          current.meta.conflicts = combineConflicts(
            current.meta.conflicts || [],
            merged.conflicts,
          );
          current.meta.revision++;
          current.meta.localRevision = (current.meta.localRevision || 0) + 1;
          await save(merged.workspace, current.meta);
        }
        return {
          status: restoringSnapshot ? 'restored' : 'imported',
          entries: incoming.entries.length,
        };
      }),
    );
  } else if (cmd === 'remote' && sub === 'set') {
    if (!arg) throw new Error('需要 Git 仓库 URL 或路径');
    if (/^https?:\/\/[^/]*@/.test(arg))
      throw new Error(
        '不要将令牌或密码放在仓库 URL 中，请使用 Git 凭证助手或 SSH',
      );
    out(
      await mutate((w, m) => {
        const next = { url: arg, branch: String(flags.branch || 'main') };
        if (JSON.stringify(next) !== JSON.stringify(m.remote)) {
          requireConfirmedFlight(m);
          delete m.approvedTarget;
          if (m.historyProgress && m.historyProgress.key !== remoteKey(next))
            throw new AppError('storage.incomplete');
          if (!m.recoveryPending || m.linkedRemoteKey !== remoteKey(next)) {
            if (m.baseline) {
              m.linkedWorkspaceId ||= m.baseline.manifest.workspaceId;
              if (m.remote) m.linkedRemote ||= JSON.stringify(m.remote);
              m.linkedRemoteKey ||= remoteKey(m.remote);
            }
            if (m.recoveryPending) {
              delete m.recoveryPending;
              m.flight = null;
            }
            m.baseline = null;
            m.baselineHead = null;
          }
          m.connectionRevision = (m.connectionRevision || 0) + 1;
          m.autoBlocked = null;
          m.autoBlockedError = null;
          m.autoFailures = 0;
          m.nextAutoAttemptAt = 0;
        }
        m.remote = next;
        return { remote: m.remote };
      }),
    );
  } else if (cmd === 'sync') out(await sync());
  else if (cmd === 'conflicts' && sub === 'list') {
    const { meta } = await lock(load);
    out(meta.conflicts || []);
  } else if (cmd === 'conflicts' && sub === 'resolve')
    out(
      await mutate((w, m) => {
        if (!['local', 'remote'].includes(flags.use))
          throw new Error('请指定 --use local 或 --use remote');
        const c = m.conflicts.find((c) => c.id === arg);
        if (!c) throw new Error('冲突不存在');
        if (c.groupId) {
          const result = resolveEntryGroup(w, m.conflicts, c.id, flags.use);
          m.conflicts = result.conflicts;
          return {
            status: result.resolved ? 'resolved' : 'review_required',
            resolved: result.resolved ? arg : null,
          };
        }
        const current =
          c.collection === 'preferences'
            ? w.preferences
            : w[c.collection].find((e) => e.id === c.entityId);
        if (canonical(current) !== canonical(c.local)) {
          c.previousLocal = [...(c.previousLocal || []), clone(c.local)];
          c.local = clone(current ?? null);
          return {
            status: 'review_required',
            message:
              '当前内容已变化，新的本机候选已保存。请重新查看 conflicts list 后再选择。',
          };
        }
        const value = clone(c[flags.use]);
        if (c.collection === 'preferences') w.preferences = value;
        else {
          const at = w[c.collection].findIndex((e) => e.id === c.entityId);
          if (value) {
            if (at < 0) w[c.collection].push(value);
            else w[c.collection][at] = value;
          } else if (at >= 0) w[c.collection].splice(at, 1);
        }
        m.conflicts = m.conflicts.filter((x) => x.id !== arg);
        return { resolved: arg };
      }),
    );
  else if (cmd === 'doctor') {
    const { workspace: w, meta } = await lock(load);
    validateWorkspace(w);
    out({
      valid: true,
      workspaceId: w.manifest.workspaceId,
      entries: w.entries.length,
      conflicts: meta.conflicts?.length || 0,
      transactionRecovery: 'ok',
    });
  } else throw new Error('未知命令。运行 timeflow help 查看用法');
}
try {
  await run();
} catch (error) {
  console.error(JSON.stringify({ error: localizeMessage(error) }));
  process.exitCode =
    error.code && Number.isInteger(error.code) ? error.code : 2;
}
