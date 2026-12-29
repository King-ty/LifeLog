import { portableKey } from './remote-identity.ts';
import { expandRecovery } from './merge-base.ts';
import { clone, validateWorkspace, type Workspace } from './core.ts';
import type { LocalState } from './local-state.ts';
import { AppError } from './errors.ts';

/** Shared with src-tauri/src/backups.rs. Snapshots never enter the Git tree. */
export const BACKUP_INTERVAL_MS = 15 * 60 * 1000;
export const BACKUP_LIMIT = 30;
export const BACKUP_DAILY_DAYS = 14;
export const BACKUP_WEEKLY_WEEKS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
export type BackupInfo = {
  id: string;
  createdAt: string;
  entries: number;
  bytes: number;
};

const ID_PATTERN =
  /^\d{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;
export function isBackupId(id: unknown): id is string {
  return typeof id === 'string' && ID_PATTERN.test(id);
}

export function nextBackupTimestamp(
  backups: Pick<BackupInfo, 'id'>[],
  now = Date.now(),
) {
  // Keep creation order in the existing ID format, including multiple backups
  // in one millisecond and corrected clocks. Older clients sort these IDs too.
  const latest = backups.reduce(
    (time, snapshot) =>
      isBackupId(snapshot.id)
        ? Math.max(time, Number(snapshot.id.slice(0, 13)))
        : time,
    -1,
  );
  const timestamp = Math.max(now, latest + 1);
  if (
    !Number.isSafeInteger(timestamp) ||
    timestamp < 0 ||
    timestamp > 9_999_999_999_999
  )
    throw new AppError('backup.invalid');
  return timestamp;
}

export function shouldCreateBackup(
  backups: Pick<BackupInfo, 'id'>[],
  timestamp: number,
  force = false,
) {
  const latest = backups.reduce(
    (time, snapshot) => Math.max(time, Number(snapshot.id.slice(0, 13))),
    0,
  );
  // A corrected system clock must not disable backups indefinitely.
  return (
    force ||
    !latest ||
    timestamp < latest ||
    timestamp - latest >= BACKUP_INTERVAL_MS
  );
}

function backupTime(id: string) {
  if (!isBackupId(id)) return NaN;
  const time = Number(id.slice(0, 13));
  return Number.isSafeInteger(time) ? time : NaN;
}

/** Keep the newest BACKUP_LIMIT snapshots, plus the newest snapshot of each UTC
 * day for 14 days and of each 7-day bucket for the next 8 weeks, relative to
 * the newest snapshot. Pure in the ID list so clock rollback stays safe. */
export function expiredBackupIds(backups: Pick<BackupInfo, 'id'>[]) {
  const sorted = backups
    .map(({ id }) => id)
    .sort()
    .reverse();
  if (sorted.length <= BACKUP_LIMIT) return [];
  const newest = backupTime(sorted[0]);
  const newestDay = Math.floor(newest / DAY_MS);
  const weeklyDays = BACKUP_DAILY_DAYS + BACKUP_WEEKLY_WEEKS * 7;
  const keep = new Set<string>();
  const buckets = new Set<string>();
  sorted.forEach((id, index) => {
    if (index < BACKUP_LIMIT) keep.add(id);
    const time = backupTime(id);
    if (!Number.isFinite(time) || !Number.isFinite(newest)) return;
    const day = Math.floor(time / DAY_MS);
    const age = newestDay - day;
    const bucket =
      age < BACKUP_DAILY_DAYS
        ? 'd' + day
        : age < weeklyDays
          ? 'w' + Math.floor(day / 7)
          : null;
    if (bucket && !buckets.has(bucket)) {
      buckets.add(bucket);
      keep.add(id);
    }
  });
  return sorted.filter((id) => !keep.has(id));
}

// An imported upload plan must never be resumed verbatim. The batch marker
// and both snapshots suffice to verify the receipt, then replan any unsent work.
export function portableFlight(f: LocalState['flight'] | undefined) {
  return f
    ? {
        batchId: f.batchId,
        expectedHead: f.expectedHead,
        captured: f.captured,
        sent: f.sent,
      }
    : null;
}
// The archive writer only borrows this revision while streaming its pages.
// Legacy internal checkpoints need an independent copy.
export function localBackup(...args: Parameters<typeof portableDocument>) {
  return clone(portableDocument(...args));
}

export function portableDocument(
  workspace: Workspace,
  metadata: Partial<
    Pick<
      LocalState,
      | 'baseline'
      | 'baselineHead'
      | 'conflicts'
      | 'flight'
      | 'joinBackups'
      | 'linkedWorkspaceId'
      | 'linkedRemoteKey'
    >
  > | null,
  exportedAt = new Date().toISOString(),
) {
  validateWorkspace(workspace);
  const meta = {
    baseline: metadata?.baseline,
    baselineHead: metadata?.baselineHead,
    flight: metadata?.flight,
    conflicts: metadata?.conflicts,
    joinBackups: metadata?.joinBackups,
    linkedWorkspaceId: metadata?.linkedWorkspaceId,
    linkedRemoteKey: metadata?.linkedRemoteKey,
  };
  expandRecovery(workspace, meta);
  // Deliberate allowlist: no device IDs, credentials, remote URLs or sync locks.
  return {
    format: 'timeflow-backup',
    version: 1,
    exportedAt,
    workspace,
    recovery: {
      baseline: meta.baseline || null,
      baselineHead: meta.baselineHead || null,
      conflicts: meta.conflicts || [],
      flight: portableFlight(meta.flight),
      joinBackups: meta.joinBackups || [],
      linkedWorkspaceId:
        meta.linkedWorkspaceId || meta.baseline?.manifest.workspaceId || null,
      linkedRemoteKey: portableKey(
        meta.flight?.remoteKey || meta.linkedRemoteKey,
      ),
    },
  };
}
