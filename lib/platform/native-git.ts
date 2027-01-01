import { AppError } from '../errors.ts';
import type { GitCommit } from '../github-snapshot.ts';
import type { Change } from '../github-upload.ts';
import type { GitListing } from '../git-tree.ts';
import type { RemoteConfig } from '../local-state.ts';
import { nativeGitTarget, remoteIdentityKey } from '../remote-target.ts';
import { batches } from '../sync-batches.ts';
import { SyncError } from '../sync-error.ts';
import type { NativeInvoke } from './native-store.ts';

const oid = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const destination = (target: RemoteConfig) => nativeGitTarget(target);
const key = (target: RemoteConfig) => remoteIdentityKey(target);
// Large first uploads replay validated pages from temporary storage. A
// native staging failure can still use the same source on a hosted API.
type Changes = Change[] | (() => AsyncIterable<Change[]>);
type Receipt =
  { oid: string; rejected?: undefined } | { rejected: string; oid?: undefined };
type Tip = { head: string; tree: string };
type Update = {
  status: 'ok' | 'stale' | 'unavailable' | 'rejected' | 'uncertain';
  oid?: string;
  detail?: string;
};

export type GitInspectionState =
  | 'empty-dir'
  | 'not-git'
  | 'empty-repo'
  | 'empty-branch'
  | 'ours'
  | 'foreign'
  | 'unsupported'
  | 'unavailable';
export type GitInspection = {
  kind: 'hosted' | 'path' | 'url';
  state: GitInspectionState;
  hasBranch: boolean;
  sshSupported: boolean;
  exists?: boolean;
  isBare?: boolean;
  head?: string;
  tree?: string;
  manifest?: string | null;
  format?: string | null;
  workspaceId?: string | null;
  requiredFeatures?: string[];
  dataFiles?: number;
  hasPreferences?: boolean;
  foreignPaths?: string[];
};
export type GitFetchResult =
  { status: 'ok'; head: string; tree: string } | { status: 'empty' };
export type GitPushResult =
  | { status: 'ok'; oid: string }
  | { status: 'rejected'; reason: string }
  | { status: 'unavailable' };

const STATES: readonly GitInspectionState[] = [
  'empty-dir',
  'not-git',
  'empty-repo',
  'empty-branch',
  'ours',
  'foreign',
  'unsupported',
  'unavailable',
];

function nativeCode(error: unknown): string | undefined {
  const text =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : '';
  return /\bgit\.[A-Za-z]+(?:\.[A-Za-z]+)?\b/.exec(text)?.[0];
}

/** Map a transport rejection to a structured error; never echoes remote text. */
export function gitTargetError(error: unknown): Error {
  switch (nativeCode(error)) {
    case 'git.notRepository':
    case 'git.targetNotEmpty':
      return new AppError('sync.foreignFolder');
    case 'git.foreignRepository':
      return new AppError('sync.foreignRepository');
    case 'git.unsupported':
    case 'git.nonBareUnsupported':
      return new AppError('sync.unsupportedEndpoint');
    case 'git.branchExists':
    case 'git.branchMissing':
      return new AppError('sync.branchStateChanged');
    case 'git.pathTooLong':
      return new AppError('sync.pathTooLong');
    default: {
      const transport = nativeCode(error);
      return new SyncError(
        'sync.gitUnavailable',
        'retry',
        0,
        transport ? { transport } : {},
      );
    }
  }
}

