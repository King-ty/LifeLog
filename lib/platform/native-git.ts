import type { GitCommit } from '../github-snapshot.ts';
import type { Change } from '../github-upload.ts';
import type { GitListing } from '../git-tree.ts';
import type { RemoteConfig } from '../local-state.ts';
import { batches } from '../sync-batches.ts';
import { SyncError } from '../sync-error.ts';
import type { NativeInvoke } from './native-store.ts';

const oid = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const destination = ({ provider, owner, repo, branch }: RemoteConfig) => ({
  provider,
  owner,
  repo,
  branch,
});
const key = (target: RemoteConfig) => JSON.stringify(destination(target));
type Receipt =
  | { oid: string; rejected?: undefined }
  | { rejected: string; oid?: undefined };
type Tip = { head: string; tree: string };
type Update = {
  status: 'ok' | 'stale' | 'unavailable' | 'rejected' | 'uncertain';
  oid?: string;
};

export function createNativeGit(invoke: NativeInvoke) {
  // No token in a closure, persistent ref or cache identity. Revalidate the
  // provider, repository and branch on both sides of the platform boundary.
  let current: { key: string; tip: Tip } | undefined;
  const call = <T>(command: Record<string, unknown>, target?: RemoteConfig) =>
    invoke<T>('git_cache', {
      operation: { target: target ? destination(target) : null, command },
    });
  function objects(config: RemoteConfig) {
    if (!current || current.key !== key(config)) return;
    const tip = current.tip;
    return {
      tip,
      async commit(id: string) {
        if (!oid(id)) return;
        const commit = await call<GitCommit>(
          { op: 'commit', oid: id },
          config,
        ).catch(() => undefined);
        return oid(commit?.tree?.sha) && typeof commit?.message === 'string'
          ? commit
          : undefined;
      },
      async tree(id: string): Promise<GitListing> {
        const rows: GitListing['tree'] = [];
        while (true) {
          const page = await call<GitListing & { more: boolean }>(
            { op: 'tree', oid: id, offset: rows.length },
            config,
          );
          if (
            !Array.isArray(page?.tree) ||
            page.tree.length > 512 ||
            typeof page.more !== 'boolean' ||
            (!page.tree.length && page.more)
          )
            throw new SyncError('sync.invalidSnapshot', 'blocked');
          rows.push(...page.tree);
          if (!page.more) return { tree: rows };
        }
      },
      async blobs(oids: string[]) {
        const result = await call<string[]>({ op: 'blobs', oids }, config);
        if (
          !Array.isArray(result) ||
          result.length !== oids.length ||
          result.some((row) => typeof row !== 'string')
        )
          throw new SyncError('sync.invalidSnapshot', 'blocked');
        return result;
      },
    };
  }
  return {
    objects,
    async fetch(config: RemoteConfig, token: string) {
      current = undefined;
      const tip = await call<Tip>({ op: 'fetch', token }, config).catch(
        () => null,
      );
      if (!oid(tip?.head) || !oid(tip?.tree)) return;
      current = { key: key(config), tip };
      return tip.head;
    },
    async commit(
      config: RemoteConfig,
      token: string,
      head: string,
      batch: string,
      changes: Change[],
      check: () => Promise<void>,
      upgrade = false,
    ): Promise<Receipt | null> {
      if (objects(config)?.tip.head !== head || !changes.length) return null;
      let first = true;
      for (const page of batches(
        changes,
        (c) => ('content' in c ? c.content.length * 3 : 128),
        100,
      )) {
        await check();
        const rows = page.map((c) => ({
          path: c.path,
          content: 'content' in c ? c.content : null,
        }));
        const staged = await call<{ tree: string }>(
          {
            op: 'stage',
            head,
            batch,
            first,
            changes: rows,
            ...(upgrade ? { upgrade } : {}),
          },
          config,
        ).catch(() => null);
        if (!oid(staged?.tree)) return null; // Immutable objects only, no branch write.
        first = false;
      }
      await check();
      const reply = await call<Update>(
        { op: 'push', head, batch, token },
        config,
      ).catch(() => null);
      if (reply?.status === 'ok' && oid(reply.oid)) return { oid: reply.oid };
      if (reply?.status === 'stale')
        return { rejected: 'expected head changed' };
      if (reply?.status === 'unavailable') return null; // No update was negotiated.
      if (reply?.status === 'rejected')
        throw new SyncError('sync.gitRejected', 'blocked');
      // An IPC exception or missing acknowledgement can happen after receive-pack
      // accepted the update. The existing pending flight owns recovery.
      throw new SyncError('sync.publishUncertain', 'retry');
    },
    async bytes() {
      const value = await call<number>({ op: 'size' }).catch(() => null);
      return typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= 0
        ? value
        : null;
    },
    async clear() {
      current = undefined;
      return (await call<number>({ op: 'clear' })) === 0;
    },
  };
}
export type NativeGit = ReturnType<typeof createNativeGit>;
