import { AppError } from './errors.ts';
import { DAY_FEATURE } from './entry-path.ts';
import type { LocalState, RemoteConfig } from './local-state.ts';
import { getPlatform } from './platform/index.ts';
import type {
  GitInspection,
  GitInspectionState,
  NativeGit,
} from './platform/native-git.ts';
import { remoteIdentityKey } from './remote-target.ts';
import { SyncError } from './sync-error.ts';
import {
  needsApproval,
  type UploadApproval,
  type WorkspaceReview,
} from './workspace-review.ts';

export type GitTargetKind =
  | 'ours'
  | 'upgradable'
  | 'empty'
  | 'foreign'
  | 'unsupported'
  | 'unavailable';

export type GitTarget = {
  kind: GitTargetKind;
  state: GitInspectionState;
};

export function gitPort(): NativeGit {
  const git = getPlatform().git;
  if (!git) throw new AppError('sync.unsupportedEndpoint');
  return git;
}

function manifestFormat(info: GitInspection): {
  format?: unknown;
  schemaVersion?: unknown;
  features: string[];
} | null {
  if (typeof info.manifest !== 'string') return null;
  try {
    const value = JSON.parse(info.manifest);
    if (!value || typeof value !== 'object') return null;
    return {
      format: value.format,
      schemaVersion: value.schemaVersion,
      features: Array.isArray(value.requiredFeatures)
        ? value.requiredFeatures.filter((f: unknown) => typeof f === 'string')
        : [],
    };
  } catch {
    return null;
  }
}

/** Reuse the Rust inspection, then classify against this client's format rules. */
export function classifyGitTarget(info: GitInspection): GitTarget {
  switch (info.state) {
    case 'empty-dir':
    case 'empty-repo':
    case 'empty-branch':
      return { kind: 'empty', state: info.state };
    case 'not-git':
    case 'foreign':
      return { kind: 'foreign', state: info.state };
    case 'unsupported':
    case 'unavailable':
      return { kind: info.state, state: info.state };
    case 'ours':
      break;
  }
  const manifest = manifestFormat(info);
  if (!manifest || manifest.format !== 'timelog')
    return { kind: 'foreign', state: info.state };
  if (manifest.schemaVersion !== 1)
    return { kind: 'unsupported', state: info.state };
  return {
    kind: manifest.features.includes(DAY_FEATURE) ? 'ours' : 'upgradable',
    state: info.state,
  };
}

export async function inspectGitTarget(
  config: RemoteConfig,
): Promise<GitTarget> {
  return classifyGitTarget(await gitPort().inspect(config));
}

export function gitTargetFailure(kind: GitTargetKind): Error | null {
  switch (kind) {
    case 'foreign':
      return new AppError('sync.foreignRepository');
    case 'unsupported':
      return new AppError('sync.unsupportedEndpoint');
    case 'unavailable':
      return new SyncError('sync.gitUnavailable', 'retry');
    default:
      return null;
  }
}

/** Review & approval for git-only targets (local path / custom git URL).
 * Never calls a hosting API; empty folders/branches require explicit review
 * before any initialization or first commit. */
export async function approveGitTarget({
  config,
  state,
  options,
  guardReviewed,
  merge = false,
  differentWorkspace = false,
  target: known,
  check,
  persist,
}: {
  config: RemoteConfig;
  state: LocalState;
  options: { review?: WorkspaceReview; signal?: AbortSignal };
  guardReviewed: () => Promise<void> | void;
  merge?: boolean;
  differentWorkspace?: boolean;
  target?: GitTarget;
  check: () => Promise<void>;
  persist: (approval: UploadApproval) => Promise<void>;
}): Promise<UploadApproval> {
  await check();
  const target = known ?? (await inspectGitTarget(config));
  await check();
  const failure = gitTargetFailure(target.kind);
  if (failure) throw failure;
  const approval: UploadApproval = {
    key: remoteIdentityKey(config),
    visibility: 'local',
  };
  const firstLink = needsApproval(state.approvedTarget, approval);
  if (firstLink || merge) {
    if (!options.review) throw new AppError('review.cancelled');
    if (firstLink && target.kind === 'empty') {
      await options.review(
        { kind: 'init-local', target: config },
        options.signal,
      );
    } else {
      await options.review(
        merge
          ? {
              kind: 'merge',
              target: config,
              original: state,
              visibility: 'local',
              ...(differentWorkspace ? { differentWorkspace: true } : {}),
            }
          : { kind: 'upload', target: config, visibility: 'local' },
        options.signal,
      );
    }
    await check();
    if (merge) await guardReviewed();
  }
  if (
    state.approvedTarget?.key !== approval.key ||
    state.approvedTarget.visibility !== approval.visibility
  ) {
    await persist(approval);
  }
  // Only a chosen empty/missing folder is initialized; an existing empty git
  // repository is already initialized (first push creates the branch).
  if (firstLink && target.state === 'empty-dir') {
    await check();
    await gitPort().initEmpty(config);
  }
  return approval;
}
