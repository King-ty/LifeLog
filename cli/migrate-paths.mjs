import { createHash } from 'node:crypto';
import { exportBeforeChange } from './review-export.mjs';
import { join } from 'node:path';
import { AppError } from '../lib/errors.ts';
import {
  invalid,
  changed,
  fileVersion,
  migrationPlan,
  publicPlan,
  versionId,
  migrationReceipt,
  verifyProtection,
  verifyMigration,
} from './path-migration.mjs';
import { inRepository } from './path-repository.mjs';
import { convertLocalBase } from '../lib/entry-upgrade-base.ts';

// The regular read/write paths never invoke migration. A preview carries the
// exact scope and tree version. Execution requires the same explicit target.
export async function migratePaths(flags, store) {
  const {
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
  } = store;
  const backupPath = (id) => {
    if (!versionId(id)) invalid();
    return join(local, 'path-backups', id + '.json');
  };
  if (
    (flags.apply !== undefined && flags.apply !== true) ||
    (flags.git !== undefined && flags.git !== true) ||
    (flags.apply && (flags.preview || !versionId(flags['expect-review'])))
  )
    throw new AppError('migration.usage');
  const rollback = flags.rollback ?? null;
  if (rollback !== null && !versionId(rollback)) invalid();
  const read = async (path) => {
    const raw = await readWorkspaceText(path);
    if (raw === null) invalid();
    return JSON.parse(raw);
  };
  const capture = async () => {
    const meta = await read(statePath);
    const { workspaceId } = await read(join(dir, 'manifest.json'));
    if (
      !workspaceId ||
      meta.flight ||
      meta.conflicts?.length ||
      meta.historyRemaining ||
      meta.syncOwner ||
      meta.recoveryPending
    )
      throw new AppError('migration.pending');
    const key = flags.git ? remoteKey(meta.remote) : 'local';
    if (
      !key ||
      (flags.git && meta.linkedRemoteKey && meta.linkedRemoteKey !== key)
    )
      invalid();
    return { meta, workspaceId, key };
  };
  const run = async (source, { files, head, publish }) => {
    const { meta, key, workspaceId } = source;
    const plan = migrationPlan(files, {
      key,
      head,
      workspaceId,
      rollback,
      backup: rollback ? await read(backupPath(rollback)) : null,
    });
    const converted =
      !publish && plan.changed
        ? convertLocalBase(meta, plan.workspace, rollback)
        : meta;
    if (!flags.apply) return publicPlan(plan);
    if (plan.blocked) throw new AppError('migration.duplicates');
    if (plan.version !== flags['expect-review']) changed();
    if (!plan.changed)
      return {
        ...publicPlan(plan),
        preview: false,
        applied: 0,
        verified: true,
      };
    const assertUnchanged = async () => {
      const fresh = await capture();
      if (
        fresh.key !== key ||
        fresh.workspaceId !== workspaceId ||
        fresh.meta.revision !== meta.revision ||
        fresh.meta.connectionRevision !== meta.connectionRevision
      )
        changed();
      if (!publish && fileVersion(await scan()) !== plan.migration.before)
        changed();
    };
    await assertUnchanged();
    await exportBeforeChange(
      flags.backup,
      plan.workspace,
      publish ? null : rollback ? meta : converted,
    );
    const protection = backupPath(plan.version);
    if ((await readWorkspaceText(protection)) === null) {
      await atomicWorkspace(protection, JSON.stringify(migrationReceipt(plan)));
    }
    verifyProtection(plan, await read(protection));
    await assertUnchanged();
    let commit;
    if (publish) {
      commit = publish(plan);
    } else {
      const writes = Object.fromEntries(
        Object.entries(plan.afterFiles).filter(
          ([path, body]) =>
            path === 'manifest.json' ||
            path === 'preferences.json' ||
            files[path] !== body,
        ),
      );
      const removed = Object.keys(files).filter(
        (path) => !Object.hasOwn(plan.afterFiles, path),
      );
      const migration = {};
      for (const path of [...removed, ...Object.keys(writes)])
        migration[path] = Object.hasOwn(files, path)
          ? createHash('sha256').update(files[path]).digest('hex')
          : '';
      const tx = {
        files: writes,
        migration,
        removed,
        meta: { ...converted, revision: (meta.revision || 0) + 1 },
      };
      // Reuse the desktop/CLI journal. Replay finishes an interrupted swap
      // before any reader can see both source and destination as two records.
      await atomicWorkspace(
        join(local, 'transaction.json'),
        JSON.stringify(tx),
      );
      await recover();
      verifyMigration(plan, await scan());
    }
    return {
      ...publicPlan(plan),
      preview: false,
      applied: plan.moves.length,
      verified: true,
      commit,
      backup: plan.version,
    };
  };
  const release = await acquireLock('sync.lock', 200);
  try {
    if (!flags.git)
      return await lock(async () =>
        run(await capture(), { files: await scan() }),
      );
    const source = await lock(capture);
    return await inRepository(source.meta.remote, git, (repo) =>
      lock(() => run(source, repo)),
    );
  } finally {
    await release();
  }
}
