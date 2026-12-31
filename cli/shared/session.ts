import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createCliContext, type CliContext } from './cli-platform.ts';
import { startCliHost } from './host-process.ts';
import { resolveHostBinary } from './host-resolver.ts';
import { createScopedReader } from './scoped-read.ts';
import type { EntryScope } from '../../lib/entry-transaction.ts';
import type { LocalState } from '../../lib/local-state.ts';
import type { RemoteConfig } from '../../lib/remote-target.ts';
import { AppError } from '../../lib/errors.ts';
import { readRecordingView, readState } from '../../lib/browser-store.ts';
import { getPlatform } from '../../lib/platform/index.ts';
import {
  saveConnectionCredential,
  saveGithubConnection,
} from '../../lib/github-connection.ts';
import { readCredential } from '../../lib/github-credential.ts';
import { remoteIdentityKey, isGitRemote } from '../../lib/remote-target.ts';
import { SyncError } from '../../lib/sync-error.ts';
import type { SyncOptions } from '../../lib/github.ts';
import type { Entry } from '../../lib/core.ts';

export type CliSessionOptions = {
  dir?: string;
  hostBinary?: string;
  cacheDir?: string;
  ephemeralVault?: boolean;
  env?: NodeJS.ProcessEnv;
};

export type CliSession = {
  dir: string;
  context: CliContext;
  readView(): Promise<LocalState>;
  /** Catalog-scoped read (e.g. an explicit date range, running rows, or ids) without scanning history. */
  readScope(scope: EntryScope): Promise<LocalState>;
  /** Match record ID prefixes against local month ID lists (read-only). */
  resolveIds(prefixes: string[]): Promise<string[]>;
  /** Yields all month files page-by-page (streaming) — bounded memory. */
  months(): AsyncIterable<Entry[]>;
  readAll(): Promise<LocalState>;
  range(
    query: { start: number; end: number },
    prior: LocalState,
  ): Promise<Entry[]>;
  history(prior: LocalState, signal?: AbortSignal): AsyncIterable<Entry[]>;
  /** Scoped, journaled entry-scoped mutation (no full workspace read). */
  write(
    scope: EntryScope,
    change: (state: LocalState) => void,
  ): Promise<LocalState>;
  writeRange(
    query: { start: number; end: number },
    change: (state: LocalState) => void,
  ): Promise<LocalState>;
  /** Full-state transaction for metadata/taxonomy/linking-heavy commands. */
  transact(change: (state: LocalState) => void): Promise<LocalState>;
  backups: {
    list(): Promise<import('../../lib/local-backup.ts').BackupInfo[]>;
    create(): Promise<void>;
    read(id: string): Promise<string>;
  };
  setRemote(
    remote: RemoteConfig,
    token: string,
    remember: boolean,
  ): Promise<LocalState>;
  /** Shared sync (Git via host cache, API fallback for hosted, local/SSH direct). */
  sync(options: Omit<SyncOptions, 'expectedRemoteKey'>): Promise<LocalState>;
  close(): Promise<void>;
};

export async function openCliSession(
  options: CliSessionOptions = {},
): Promise<CliSession> {
  const binary = resolveHostBinary({
    explicit: options.hostBinary,
    env: options.env,
  });
  if (!binary) throw new AppError('sync.unsupportedEndpoint');
  const dir = options.dir ?? (options.env ?? process.env).TIMEFLOW_DIR;
  const cacheDir =
    options.cacheDir ??
    join(
      dir ?? join(process.cwd(), '.lifelog-ephemeral'),
      '.timeflow-local/cache',
    );
  if (dir) mkdirSync(dir, { recursive: true });
  const host = await startCliHost({
    binary,
    dir,
    cacheDir,
    ephemeralVault: options.ephemeralVault,
    env: options.env,
  });
  const context = await createCliContext(host, cacheDir);
  const workspace = getPlatform().workspace;
  // Headless CLI sessions run one command and never own background timers.
  const reader = createScopedReader(context.host.invoke);
  const writeScoped = async (
    scope: EntryScope,
    change: (state: LocalState) => void,
  ) => {
    const view = await readRecordingView();
    if (!workspace.record) return workspace.transact(change);
    return workspace.record(view, change, true, scope);
  };
  return {
    dir: dir ?? '',
    context,
    readView: () => readRecordingView(),
    readScope: (scope) => reader.readScope(scope),
    resolveIds: (prefixes) =>
      context.host.invoke('workspace_resolve_ids', { prefixes }),
    async *months() {
      const index = await reader.catalog();
      if (!index) return;
      for (const month of Object.keys(index.catalog.months).sort()) {
        const state = await reader.selectSelection(index, {
          folders: [month],
          ids: [],
        });
        if (state.workspace.entries.length) yield state.workspace.entries;
      }
    },
    readAll: () => readState({ withBaseline: true, withJoinBackups: true }),
    range: (query, prior) =>
      workspace.range
        ? workspace.range(query, prior)
        : Promise.reject(new AppError('sync.unsupportedEndpoint')),
    async *history(prior, signal = new AbortController().signal) {
      const gen = workspace.history?.(prior, signal);
      if (!gen) throw new AppError('sync.unsupportedEndpoint');
      yield* gen;
    },
    write: writeScoped,
    writeRange: (query, change) =>
      writeScoped({ range: query, protect: true }, change),
    transact: (change) => workspace.transact(change),
    backups: {
      list: () => workspace.backups.list(),
      create: () => workspace.backups.create(),
      read: (id) => workspace.backups.read(id),
    },
    async setRemote(remote, token, remember) {
      const saved = await saveGithubConnection(
        remote,
        token,
        remember,
        readCredential(remoteIdentityKey(remote)),
      );
      return saved.state;
    },
    async sync(options) {
      const before = await readRecordingView();
      const remote = before.remote;
      if (!remote) throw new SyncError('sync.invalidConnection', 'blocked');
      const key = remoteIdentityKey(remote);
      const credential = readCredential(key);
      if (isGitRemote(remote))
        return (await import('../../lib/github.ts')).syncGithub('', {
          ...options,
          expectedRemoteKey: key,
        });
      if (!credential.token)
        throw new SyncError('sync.tokenRequired', 'blocked');
      return (await import('../../lib/github.ts')).syncGithub(
        credential.token,
        {
          ...options,
          expectedRemoteKey: key,
          credentialValid: () =>
            readCredential(key).generation === credential.generation &&
            readCredential(key).token === credential.token,
        },
      );
    },
    close: () => context.close(),
  };
}

export { saveConnectionCredential };
