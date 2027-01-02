import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { readFile as readTextRaw } from 'node:fs/promises';
import { systemZone } from '../../../lib/core.ts';
import { AppError } from '../../../lib/errors.ts';
import { resolveLocale, languagePreference } from '../../../lib/i18n/locale.ts';
import { createI18n, provideEnglishCatalog } from '../../../lib/i18n/index.ts';
import { en as englishCatalog } from '../../../locales/en.ts';
import { agentCommand } from '../agent.mjs';
import { checkOptions } from './options.mjs';
import { createDomain } from './domain.mjs';
import { createHandlers } from './handlers.mjs';
import { createDataCommands } from './data.mjs';
import { createRemoteSyncCommands } from './sync-remote.mjs';
import { createAgentStore } from './agent-adapter.mjs';
import {
  openSessionForCli,
  workspaceDirPresent,
  requireWorkspace,
} from './ops.mjs';
import { HELP_EN_NEW, HELP_ZH } from '../../../cli/shell/help.mjs';

const readText = (p) => readTextRaw(resolve(p), 'utf8');

export function parseArgs(args) {
  const pos = [];
  const flags = Object.create(null);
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
  return { pos, flags, duplicateOption };
}

export function resolveCliLocale(flags) {
  const requested = flags.lang ?? process.env.TIMEFLOW_LANG ?? 'auto';
  const locale = resolveLocale(languagePreference(requested), [
    process.env.LC_ALL ||
      process.env.LC_MESSAGES ||
      process.env.LANG ||
      Intl.DateTimeFormat().resolvedOptions().locale,
  ]);
  provideEnglishCatalog(englishCatalog);
  return { requested, locale };
}

