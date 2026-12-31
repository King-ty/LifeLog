import { sameWorkspaceContent } from './content-equal.ts';
import { portableKey } from './remote-identity.ts';
import { portableFlight } from './local-backup.ts';
import { expandRecovery } from './merge-base.ts';
import { validateWorkspace, type Workspace, clone } from './core.ts';
import type { LocalState } from './local-state.ts';
import { AppError } from './errors.ts';

// Shared with Android, iOS and Harmony document readers.
export const MAX_IMPORT_BYTES = 64 * 1024 * 1024;

export function parseBackup(value: unknown) {
  const v = value as {
    workspace?: unknown;
    format?: string;
    version?: number;
    recovery?: Record<string, unknown>;
  } | null;
  if (
    v?.format === 'timeflow-backup' &&
    v.version !== undefined &&
    v.version !== 1
  )
    throw new AppError('file.backupInvalid');
  const workspace = validateWorkspace(v?.workspace || v);
  let recovery = v?.format === 'timeflow-backup' ? v.recovery : null;
  if (
    recovery != null &&
    (typeof recovery !== 'object' || Array.isArray(recovery))
  )
    throw new AppError('file.backupInvalid');
  if (recovery) {
    recovery = { ...recovery };
    expandRecovery(workspace, recovery);
  }
  if (recovery?.flight != null) {
    const f = recovery.flight as LocalState['flight'];
    if (
      !f ||
      typeof f.batchId !== 'string' ||
      !/^[\w-]{1,128}$/.test(f.batchId) ||
      typeof f.expectedHead !== 'string' ||
      !/^[\w-]{1,128}$/.test(f.expectedHead)
    )
      throw new AppError('file.backupInvalid');
    for (const part of [f.sent, f.captured]) {
      if (
        validateWorkspace(part).manifest.workspaceId !==
        workspace.manifest.workspaceId
      )
        throw new AppError('file.backupInvalid');
    }
  }
  if (
    recovery?.conflicts !== undefined &&
    (!Array.isArray(recovery.conflicts) ||
      recovery.conflicts.some(
        (c: unknown) =>
          !c ||
          typeof c !== 'object' ||
          !('id' in c) ||
          !('collection' in c) ||
          typeof c.collection !== 'string' ||
          typeof c.id !== 'string' ||
          ![
            'entries',
            'categories',
            'tags',
            'tasks',
            'notes',
            'plans',
            'planSeries',
            'projects',
            'projectBudgets',
            'habits',
            'habitLogs',
            'templates',
            'preferences',
          ].includes(c.collection) ||
          !('local' in c) ||
          !('remote' in c) ||
          !('base' in c),
      ))
  )
    throw new Error('备份中的冲突恢复信息无效，未替换本机数据');
  if (
    recovery?.baseline != null &&
    validateWorkspace(recovery.baseline).manifest.workspaceId !==
      workspace.manifest.workspaceId
  )
    throw new AppError('file.backupInvalid');
  for (const field of ['linkedWorkspaceId', 'linkedRemoteKey', 'baselineHead'])
    if (
      recovery?.[field] !== undefined &&
      recovery[field] !== null &&
      typeof recovery[field] !== 'string'
    )
      throw new Error('备份中的仓库关联信息无效');
  if (recovery?.joinBackups !== undefined) {
    if (!Array.isArray(recovery.joinBackups))
      throw new Error('合并恢复副本格式无效');
    for (const snapshot of recovery.joinBackups) {
      if (!snapshot || typeof snapshot.id !== 'string')
        throw new Error('合并恢复副本格式无效');
      validateWorkspace(snapshot.workspace);
      if (snapshot.baseline) validateWorkspace(snapshot.baseline);
    }
  }
  if (recovery) {
    const flight = recovery.flight as LocalState['flight'];
    const snapshots = recovery.joinBackups as LocalState['joinBackups'];
    const conflicts = recovery.conflicts as LocalState['conflicts'] | undefined;
    recovery = {
      baseline: recovery.baseline,
      baselineHead: recovery.baselineHead,
      linkedWorkspaceId: recovery.linkedWorkspaceId,
      linkedRemoteKey: portableKey(
        flight?.remoteKey || (recovery.linkedRemoteKey as string | null),
      ),
      flight: portableFlight(flight),
      joinBackups: snapshots?.map(
        ({ id, createdAt, workspace, baseline, targetWorkspaceId }) => ({
          id,
          createdAt,
          workspace,
          baseline,
          targetWorkspaceId,
        }),
      ),
      conflicts: conflicts?.map(
        ({
          id,
          collection,
          entityId,
          base,
          local,
          remote,
          previousLocal,
          groupId,
        }) => ({
          id,
          collection,
          entityId,
          base,
          local,
          remote,
          ...(previousLocal ? { previousLocal } : {}),
          ...(groupId ? { groupId } : {}),
        }),
      ),
    };
  }
  return {
    workspace,
    recovery: recovery as Partial<
      Pick<
        LocalState,
        | 'baseline'
        | 'baselineHead'
        | 'flight'
        | 'conflicts'
        | 'joinBackups'
        | 'linkedWorkspaceId'
        | 'linkedRemoteKey'
      >
    > | null,
  };
}

