import type { ErrorDescriptor } from './errors.ts';
import { createWorkspace, uid, type Workspace, type Conflict } from './core.ts';
import type { RemoteConfig } from './remote-target.ts';
export type {
  GitRemote,
  GitUrlRemote,
  HostedRemote,
  LocalPathRemote,
  RemoteConfig,
} from './remote-target.ts';
export type Flight = {
  batchId: string;
  expectedHead: string;
  remoteKey?: string;
  captured: Workspace;
  sent: Workspace;
  upload?: import('./github-upload.ts').UploadProgress;
};
// Only an upload into a repository with no workspace can use this journal.
// The accepted immutable commit supplies its own common base on recovery.
export type InitialUpload = Pick<
  Flight,
  'batchId' | 'expectedHead' | 'upload'
> & {
  remoteKey: string;
  workspaceId: string;
  checksum: string;
  publishing: boolean;
};
export type DownloadProgress = {
  key: string;
  head: string;
  total: number;
  downloaded: number;
  oldest?: string;
  newest?: string;
  ready?: boolean;
};
export type LocalState = {
  version: 1;
  revision: number;
  /** Count of known remote bodies still unavailable on this device. */
  historyRemaining?: number;
  historyProgress?: DownloadProgress;
  syncOwner?: string | null;
  /** CLI automation ledger (local-only metadata, opaque to GUI clients). */
  agentReceipts?: { sequence: number; rows: unknown[] };
  workspace: Workspace;
  deviceId: string;
  entryUndo?: import('./entry-organizer.ts').EntryUndo | null;
  widgetSettings?: import('./display-privacy.ts').WidgetSettings;
  habitWidgetReceipts?: import('./widget-habits.ts').HabitWidgetReceipt[];
  remote: RemoteConfig | null;
  nativeRemoteUrl?: string;
  baseline: Workspace | null;
  baselineHead: string | null;
  /** Restored progress cannot authorize a write until a fresh repository read. */
  recoveryPending?: boolean;
  conflicts: Conflict[];
  lastSyncedAt: string | null;
  flight: Flight | null;
  initialUpload?: InitialUpload;
  autoSync?: boolean;
  approvedTarget?: import('./workspace-review.ts').UploadApproval;
  localRevision?: number;
  linkedWorkspaceId?: string | null;
  linkedRemoteKey?: string | null;
  connectionRevision?: number;
  nextAutoAttemptAt?: number;
  autoBlocked?: string | null;
  autoBlockedError?: ErrorDescriptor | null;
  autoFailures?: number;
  /** Maintained by stores that keep `baseline` out of the hot record, so
   * workspaceDirty() stays O(1) without loading the baseline copy. */
  dirty?: boolean;
  joinBackups?: {
    id: string;
    createdAt: string;
    workspace: Workspace;
    baseline: Workspace | null;
    targetWorkspaceId: string;
  }[];
};
export function initialState(): LocalState {
  return {
    version: 1,
    revision: 0,
    workspace: createWorkspace(),
    deviceId: uid(),
    remote: null,
    baseline: null,
    baselineHead: null,
    conflicts: [],
    lastSyncedAt: null,
    flight: null,
    autoSync: true,
    localRevision: 0,
  };
}