export async function dispatch(args) {
  const { pos, flags, duplicateOption } = parseArgs(args);
  const { requested, locale } = resolveCliLocale(flags);
  const i18n = createI18n(locale);
  const { tr } = i18n;
  const [cmd, sub, arg] = pos;
  const dir = resolve(
    String(
      flags.path ||
        process.env.TIMEFLOW_DIR ||
        join(homedir(), '.local/share/timeflow'),
    ),
  );
  const zone = String(flags.timezone || systemZone());
  const now = () => new Date().toISOString();
  const out = (value) => {
    if (value === undefined) return;
    console.log(
      flags.json
        ? JSON.stringify(value, null, 2)
        : typeof value === 'string'
          ? value
          : JSON.stringify(value, null, 2),
    );
  };
  if (!cmd || cmd === 'help' || flags.help) {
    out(locale === 'en' ? HELP_EN_NEW : HELP_ZH);
    return;
  }
  if (pos[0] !== 'agent') {
    checkOptions(pos, flags, duplicateOption);
    if (!['auto', 'zh-CN', 'en'].includes(requested))
      throw new Error(tr('显示语言必须是 auto、zh-CN 或 en'));
  }
  if (pos[0] === 'agent' && pos[1] === 'help') {
    const result = await agentCommand({
      args: pos.slice(1),
      flags,
      locale,
      initialized: async () => false,
      preferences: async () => null,
      lock: (fn) => fn(),
      store: null,
    });
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
    return;
  }
  if (cmd === 'migrate-paths') throw new AppError('sync.unsupportedEndpoint');
  let opening = null;
  const getSession = () => (opening ??= openSessionForCli({ dir, flags }));
  try {
    if (pos[0] === 'agent') {
      const store = createAgentStore(getSession, dir);
      let locked = Promise.resolve();
      // Cross-process serialization over the shared host's workspace sync lock:
      // concurrent applies of one request observe the committed receipt and
      // replay (instead of both racing past the read).
      const lock = (fn) => {
        const next = locked.then(async () => {
          const session = await getSession();
          // Wait briefly for a concurrent workspace holder (bounded); agent
          // replay after the winner commits comes from the serialized lock.
          const deadline = Date.now() + 60_000;
          let backoff = 80;
          while (true) {
            const ran = await session.context.platform.syncLock.run(
              async (held) => (held ? { ran: true, value: await fn() } : null),
            );
            if (ran) return ran.value;
            if (Date.now() >= deadline)
              throw Object.assign(new Error(tr('同步中…')), { code: 3 });
            await new Promise((resolveWait) =>
              setTimeout(resolveWait, backoff),
            );
            backoff = Math.min(Math.round(backoff * 1.6), 400);
          }
        });
        locked = next.catch(() => {});
        return next;
      };
      const agentFlags = { ...flags };
      delete agentFlags['host-bin'];
      const result = await agentCommand({
        args: pos.slice(1),
        flags: agentFlags,
        locale,
        initialized: () => workspaceDirPresent(dir),
        preferences: async () => {
          if (!workspaceDirPresent(dir)) return null;
          return (await (await getSession()).readView()).workspace.preferences;
        },
        lock,
        store,
      });
      console.log(JSON.stringify(result));
      if (!result.ok) process.exitCode = 1;
      return;
    }
    if (cmd === 'convert-backup') {
      const info = await createDataCommands({
        session: await getSession(),
        dir,
        zone,
        flags,
        locale,
        tr,
      }).convertBackup(sub, flags.output);
      out(info);
      return;
    }
    if (cmd === 'init') {
      out(
        await createDataCommands({
          session: await getSession(),
          dir,
          zone,
          flags,
          locale,
          tr,
        }).init(),
      );
      return;
    }
    // Refuse missing workspaces before spawning the host (host startup prepares dirs).
    if (!workspaceDirPresent(dir)) throw new AppError('cli.uninitialized');
    const session = await getSession();
    const d = createDomain({ flags, zone, tr, now, readText });
    const handlers = createHandlers({
      session,
      pos,
      flags,
      zone,
      tr,
      now,
      out,
      d,
      readText,
    });
    const emit = handlers.out;
    const data = createDataCommands({ session, dir, zone, flags, locale, tr });
    const requireInit = async () => {
      await requireWorkspace(session);
    };
    const remoteSync = createRemoteSyncCommands({
      session,
      dir,
      flags,
      locale,
      out,
      requireWorkspace,
      requireInit,
    });
    if (cmd === 'status') emit(await data.status());
    else if (cmd === 'search') {
      await requireInit();
      const query = pos.slice(1).join(' ').trim();
      if (!query) throw new Error(tr('请输入搜索关键词'));
      const kind = flags.type;
      if (
        kind &&
        !['entry', 'task', 'plan', 'note', 'project', 'habit'].includes(kind)
      )
        throw new Error(
          tr('搜索类型必须是 entry、task、plan、habit、note 或 project'),
        );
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
      const result = await data.search(query, {
        kind,
        includeDeleted: !!flags.deleted,
        limit,
        offset,
      });
      if (flags.json) out(result);
      else out(data.formatSearch(result, query));
    } else if (cmd === 'habit') emit(await handlers.habit());
    else if (cmd === 'project') emit(await handlers.project());
    else if (cmd === 'note') emit(await handlers.note());
    else if (cmd === 'plan') emit(await handlers.plan());
    else if (cmd === 'task') emit(await handlers.task());
    else if (cmd === 'category') emit(await handlers.category());
    else if (
      [
        'repeat',
        'split',
        'merge',
        'bulk-edit',
        'undo-entry-edit',
        'start',
        'stop',
        'add',
        'edit',
        'delete',
        'restore',
        'list',
        'report',
      ].includes(cmd)
    )
      emit(await handlers.entries(cmd));
    else if (cmd === 'export') emit(await data.export());
    else if (cmd === 'cache') emit(await data.cache(sub));
    else if (cmd === 'backup') {
      if (sub === 'compact') throw new AppError('backup.legacyJsonImport');
      if (sub === 'restore') {
        if (!arg) throw new Error('请指定备份 ID');
        emit(await data.replaceRestore({ snapshotId: arg }));
      } else emit(await data.backups(sub, arg));
    } else if (cmd === 'import') {
      if (!sub) throw new Error('请指定 ZIP 文件');
      if (flags.replace) emit(await data.replaceRestore({ zipPath: sub }));
      else emit(await data.mergeImport(sub));
    } else if (cmd === 'remote') emit(await remoteSync.remote(sub, arg));
    else if (cmd === 'sync') emit(await remoteSync.sync());
    else if (cmd === 'check') emit(await remoteSync.check());
    else if (cmd === 'conflicts') emit(await handlers.conflictHandler());
    else if (cmd === 'doctor') emit(await data.doctor());
    else throw new Error('未知命令。运行 lifelog help 查看用法');
  } finally {
    if (opening) await getSession().then((s) => s.close());
  }
}
