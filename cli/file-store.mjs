import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { clone, fromFiles } from '../lib/core.ts';
import { AppError } from '../lib/errors.ts';
import {
  buildFileCatalog,
  entryPatch,
  parseFileCatalog,
  selectFiles,
  selectedWorkspace,
  selectionAgrees,
  stageEntryChanges,
} from '../lib/file-entries.ts';
import { shouldCreateBackup, isBackupId } from '../lib/local-backup.ts';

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
  backupDirectory,
  createLocalBackup,
  recover,
  tr,
  localizeMessage,
}) {
  const indexPath = join(local, 'entry-catalog.json');
  async function directories() {
    const stamps = [];
    const folders = [];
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
    };
  }
  async function cache(catalog, current) {
    if (!current) return;
    const body = JSON.stringify(catalog);
    const raw = JSON.stringify({
      body,
      sha: hash(current.stamp + '\0' + body),
    });
    // A cache or quota failure never changes the status of a committed write.
    // Old stamps will fail validation on the next open.
    await atomicWorkspace(indexPath, raw).catch(() => {});
  }
  async function cached(current) {
    const raw = await readWorkspaceText(indexPath);
    if (!raw) return null;
    try {
      const { sha, body } = JSON.parse(raw);
      if (typeof body === 'string' && hash(current.stamp + '\0' + body) === sha)
        return parseFileCatalog(body);
    } catch {
      /* corrupt derived file, rebuild below */
    }
    return null;
  }

  async function select(current, selection) {
    const files = {};
    const prefixes = selection.prefixes;
    for (const id of selection.ids) {
      if (prefixes.includes(id)) continue;
      const folder = selection.exceptions[id][0];
      if (selection.folders.includes(folder)) continue;
      const path = 'entries/' + folder + '/' + id + '.json';
      const text = await readWorkspaceText(join(dir, path));
      if (text === null) throw stale();
      files[path] = text;
    }
    for (const folder of current.folders) {
      const all = selection.folders.includes(folder.slice(8));
      if (!all && !prefixes.length) continue;
      // CLI prefixes must remain unambiguous across *all* folders. File names
      // can be listed without opening any unrelated entry body.
      for (const name of await readdir(join(dir, folder))) {
        const path = folder + '/' + name;
        if (
          !dataPath(path) ||
          (!all && !prefixes.some((id) => name.slice(0, -5).startsWith(id)))
        )
          continue;
        const text = await readWorkspaceText(join(dir, path));
        if (text === null) throw stale();
        files[path] = text;
      }
    }
    const basic =
      selection.basic &&
      !Object.values(files).some((raw) => {
        const e = JSON.parse(raw);
        return !!(e.taskId || e.planId);
      });
    return {
      ...(await scan(dir, '', basic ? 'basic' : 'references')),
      ...files,
    };
  }

  async function read(scope) {
    const current = await guard();
    if (!current) return null;
    const request = typeof scope === 'function' ? scope(current.meta) : scope;
    let catalog = await cached(current),
      files;
    if (catalog) {
      const selection = {
        ...selectFiles(catalog, request),
        basic: request.basic,
        prefixes: request.ids || [],
        exceptions: catalog.exceptions,
      };
      files = await select(current, selection);
      const workspace = selectedWorkspace(files);
      if (selectionAgrees(catalog, selection, workspace))
        return {
          workspace,
          meta: current.meta,
          catalog,
          files,
          current,
          selection,
        };
    }
    files = await scan();
    const full = fromFiles(files);
    if (!full) throw new AppError('storage.journal');
    catalog = buildFileCatalog(full);
    if ((await guard())?.stamp !== current.stamp) throw stale();
    await cache(catalog, current);
    const selection = {
      ...selectFiles(catalog, request),
      basic: request.basic,
      prefixes: request.ids || [],
      exceptions: catalog.exceptions,
    };
    const subset = await select(current, selection);
    return {
      workspace: selectedWorkspace(subset),
      meta: current.meta,
      catalog,
      files: subset,
      current,
      selection,
      full,
    };
  }

  async function save(loaded, workspace, meta, { forceBackup = false } = {}) {
    const patch = entryPatch(loaded.catalog, loaded.workspace, workspace);
    stageEntryChanges(meta, patch);
    if (patch.modified || forceBackup) {
      try {
        const snapshots = (await readdir(await backupDirectory()))
          .filter(isBackupId)
          .map((id) => ({ id }));
        if (shouldCreateBackup(snapshots, Date.now(), forceBackup)) {
          const full = loaded.full || selectedWorkspace(await scan());
          await createLocalBackup(full, loaded.current.meta, forceBackup);
        }
      } catch (error) {
        throw new Error(
          tr('未能保存恢复备份，本次修改尚未写入：{{value0}}', {
            value0: localizeMessage(error),
          }),
          { cause: error },
        );
      }
    }
    const files = patch.files;
    // Re-read selected preimages and validate additions before journaling.
    // An unrelated in-place edit in a cold month is never overwritten.
    const current = await guard();
    if (!current || current.stamp !== loaded.current.stamp) throw stale();
    const selected = await select(current, loaded.selection);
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
    await cache(patch.catalog, await guard()).catch(() => {});
  }

  return {
    read,
    async mutate(scope, apply, options) {
      const loaded = await read(scope);
      if (!loaded) return null;
      const workspace = clone(loaded.workspace);
      const meta = clone(loaded.meta);
      const result = apply(workspace, meta, loaded.workspace);
      await save(loaded, workspace, meta, options);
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
