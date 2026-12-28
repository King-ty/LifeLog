import { expandRecovery } from './merge-base.ts';
import { validateWorkspace } from './core.ts';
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
      !f.batchId ||
      typeof f.expectedHead !== 'string'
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
