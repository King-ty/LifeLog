import { AppError } from './errors.ts';

/** Hosted GitHub/Gitee repository (legacy serialized shape has no `kind`). */
export type HostedRemote = {
  provider: 'github' | 'gitee';
  owner: string;
  repo: string;
  branch: string;
  kind?: 'hosted';
};
/** A local git repository folder picked by the user (desktop/CLI hosts). */
export type LocalPathRemote = {
  kind: 'path';
  path: string;
  branch: string;
};
/** Custom git endpoint (SSH agent on desktop, or HTTPS via git credential helpers). */
export type GitUrlRemote = { kind: 'url'; url: string; branch: string };
export type GitRemote = LocalPathRemote | GitUrlRemote;
export type RemoteConfig = HostedRemote | GitRemote;

export function isHostedRemote(
  remote: RemoteConfig | null | undefined,
): remote is HostedRemote {
  return (
    !!remote &&
    (remote.kind === undefined || remote.kind === 'hosted') &&
    'provider' in remote &&
    (remote.provider === 'github' || remote.provider === 'gitee') &&
    typeof remote.owner === 'string' &&
    typeof remote.repo === 'string'
  );
}

export function isGitRemote(
  remote: RemoteConfig | null | undefined,
): remote is GitRemote {
  return (
    !!remote &&
    (remote.kind === 'path' || remote.kind === 'url') &&
    typeof remote.branch === 'string'
  );
}

/** Hosted-only API entry points take this guard so git-only targets can never
 * fall through to REST requests (fails closed, even from untyped callers). */
export function requireHostedRemote(remote: RemoteConfig): HostedRemote {
  if (!isHostedRemote(remote)) throw new AppError('sync.apiUnavailable');
  return remote;
}

const trimSlashes = (path: string) => path.replace(/\/+$/, '');
const trimBranch = (branch: string) => branch.trim();

/** Stable workspace identity for sync state/approvals. Hosted keys keep the
 * exact legacy format; local keys are case-preserving (case-sensitive paths). */
export function remoteIdentityKey(
  remote: RemoteConfig | null | undefined,
): string {
  if (!remote) return '';
  if (isHostedRemote(remote))
    return `${remote.provider}:${remote.owner.toLowerCase()}/${remote.repo.toLowerCase()}:${trimBranch(remote.branch)}`;
  if (remote.kind === 'path')
    return `git-path:${trimSlashes(remote.path.trim())}#${trimBranch(remote.branch)}`;
  return `git-url:${remote.url.trim()}#${trimBranch(remote.branch)}`;
}

/** Wire target passed to the native git-cache transport (hosted format unchanged). */
export function nativeGitTarget(remote: RemoteConfig): Record<string, string> {
  if (isHostedRemote(remote))
    return {
      provider: remote.provider,
      owner: remote.owner,
      repo: remote.repo,
      branch: remote.branch,
    };
  if (remote.kind === 'path')
    return { kind: 'path', path: remote.path, branch: remote.branch };
  return { kind: 'url', url: remote.url, branch: remote.branch };
}

/** Compact descriptor persisted in native workspace metadata (hosted keeps its
 * URL shape so existing installs read it unchanged). */
export function persistedRemote(remote: RemoteConfig): {
  kind?: 'path' | 'url';
  url: string;
  branch: string;
} {
  if (isHostedRemote(remote))
    return {
      url: `https://${remote.provider}.com/${remote.owner}/${remote.repo}.git`,
      branch: remote.branch,
    };
  if (remote.kind === 'path')
    return { kind: 'path', url: remote.path, branch: remote.branch };
  return { kind: 'url', url: remote.url, branch: remote.branch };
}

export function remoteFromPersisted(meta: unknown): RemoteConfig | null {
  if (!meta || typeof meta !== 'object') return null;
  const r = meta as { kind?: unknown; url?: unknown; branch?: unknown };
  if (typeof r.branch !== 'string' || typeof r.url !== 'string') return null;
  if (r.kind === 'path' && r.url.startsWith('/'))
    return { kind: 'path', path: r.url, branch: r.branch };
  if (r.kind === 'path' && /^[A-Za-z]:[\\/]/.test(r.url))
    return { kind: 'path', path: r.url, branch: r.branch };
  if (r.kind === 'url') return { kind: 'url', url: r.url, branch: r.branch };
  return null;
}

export function describeRemote(remote: RemoteConfig): string {
  if (isHostedRemote(remote))
    return `${remote.provider}:${remote.owner}/${remote.repo}#${remote.branch}`;
  if (remote.kind === 'path') return `${remote.path}#${remote.branch}`;
  return `${remote.url}#${remote.branch}`;
}

/** Portable backup linkage key: hosted keys stay unchanged; local/URL remotes
 * become a one-way hash (accepted by portableKey without leaking paths/URLs). */
export async function portableIdentityKey(
  remote: RemoteConfig | null | undefined,
): Promise<string | null> {
  const key = remoteIdentityKey(remote);
  if (!key) return null;
  if (/^(github|gitee):/.test(key)) return key;
  return hashedPortableKey(key);
}

async function hashedPortableKey(key: string): Promise<string> {
  const bytes = new TextEncoder().encode('lifelog-portable-remote\n' + key);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  return `git-local:${hex}`;
}

/** Identity-key equivalence including one-way portable hashes (from backups). */
export async function remoteKeysEquivalent(
  a?: string | null,
  b?: string | null,
): Promise<boolean> {
  if (!a || !b) return !a && !b;
  if (a === b) return true;
  const [ha, hb] = await Promise.all([
    !a.startsWith('git-local:') && !/^(github|gitee):/.test(a)
      ? hashedPortableKey(a)
      : null,
    !b.startsWith('git-local:') && !/^(github|gitee):/.test(b)
      ? hashedPortableKey(b)
      : null,
  ]);
  return (ha !== null && ha === b) || (hb !== null && hb === a);
}