export function createNativeGit(invoke: NativeInvoke) {
  // No token in a closure, persistent ref or cache identity. Revalidate the
  // target and branch on both sides of the platform boundary.
  // `tip` is undefined when the fetched branch is still empty (git-only init).
  let current: { key: string; tip?: Tip } | undefined;
  const call = <T>(command: Record<string, unknown>, target?: RemoteConfig) =>
    invoke<T>('git_cache', {
      operation: { target: target ? destination(target) : null, command },
    });
  function objects(config: RemoteConfig) {
    const tip = current?.key === key(config) ? current.tip : undefined;
    if (!tip) return;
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
  async function stage(
    config: RemoteConfig,
    head: string,
    batch: string,
    changes: Changes,
    check: () => Promise<void>,
    upgrade: boolean,
    init = false,
  ): Promise<boolean> {
    let first = true;
    const pages =
      typeof changes === 'function'
        ? changes()
        : batches(
            changes,
            (c) => ('content' in c ? c.content.length * 3 : 128),
            100,
          );
    for await (const page of pages) {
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
          ...(init ? { init } : {}),
        },
        config,
      ).catch((error) => {
        const mapped = gitTargetError(error);
        if (mapped instanceof SyncError) return null;
        throw mapped;
      });
      if (!staged) return false;
      if (!oid(staged.tree)) return false;
      first = false;
    }
    return !first;
  }
  async function push(
    config: RemoteConfig,
    token: string,
    head: string | null,
    batch: string,
    check: () => Promise<void>,
    gitOnly: boolean,
  ): Promise<GitPushResult> {
    await check();
    const reply = await call<Update>(
      {
        op: 'push',
        head: head ?? '',
        batch,
        token,
        ...(head === null ? { init: true } : {}),
      },
      config,
    ).catch((error) => {
      if (gitOnly) {
        const mapped = gitTargetError(error);
        if (mapped instanceof AppError) throw mapped;
        return undefined;
      }
      // Hosted IPC failure: receipt may already be accepted; flight owns recovery.
      throw new SyncError('sync.publishUncertain', 'retry');
    });
    if (gitOnly && reply === undefined)
      throw new SyncError('sync.gitUnavailable', 'retry');
    if (reply?.status === 'ok' && oid(reply.oid))
      return { status: 'ok', oid: reply.oid };
    if (reply?.status === 'stale')
      return { status: 'rejected', reason: 'expected head changed' };
    if (reply?.status === 'unavailable') return { status: 'unavailable' };
    if (reply?.status === 'rejected') {
      if (gitOnly && reply.detail === 'git.nonBareUnsupported')
        throw new AppError('sync.unsupportedEndpoint');
      throw new SyncError('sync.gitRejected', 'blocked');
    }
    if (gitOnly) throw new SyncError('sync.gitUnavailable', 'retry');
    // An IPC exception or missing acknowledgement can happen after receive-pack
    // accepted the update. The existing pending flight owns recovery.
    throw new SyncError('sync.publishUncertain', 'retry');
  }
  return {
    objects,
    async inspect(config: RemoteConfig): Promise<GitInspection> {
      const raw = await call<Partial<GitInspection>>(
        { op: 'inspect' },
        config,
      ).catch((error) => {
        throw gitTargetError(error);
      });
      if (
        !raw ||
        typeof raw.state !== 'string' ||
        !STATES.includes(raw.state as GitInspectionState) ||
        typeof raw.hasBranch !== 'boolean'
      )
        throw new SyncError('sync.gitUnavailable', 'retry');
      return {
        ...(raw as GitInspection),
        sshSupported: raw.sshSupported === true,
      };
    },
    /** Only call after the orchestrator has recorded explicit user confirmation. */
    async initEmpty(config: RemoteConfig) {
      await call({ op: 'initTarget', confirmedEmpty: true }, config).catch(
        (error) => {
          throw gitTargetError(error);
        },
      );
      current = { key: key(config), tip: undefined };
    },
    async fetchGit(config: RemoteConfig): Promise<GitFetchResult> {
      current = undefined;
      const reply = await call<Partial<Tip> & { empty?: boolean }>(
        { op: 'fetch', token: '' },
        config,
      ).catch((error) => {
        throw gitTargetError(error);
      });
      if (reply?.empty === true) {
        current = { key: key(config), tip: undefined };
        return { status: 'empty' };
      }
      if (!oid(reply?.head) || !oid(reply?.tree))
        throw new SyncError('sync.gitUnavailable', 'retry');
      const tip = { head: reply.head, tree: reply.tree };
      current = { key: key(config), tip };
      return { status: 'ok', ...tip };
    },
    /** Git-only publish: `head === null` initializes an empty branch. Never falls back to APIs. */
    async pushGit(
      config: RemoteConfig,
      head: string | null,
      batch: string,
      changes: Changes,
      check: () => Promise<void>,
      upgrade = false,
      beforePush?: () => Promise<void>,
    ): Promise<GitPushResult> {
      if (Array.isArray(changes) && !changes.length)
        return { status: 'unavailable' };
      const emptyBranch =
        current?.key === key(config) && current.tip === undefined;
      if (head === null ? !emptyBranch : objects(config)?.tip.head !== head)
        return { status: 'rejected', reason: 'expected head changed' };
      if (
        !(await stage(
          config,
          head ?? '',
          batch,
          changes,
          check,
          upgrade,
          head === null,
        ))
      )
        throw new SyncError('sync.gitUnavailable', 'retry');
      await beforePush?.();
      return push(config, '', head, batch, check, true);
    },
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
      changes: Changes,
      check: () => Promise<void>,
      upgrade = false,
      beforePush?: () => Promise<void>,
    ): Promise<Receipt | null> {
      if (
        objects(config)?.tip.head !== head ||
        (Array.isArray(changes) && !changes.length)
      )
        return null;
      if (!(await stage(config, head, batch, changes, check, upgrade)))
        return null; // Immutable objects only, no branch write.
      await beforePush?.();
      const result = await push(config, token, head, batch, check, false).catch(
        (error) => {
          if (
            error instanceof SyncError &&
            error.code === 'sync.gitUnavailable'
          )
            return null;
          throw error;
        },
      );
      if (!result || result.status === 'unavailable') return null; // No update was negotiated.
      if (result.status === 'ok') return { oid: result.oid };
      return { rejected: result.reason };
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
