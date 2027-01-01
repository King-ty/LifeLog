import { validDay, legacyEntryPath } from './entry-path.ts';
import { SyncError } from './sync-error.ts';

export type GitFile = { path: string; sha: string; size?: number };
type GitNode = GitFile & { type: string };
export type GitListing = { truncated?: boolean; tree: GitNode[] };
// Git's canonical empty tree. A valid commit can reference this object even
// when the hosting service does not expose it through the trees endpoint.
export const EMPTY_GIT_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
export type TreeVersions = {
  key: string;
  head: string;
  root: string;
  folders: [string, string][];
  files: GitFile[];
};

const directory =
  /^(entries(\/\d{4}(\/\d{2})?)?|categories|tags|tasks|notes|plans|plan-series|projects|project-budgets|habits|habit-logs|templates)$/;
export const dataPath = (path: string) =>
  path === 'manifest.json' ||
  path === 'preferences.json' ||
  /^(entries\/\d{4}\/\d{2}|categories|tags|tasks|notes|plans|plan-series|projects|project-budgets|habits|habit-logs|templates)\/[^/]+\.json$/.test(
    path,
  );
const validOid = (x: unknown): x is string =>
  typeof x === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(x);
function invalid(): never {
  throw new SyncError('sync.invalidSnapshot', 'blocked');
}
function supportedDay(path: string) {
  return (
    !path.startsWith('entries/') ||
    !path.endsWith('.json') ||
    validDay(path.slice(8, -5))
  );
}
function validateNode(node: GitNode, path: string, reviewLegacy: boolean) {
  const legacy = legacyEntryPath.test(path);
  if (legacy && !reviewLegacy)
    throw new SyncError('migration.remoteRequired', 'blocked');
  if (
    !path ||
    (!legacy && !supportedDay(path)) ||
    path.split('/').some((n) => n === '..' || n === '.' || !n) ||
    !validOid(node.sha) ||
    (node.size !== undefined &&
      (!Number.isSafeInteger(node.size) || node.size < 0))
  )
    invalid();
  if (/^(conflicts|resolutions)(\/|$)/.test(path))
    throw new Error(
      '此仓库包含预览版尚不支持的远端冲突协议，请使用完整兼容客户端',
    );
  if (
    (directory.test(path) && node.type !== 'tree') ||
    (dataPath(path) && node.type !== 'blob')
  )
    invalid();
}

export function validVersions(value: TreeVersions, key: string) {
  if (
    !value ||
    value.key !== key ||
    !validOid(value.head) ||
    !validOid(value.root) ||
    !Array.isArray(value.files) ||
    !Array.isArray(value.folders)
  )
    return false;
  const names = new Set<string>();
  for (const { path, sha } of value.files) {
    if (
      !dataPath(path) ||
      !supportedDay(path) ||
      !validOid(sha) ||
      names.has(path)
    )
      return false;
    names.add(path);
  }
  for (const [path, sha] of value.folders) {
    if (!directory.test(path) || !validOid(sha) || names.has(path))
      return false;
    names.add(path);
  }
  return true;
}

/** Read the initial inventory in a single request. Subsequent inventories
 * descend only into changed directories. A flat provider has no directory
 * identities, so keep using its recursive result. Never infer removals from a
 * truncated or ambiguous response. */
