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
        return [locale, { conflictChanged:tr('当前内容已变化，新的本机候选已保留，请重新查看后选择'), conflictMissing:tr('冲突不存在'), conflictSide:tr('请指定 --use local 或 --use remote'), check:tr('请输入有效数量'), belowRecorded:tr('总量不能小于关联时间记录的投入') }];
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