/** Rehydrate common versions only for the workspace that produced them.
 * Keep them quarantined while offline, including across a second export. */
export function restoredProgress(
  workspace: Workspace,
  recovery: ReturnType<typeof parseBackup>['recovery'],
) {
  const linkedWorkspaceId =
    recovery?.linkedWorkspaceId ||
    recovery?.baseline?.manifest.workspaceId ||
    recovery?.flight?.captured.manifest.workspaceId ||
    null;
  const linkedRemoteKey = portableKey(recovery?.linkedRemoteKey);
  const scoped =
    !!linkedRemoteKey && linkedWorkspaceId === workspace.manifest.workspaceId;
  const headed =
    scoped &&
    recovery?.baseline &&
    recovery.baselineHead &&
    /^[A-Za-z0-9_-]{1,128}$/.test(recovery.baselineHead);
  const flight = scoped ? clone(recovery?.flight || null) : null;
  return {
    linkedWorkspaceId,
    linkedRemoteKey,
    baseline: headed ? clone(recovery.baseline!) : null,
    baselineHead: headed ? recovery.baselineHead! : null,
    flight,
    recoveryPending: !!(headed || flight),
    lastSyncedAt: null,
  };
}

/** A file is never a Git acknowledgement. Read both endpoints from the
 * selected repository. No history walk or checkout is required. */
export async function verifyProgress(
  local: Pick<
    LocalState,
    | 'linkedRemoteKey'
    | 'linkedWorkspaceId'
    | 'baseline'
    | 'baselineHead'
    | 'flight'
  >,
  key: string | null,
  id: string,
  live: Workspace | null,
  confirmed: Workspace | null,
) {
  const portable =
    key && local.linkedRemoteKey?.startsWith('git-local:')
      ? key.startsWith('git-local:')
        ? key
        : await (async () => {
            const bytes = new TextEncoder().encode(
              'lifelog-portable-remote\n' + key,
            );
            const hash = await crypto.subtle.digest('SHA-256', bytes);
            const hex = Array.from(new Uint8Array(hash), (b) =>
              b.toString(16).padStart(2, '0'),
            ).join('');
            return `git-local:${hex}`;
          })()
      : key;
  if (
    !portable ||
    portable !== local.linkedRemoteKey ||
    id !== local.linkedWorkspaceId ||
    live?.manifest.workspaceId !== id ||
    (local.baseline &&
      (!confirmed ||
        !local.baselineHead ||
        confirmed.manifest.workspaceId !== id ||
        !sameWorkspaceContent(local.baseline, confirmed)))
  )
    throw new AppError('backup.unverified');
}
