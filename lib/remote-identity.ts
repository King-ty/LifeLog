import type { RemoteConfig } from './local-state.ts';
// Repository identity is portable; credentials are not. Only accept identities
// this client could produce, including branches with slashes and Unicode.
export function githubRemoteFromKey(key?: string | null): RemoteConfig | null {
  const match =
    /^(github|gitee):([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+):(.+)$/.exec(key || '');
  if (!match || match[0] !== key) return null;
  const [, provider, owner, repo, branch] = match;
  if (provider === 'github' && owner.includes('_')) return null;
  if (
    repo === '.' ||
    repo === '..' ||
    /\s/u.test(branch) ||
    Array.from(branch).some(
      (char) =>
        char.charCodeAt(0) < 32 ||
        char.charCodeAt(0) === 127 ||
        '~^:?*[\\'.includes(char),
    ) ||
    branch.includes('..') ||
    branch.includes('@{') ||
    branch === '@' ||
    branch
      .split('/')
      .some(
        (part) =>
          !part ||
          part.startsWith('.') ||
          part.endsWith('.') ||
          part.endsWith('.lock'),
      )
  )
    return null;
  return {
    provider: provider as RemoteConfig['provider'],
    owner,
    repo,
    branch,
  };
}

// Non-hosted CLI repositories use a one-way identifier. File paths, remote
// URLs and credential-bearing origins must never be serialized into backups.
export function portableKey(value?: string | null) {
  return value &&
    (githubRemoteFromKey(value) || /^git-local:[a-f0-9]{64}$/.test(value))
    ? value
    : null;
}
