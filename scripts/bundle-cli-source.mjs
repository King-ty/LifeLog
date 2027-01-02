import { build } from 'esbuild';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { HELP_EN_NEW, HELP_ZH } from '../cli/shell/help.mjs';
import { known } from '../cli/shell/flags.mjs';
import {
  capabilities,
  errors,
  operations,
  links,
  previewMessage,
} from '../cli/agent-spec.mjs';

// Keep the Node development entry and the native entry on one command graph.
// The explicit allow list makes new Node dependencies fail the packaged build.
await build({
  entryPoints: ['cli/embedded/start.mjs'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  outfile: 'native/cli-host/target/embedded/lifelog.js',
  define: { 'import.meta.url': '"file:///lifelog.mjs"' },
  plugins: [
    {
      name: 'lifelog-native',
      setup(builder) {
        builder.onResolve(
          { filter: /^@zip\.js\/zip\.js\/index-native\.js$/ },
          () => ({ path: resolve('cli/embedded/zip.mjs') }),
        );
        builder.onResolve({ filter: /\/local-checksum\.ts$/ }, () => ({
          path: resolve('cli/embedded/checksum.mjs'),
        }));
        builder.onResolve(
          {
            filter:
              /^node:(?:fs|fs\/promises|crypto|path|os|readline\/promises)$/,
          },
          () => ({ path: resolve('cli/embedded/io.mjs') }),
        );
        builder.onResolve(
          { filter: /^\.\/host-(?:process|resolver)\.ts$/ },
          () => ({ path: resolve('cli/embedded/host.mjs') }),
        );
      },
    },
  ],
});

// Build the existing catalog once. Packaged writes must be able to surface
// a late I/O failure without re-running the command in another implementation.
const messages = 'native/cli-host/target/embedded/errors.mjs';
await build({
  stdin: {
    contents: `
      import { createI18n, provideEnglishCatalog } from './lib/i18n/index.ts';
      import { en } from './locales/en.ts';
      import { AppError, ERROR_MESSAGES } from './lib/errors.ts';
      import { createWorkspace } from './lib/core.ts';
      provideEnglishCatalog(en);
      // Ship only deterministic defaults. Allocate all IDs, instants and
      // the local time zone on the target device at first use.
      export const defaults = createWorkspace().categories.map(
        ({name, color, icon, style, parentId, archivedAt}) =>
          ({name, color, icon, style, parentId, archivedAt})
      );
      export const validation = Object.fromEntries(['en','zh-CN'].map(locale => {
        const { tr } = createI18n(locale);
        return [locale, {
          conflictChanged: tr('当前内容已变化，新的本机候选已保留，请重新查看后选择'),
          conflictMissing: tr('冲突不存在'),
          conflictSide: tr('请指定 --use local 或 --use remote'),
          check: tr('请输入有效数量'),
          belowRecorded: tr('总量不能小于关联时间记录的投入'),
          occupied: tr('目录已有工作区，不会覆盖'),
          unknown: tr('未知命令。运行 lifelog help 查看用法'),
          lang: tr('显示语言必须是 auto、zh-CN 或 en'),
          zone: tr('时区设置无效'),
          date: tr('该日期或时间不存在，请重新选择'),
          query: tr('请输入搜索关键词'),
          searchType: tr('搜索类型必须是 entry、task、plan、habit、note 或 project'),
          searchRange: tr('搜索数量须为 1 至 1000，偏移量须为非负整数'),
          remoteUse: tr('用法：remote set / show / forget-token'),
          backupUse: tr('用法：backup list / create / export ID --output FILE.zip / restore ID'),
          backupOut: tr('请指定备份 ID 和 --output FILE'),
          taskUse: tr('未知待办命令，请运行 lifelog help'),
          planUse: tr('未知日程命令，请运行 lifelog help'),
          projectUse: tr('未知长期任务命令，请运行 lifelog help'),
          noteUse: tr('未知随手记命令，请运行 lifelog help'),
          habitUse: tr('未知习惯命令，请运行 lifelog help'),
          categoryName: tr('请输入分类名称'),
          categoryTaken: tr('分类名称已存在'),
          category: tr('分类不存在或名称不唯一'),
          taskId: tr('请指定任务 ID'),
          planId: tr('请指定日程 ID'),
          projectId: tr('请指定长期任务 ID'),
          noteId: tr('请指定随手记 ID'),
          task: tr('任务 ID 不存在或匹配不唯一'),
          plan: tr('日程 ID 不存在或匹配不唯一'),
          project: tr('长期任务 ID 不存在或匹配不唯一'),
          note: tr('随手记 ID 不存在或匹配不唯一'),
          habit: tr('习惯不存在'),
          entry: tr('记录 ID 不存在或匹配不唯一'),
          taskTitle: tr('请输入任务标题'),
          planTitle: tr('请输入日程标题'),
          projectTitle: tr('请填写长期任务名称'),
          badTask: tr('任务格式或标题无效'),
          entryConflict: tr('该记录存在冲突，请先使用 conflicts resolve 处理'),
          badProject: tr('项目名称、颜色、预算或日期无效'),
          badBudget: tr('周预算日期须为周一，时长须为非负整数分钟'),
          budgetUse: tr('请指定 --week 日期和 --minutes 分钟或 none'),
          badPlan: tr('日程结束时间须晚于开始时间，且需要有效时区'),
          planWhen: tr('日程需要 --from 与 --to，或 --date 全天日期'),
          overlap: tr('与已有日程重叠，如需继续请加 --allow-overlap'),
          reminder: tr('一次只能选择一种待办提醒'),
          badHabit: tr('习惯格式无效'),
          badNote: tr('随手记格式无效，请填写日期和文字内容'),
          noteNothing: tr('需要 --text 或 --file'),
          editNote: tr('需要 --text、--file 或 --date'),
          noteChoice: tr('--text 和 --file 只能使用一个'),
          noteFile: tr('--file 需要文本文件路径'),
          noteText: tr('--text 需要文字内容'),
          noteDest: tr('需要 --output 文本文件路径'),
          noteDeleted: tr('请先恢复已删除的随手记'),
          addRange: tr('需要 --from 和 --to'),
          badEntry: tr('记录内容或时区无效'),
          stop: tr('本机没有正在计时的记录，请用 --id 指定'),
          running: tr('已有计时，请使用 --parallel 并行或 --switch ID 切换。'),
          switchChoice: tr('只能选择 --parallel 或 --switch ID'),
          shortChoice: tr('只能选择保留或放弃其中一项'),
          shortTimer: tr('不足 1 分钟，计时仍在继续。用 --keep 保留实际时长，或用 --discard 放弃。'),
          ended: tr('记录已结束或已删除'),
        }];
      }));
      export const search = Object.fromEntries(['en','zh-CN'].map(locale => {
        const { tr } = createI18n(locale);
        const labels = {entry:'时间记录',task:'待办任务',plan:'日程',note:'每日随手记',
          project:'长期任务',habit:'习惯',deleted:'回收站',conflict:'存在同步冲突'};
        return [locale,{
          ...Object.fromEntries(Object.entries(labels).map(([key,value])=>[key,tr(value)])),
          one:tr('找到 {{count}} 项结果',{count:1}).replace('1','{n}'),
          other:tr('找到 {{count}} 项结果',{count:2}).replace('2','{n}'),
        }];
      }));
      export default Object.fromEntries(['en','zh-CN'].map(locale => {
        const { message } = createI18n(locale);
        return [locale, Object.fromEntries(Object.keys(ERROR_MESSAGES).map(code => [code, message(new AppError(code, code === 'sync.conflicts' ? {count:'{count}'} : code === 'sync.http' ? {status:'{status}'} : undefined))]))];
      }));
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: messages,
});
const {
  default: diagnostics,
  defaults,
  search,
  validation,
} = await import(pathToFileURL(messages).href);

// Native commands consume the exact contract of the development entry.
// Keep help strings out of the Rust sources and avoid a second translation list.
await writeFile(
  'native/cli-host/target/embedded/contract.json',
  JSON.stringify({
    help: { en: HELP_EN_NEW, 'zh-CN': HELP_ZH },
    agent: { en: capabilities('en'), 'zh-CN': capabilities('zh-CN') },
    flags: [...known],
    errors,
    diagnostics,
    defaults,
    search,
    validation,
    operations,
    links,
    previewMessage,
  }),
);
