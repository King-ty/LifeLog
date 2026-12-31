import { createWorkspace, type Workspace } from './core.ts';
import { collections } from './merge-base.ts';
import { sameContent } from './content-equal.ts';
import type { LocalState, RemoteConfig } from './local-state.ts';
import { AppError } from './errors.ts';

export type Visibility = 'private' | 'public' | 'unknown' | 'local';
export type UploadApproval = { key: string; visibility: Visibility };
export type ReviewRequest =
  | {
      kind: 'upgrade';
      target: RemoteConfig;
      visibility: Visibility;
      count: number;
      days: number;
    }
  | { kind: 'upload'; target: RemoteConfig; visibility: Visibility }
  | {
      kind: 'merge';
      target: RemoteConfig;
      visibility: Visibility;
      original: LocalState;
      /** True when this review covers joining/moving to another workspace. */
      differentWorkspace?: boolean;
    }
  | { kind: 'replace'; target: RemoteConfig; original: LocalState }
  /** Explicit confirmation before initializing an empty local git folder. */
  | { kind: 'init-local'; target: RemoteConfig }
  | { kind: 'organize'; count: number; original: LocalState };
export type WorkspaceReview = (
  request: ReviewRequest,
  signal?: AbortSignal,
) => Promise<void>;

export function hasUserData(w: Workspace) {
  if (collections.some((k) => k !== 'categories' && w[k].length)) return true;
  const defaults = createWorkspace();
  const strip = (c: Workspace['categories'][number]) => {
    const {
      id: _id,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...fields
    } = c;
    return fields;
  };
  // Native files are enumerated by ID. Compare defaults independent of order.
  const shape = (workspace: Workspace) =>
    workspace.categories
      .map(strip)
      .sort((a, b) => a.name.localeCompare(b.name));
  return (
    w.preferences.timezoneMode !== 'auto' ||
    w.preferences.weekStartsOn !== 1 ||
    !sameContent(shape(w), shape(defaults))
  );
}
export function repositoryVisibility(info: unknown): Visibility {
  if (!info || typeof info !== 'object') return 'unknown';
  const r = info as {
    private?: unknown;
    visibility?: unknown;
    public?: unknown;
  };
  if (r.visibility === 'public' || r.public === true) return 'public';
  if (r.visibility === 'internal') return 'unknown';
  if (r.private === true || r.visibility === 'private') return 'private';
  return r.private === false ? 'public' : 'unknown';
}
export function needsApproval(
  current: UploadApproval | undefined,
  next: UploadApproval,
) {
  if (current?.key !== next.key) return true;
  if (current.visibility === next.visibility) return false;
  return next.visibility !== 'private';
}

export function guardReviewed(original: LocalState, current: LocalState) {
  if (
    current.revision !== original.revision ||
    current.workspace.manifest.workspaceId !==
      original.workspace.manifest.workspaceId ||
    (current.localRevision || 0) !== (original.localRevision || 0) ||
    (current.connectionRevision || 0) !== (original.connectionRevision || 0)
  )
    throw new AppError('backup.staleReview');
}