export async function listDataTree(
  key: string,
  head: string,
  root: string,
  load: (oid: string, recursive: boolean) => Promise<GitListing>,
  previous: TreeVersions | null,
  recursiveFirst = true,
  reviewLegacy = false,
): Promise<TreeVersions> {
  if (!validOid(root) || !validOid(head)) invalid();
  const prior = previous && validVersions(previous, key) ? previous : null;
  if (prior?.root === root && prior.folders.length) return { ...prior, head };
  const known = new Map(prior?.folders);
  const result: TreeVersions = { key, head, root, files: [], folders: [] };
  const seen = new Set<string>();
  function accept(node: GitNode, path: string) {
    if (seen.has(path)) invalid();
    seen.add(path);
    validateNode(node, path, reviewLegacy);
    if (node.type === 'tree' && directory.test(path)) {
      result.folders.push([path, node.sha]);
      return true;
    }
    if (node.type === 'blob' && dataPath(path))
      result.files.push({
        path,
        sha: node.sha,
        ...(node.size === undefined ? {} : { size: node.size }),
      });
    return false;
  }
  const folders = new Map<string, [string, string][]>();
  const files = new Map<string, GitFile[]>();
  const parent = (name: string) =>
    name.slice(0, Math.max(0, name.lastIndexOf('/')));
  if (prior && known.size) {
    for (const item of prior.folders) {
      const prefix = parent(item[0]);
      if (!folders.has(prefix)) folders.set(prefix, []);
      folders.get(prefix)!.push(item);
    }
    for (const item of prior.files) {
      const prefix = parent(item.path);
      if (!files.has(prefix)) files.set(prefix, []);
      files.get(prefix)!.push(item);
    }
  }
  function reuse(path: string) {
    for (const file of files.get(path) || [])
      accept({ ...file, type: 'blob' }, file.path);
    for (const [name, sha] of folders.get(path) || []) {
      accept({ path: name, sha, type: 'tree' }, name);
      reuse(name);
    }
  }
  async function descend(
    prefix: string,
    oid: string,
    recursive: boolean,
  ): Promise<void> {
    if (oid === EMPTY_GIT_TREE) return;
    const tree = await load(oid, recursive);
    if (!Array.isArray(tree?.tree)) invalid();
    if (tree.truncated) {
      if (recursive && tree.tree.some((e) => e?.type === 'tree'))
        return descend('', oid, false);
      throw new SyncError('sync.treeTruncated', 'blocked');
    }
    for (const node of tree.tree) {
      if (
        !node ||
        typeof node.path !== 'string' ||
        (!recursive && node.path.includes('/'))
      )
        invalid();
      const path = prefix + node.path;
      if (accept(node, path) && !recursive) {
        if (known.get(path) === node.sha) reuse(path);
        else await descend(path + '/', node.sha, false);
      }
    }
  }
  await descend('', root, recursiveFirst && !known.size);
  return result;
}

/** Compare two local Git commits even when the disposable inventory is absent.
 * The returned file lists are partial and must never be persisted as inventories.
 * Unchanged directories require no expansion. */
export async function changedDays(
  previous: string,
  current: string,
  load: (oid: string) => Promise<GitListing>,
  limit = Number.POSITIVE_INFINITY,
) {
  if (!validOid(previous) || !validOid(current)) invalid();
  const before: GitFile[] = [],
    after: GitFile[] = [];
  let reads = 0;
  async function children(prefix: string, id?: string) {
    const nodes = new Map<string, GitNode>();
    if (!id || id === EMPTY_GIT_TREE) return nodes;
    const page = await load(id);
    if (!Array.isArray(page?.tree) || page.truncated) invalid();
    for (const node of page.tree) {
      if (
        !node ||
        typeof node.path !== 'string' ||
        !node.path ||
        node.path.includes('/')
      )
        invalid();
      const path = prefix + node.path;
      if (nodes.has(path)) invalid();
      validateNode(node, path, false);
      nodes.set(path, node);
    }
    return nodes;
  }
  async function visit(
    prefix: string,
    older?: string,
    newer?: string,
  ): Promise<boolean> {
    if (++reads > limit * 3 + 2) return false;
    const a = await children(prefix, older);
    const b = await children(prefix, newer);
    if (!prefix && (!a.has('manifest.json') || !b.has('manifest.json')))
      return false;
    for (const path of new Set([...a.keys(), ...b.keys()])) {
      const left = a.get(path),
        right = b.get(path);
      if (left?.sha === right?.sha) continue;
      const folder = directory.test(path);
      if (!folder && !dataPath(path)) continue;
      if (path !== 'entries' && !path.startsWith('entries/')) return false;
      if (folder) {
        if (!(await visit(path + '/', left?.sha, right?.sha))) return false;
      } else {
        if (left) before.push({ ...left, path });
        if (right) after.push({ ...right, path });
        if (before.length > limit || after.length > limit) return false;
      }
    }
    return true;
  }
  return (await visit('', previous, current)) ? { before, after } : null;
}
