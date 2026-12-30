import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readEntryDay, utcDay } from '../lib/entry-path.ts';
import { readFileIndex } from '../lib/monthly-index.ts';
import { clone } from '../lib/core.ts';
import { AppError } from '../lib/errors.ts';
import {
  entryPatch,
  includeDestinations,
  includeSiblings,
  parseMonth,
  mismatchedMonths,
  selectFiles,
  selectedWorkspace,
  validFolder,
  stageEntryChanges,
} from '../lib/file-entries.ts';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const stale = () => new AppError('entryEdit.changed');

// Called under the same write lock and after the same journal replay as a
// complete load. The derived catalog is never authoritative or sent to Git.
export function fileStore({
  dir,
  local,
  statePath,
  scan,
  readWorkspaceText,
  atomicWorkspace,
  dataPath,
  recover,
}) {
  const indexPath = join(local, 'entry-catalog.json');
  async function directories() {
    const stamps = [];
    const folders = [];
    const times = new Map();
    async function list(path, depth) {
      let info;
      try {
        info = await lstat(join(dir, path), { bigint: true });
      } catch (error) {
        if (!depth && error.code === 'ENOENT') return;
        throw error;
      }
      if (!info.isDirectory() || info.isSymbolicLink())
        throw new AppError('storage.path', { path });
      stamps.push(path + ':' + info.mtimeNs + '\n');
      if (depth === 2) {
        folders.push(path);
        times.set(path, info.mtimeNs);
        return;
      }
      const names = await readdir(join(dir, path));
      await Promise.all(
        names
          .filter((name) => (depth ? /^\d{2}$/ : /^\d{4}$/).test(name))
          .map((name) => list(path + '/' + name, depth + 1)),
      );
    }
    await list('entries', 0);
    return {
      folders: folders.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      times,
      layout: stamps.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(''),
    };
  }
  async function guard() {
    const [state, manifest, layout] = await Promise.all([
      readWorkspaceText(statePath),
      readWorkspaceText(join(dir, 'manifest.json')),
      directories(),
    ]);
    if (state === null || manifest === null) return null;
    return {
      stamp: hash(state + '\0' + manifest + '\0' + layout.layout),
      meta: JSON.parse(state),
      folders: layout.folders,
      times: layout.times,
      workspace: JSON.parse(manifest).workspaceId,
    };
  }
  function indexFile(month) {
    if (!month) return indexPath;
    if (!validFolder(month))
      throw new AppError('storage.path', { path: month });
    return join(local, 'entry-months', month.replace('/', '-') + '.json');
  }
  function monthStamp(current, month) {
    const folder = 'entries/' + month;
    return hash(
      [
        'entry-month-v1',
        current.workspace,
        folder,
        current.times.get(folder),
      ].join('\0'),
    );
  }
  async function cache(stamp, month, body) {
    const raw = JSON.stringify({
      body,
      sha: hash(stamp + '\0' + body),
      monthly: true,
    });
    // A cache or quota failure never changes the status of a committed write.
    await atomicWorkspace(indexFile(month), raw).catch(() => {});
  }
  async function cached(stamp, month) {
    const raw = await readWorkspaceText(indexFile(month)).catch(() => null);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw);
      if (
        typeof value?.body === 'string' &&
        hash(stamp + '\0' + value.body) === value.sha
      )
        return value;
    } catch {
      /* corrupt derived file, rebuild below */
    }
    return null;
  }
  async function index(current, invalid, rebuild) {
    const { stamp } = current;
    const global = rebuild ? null : await cached(stamp, '');
    const data = { stamp, body: global?.body };
    if (!global?.monthly) {
      const months = {};
      for (let i = 0; i < current.folders.length; i += 16) {
        await Promise.all(
          current.folders.slice(i, i + 16).map(async (folder) => {
            const month = folder.slice(8);
            const key = monthStamp(current, month);
            months[month] = {
              stamp: key,
              body: (await cached(key, month))?.body,
            };
          }),
        );
      }
      data.repair = { files: await scan(dir, '', 'references'), months };
    }
    // The caller holds the workspace lock until the command finishes. List
    // names once per damaged month, keep at most one page of entry bodies.
    let names = [];
    return readFileIndex(data, invalid, async ({ operation, args }) => {
      const { month } = args;
      if (operation === 'index') {
        if (!month && (await guard())?.stamp !== stamp) throw stale();
        await cache(args.stamp, month, args.body);
        return true;
      }
      const folder = 'entries/' + month;
      if (!args.offset)
        names = (await readdir(join(dir, folder)))
          .map((name) => folder + '/' + name)
          .filter(dataPath)
          .sort();
      const files = {};
      let size = 0;
      let offset = args.offset;
      const end = Math.min(names.length, offset + 8);
      while (offset < end) {
        const batch = names.slice(offset, Math.min(end, offset + 16));
        const stats = await Promise.all(
          batch.map((name) => lstat(join(dir, name))),
        );
        let count = 0;
        for (const stat of stats) {
          if (size && size + stat.size > 1024 * 1024) break;
          size += stat.size;
          count++;
        }
        await Promise.all(
          batch.slice(0, count).map(async (name) => {
            const text = await readWorkspaceText(join(dir, name));
            if (text === null) throw stale();
            files[name] = text;
          }),
        );
        offset += count;
        if (count < batch.length) break;
      }
      return { files, more: offset < names.length };
    });
  }

  async function select(current, selection) {
    const files = {};
    const days = new Set(selection.days);
    const shards = {};
    for (const folder of current.folders) {
      const month = folder.slice(8);
      const all = selection.folders.includes(month);
      if (
        !all &&
        !selection.prefixes.length &&
        !selection.days.some((d) => d.startsWith(month + '/'))
      )
        continue;
      const body = (await cached(monthStamp(current, month), month))?.body;
      const part = body && parseMonth(body, month);
      if (part) {
        for (const [date, ids] of Object.entries(part.members))
          if (
            all ||
            selection.prefixes.some((prefix) =>
              ids.some((id) => id.startsWith(prefix)),
            )
          )
            days.add(month + '/' + date);
      } else if (all || selection.prefixes.length) {
        // Only a missing shard needs a fallback. Prefixes must be unique
        // across the whole workspace, even when a cache has been removed.
        for (const name of await readdir(join(dir, folder))) {
          const path = folder + '/' + name;
          if (!dataPath(path)) continue;
          const text = await readWorkspaceText(join(dir, path));
          if (text === null) throw stale();
          if (
            all ||
            readEntryDay(path, text).some((e) =>
              selection.prefixes.some((id) => e.id.startsWith(id)),
            )
          )
            files[path] = text;
        }
      }
      if (part && [...days].some((d) => d.startsWith(month + '/')))
        shards[month] = body;
    }
    for (const day of days) {
      const path = 'entries/' + day + '.json';
      const text = await readWorkspaceText(join(dir, path));
      if (text !== null) files[path] = text;
    }
    const basic =
      selection.basic &&
      !Object.values(files).some((raw) => {
        return JSON.parse(raw).some((e) => e.taskId || e.planId);
      });
    return {
      files: {
        ...(await scan(
          dir,
          '',
          selection.profile || (basic ? 'basic' : 'references'),
        )),
        ...files,
      },
      shards,
    };
  }

  async function read(scope) {
    const current = await guard();
    if (!current) return null;
    const request = typeof scope === 'function' ? scope(current.meta) : scope;
    let invalid = new Set();
    for (let attempt = 0; attempt < 3; attempt++) {
      const catalog = await index(current, invalid, attempt > 0);
      if (!catalog) continue;
      const selection = {
        ...selectFiles(catalog, request),
        basic: request.basic,
        profile: request.profile,
        prefixes: request.ids || [],
      };
      // A batch may span years while touching just two dates. Keep the union
      // of those selections, including records crossing either boundary.
      if (request.ranges?.length) {
        const days = new Set(selection.days);
        const folders = new Set(selection.folders);
        for (const range of request.ranges) {
          const part = selectFiles(catalog, { range });
          for (const day of part.days) days.add(day);
          for (const month of part.folders) folders.add(month);
        }
        selection.days = [...days];
        selection.folders = [...folders];
      }
      if (request.running && !request.readOnly)
        selection.days.push(utcDay(Date.now()));
      const { files, shards } = await select(current, selection);
      const workspace = selectedWorkspace(files);
      invalid = mismatchedMonths(catalog, selection, workspace);
      if (!invalid.size)
        return {
          workspace,
          meta: current.meta,
          catalog,
          files,
          shards,
          current,
          selection,
        };
    }
    throw stale();
  }

  async function save(loaded, workspace, meta) {
    const expanded = includeDestinations(
      loaded.selection,
      loaded.catalog,
      loaded.workspace,
      workspace,
    );
    if (expanded) {
      const more = await select(loaded.current, expanded);
      const previous = selectedWorkspace(more.files);
      if (mismatchedMonths(loaded.catalog, expanded, previous).size)
        throw stale();
      includeSiblings(loaded.files, more.files, workspace, previous);
      loaded = { ...loaded, ...more, selection: expanded, workspace: previous };
    }
    const patch = entryPatch(
      loaded.catalog,
      loaded.workspace,
      workspace,
      loaded.shards,
    );
    stageEntryChanges(meta, patch);
    const files = patch.files;
    // Re-read selected preimages and validate additions before journaling.
    // An unrelated in-place edit in a cold month is never overwritten.
    const current = await guard();
    if (!current || current.stamp !== loaded.current.stamp) throw stale();
    const { files: selected } = await select(current, loaded.selection);
    if (
      Object.keys(selected).length !== Object.keys(loaded.files).length ||
      Object.keys(selected).some(
        (name) => selected[name] !== loaded.files[name],
      )
    )
      throw stale();
    for (const name of Object.keys(files))
      if (
        !Object.hasOwn(selected, name) &&
        (await readWorkspaceText(join(dir, name))) !== null
      )
        throw stale();
    await atomicWorkspace(
      join(local, 'transaction.json'),
      JSON.stringify({ files, removed: patch.removed, meta }),
    );
    await recover();
    const next = await guard().catch(() => null);
    if (!next) return;
    for (const [month, body] of Object.entries(patch.monthCatalogs))
      await cache(monthStamp(next, month), month, body);
    await cache(next.stamp, '', JSON.stringify(patch.catalog));
  }

  return {
    read,
    save,
    async mutate(scope, apply) {
      const loaded = await read(scope);
      if (!loaded) return null;
      const workspace = clone(loaded.workspace);
      const meta = clone(loaded.meta);
      const result = apply(workspace, meta, loaded.workspace);
      await save(loaded, workspace, meta);
      return { result };
    },
  };
}

export function commandScope([cmd, sub], flags) {
  const ids = [];
  if (
    [
      'edit',
      'delete',
      'restore',
      'repeat',
      'split',
      'bulk-edit',
      'merge',
    ].includes(cmd)
  ) {
    if (!sub) return null;
    ids.push(...String(sub).split(','));
  }
  if (cmd === 'undo-entry-edit')
    return (meta) => ({ ids: meta.entryUndo?.after?.map((e) => e.id) ?? [] });
  const running =
    ['start', 'stop', 'repeat'].includes(cmd) ||
    (['task', 'project', 'plan', 'habit'].includes(cmd) && sub === 'start');
  if (running && flags.switch) ids.push(String(flags.switch));
  if (cmd === 'stop' && flags.id) ids.push(String(flags.id));
  if (cmd !== 'add' && !running && !ids.length) return null;
  return {
    ids,
    running,
    basic: ['start', 'stop', 'add'].includes(cmd) && !flags.task && !flags.plan,
  };
}
