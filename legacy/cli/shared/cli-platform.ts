import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppError } from '../../../lib/errors.ts';
import type { ArchiveInput } from '../../../lib/archive-backup.ts';
import { installPlatform, type Platform } from '../../../lib/platform/index.ts';
import { createNativeStore } from '../../../lib/platform/native-store.ts';
import { createNativeGit } from '../../../lib/platform/native-git.ts';
import { createNativeCredentials } from '../../../lib/platform/credentials.ts';
import { createLifecycle } from '../../../lib/platform/lifecycle.ts';
import { observeWorkspace } from '../../../lib/platform/workspace-events.ts';
import { webNotifications } from '../../../lib/platform/notifications.ts';
import { createFileSyncCache } from './sync-cache-file.ts';
import { createFileArchiveStage } from './archive-stage-file.ts';
import type { CliHost } from './host-process.ts';

const BLOCK = 192 * 1024;
const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const fromBase64 = (text: string) =>
  new Uint8Array(Buffer.from(text, 'base64'));

export type CliArchives = {
  exportTo(
    path: string,
    write: (stream: WritableStream<Uint8Array>) => Promise<unknown>,
  ): Promise<void>;
  open(
    path: string,
  ): Promise<{ input: ArchiveInput; dispose: () => Promise<void> }>;
};

export type CliContext = {
  host: CliHost;
  platform: Platform;
  archives: CliArchives;
  readText(path: string): Promise<string>;
  writeText(path: string, contents: string): Promise<void>;
  close(): Promise<void>;
};

/** Installs the shared-backend platform (same storage/Git/credential/sync/ZIP
 * code as the desktop app) over a running `lifelog-host` process. */
export async function createCliContext(
  host: CliHost,
  cacheDir: string,
): Promise<CliContext> {
  const { invoke } = host;
  const dispose = (id: string) => invoke<void>('archive_discard', { id });
  const archives: CliArchives = {
    async exportTo(path, write) {
      const id = await invoke<string>('archive_create');
      try {
        await mkdir(dirname(path), { recursive: true });
        const chunk = new Uint8Array(BLOCK);
        let size = 0;
        const flush = async () => {
          if (!size) return;
          await invoke('archive_append', {
            id,
            data: toBase64(chunk.subarray(0, size)),
          });
          size = 0;
        };
        await write(
          new WritableStream<Uint8Array>({
            async write(bytes) {
              let i = 0;
              while (i < bytes.length) {
                const take = Math.min(bytes.length - i, chunk.length - size);
                chunk.set(bytes.subarray(i, i + take), size);
                size += take;
                i += take;
                if (size === chunk.length) await flush();
              }
            },
            close: flush,
          }),
        );
        await flush();
        await invoke('archive_save_to', { id, path });
      } finally {
        await dispose(id);
      }
    },
    async open(path) {
      const result = await invoke<{ id: string; size: number }>(
        'archive_import',
        { path },
      );
      const { id, size } = result;
      return {
        dispose: () => dispose(id),
        input: {
          size,
          async read(offset, length) {
            if (offset < 0 || length < 0 || offset + length > size)
              throw new AppError('file.backupInvalid');
            const out = new Uint8Array(length);
            for (let i = 0; i < length; i += BLOCK) {
              const take = Math.min(length - i, BLOCK);
              const raw = await invoke<string>('archive_read', {
                id,
                offset: offset + i,
                length: take,
              });
              const bytes = fromBase64(raw);
              if (bytes.length !== take)
                throw new AppError('file.backupInvalid');
              out.set(bytes, i);
            }
            return out;
          },
        },
      };
    },
  };
  const writeText = async (path: string, contents: string) => {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, contents, { mode: 0o600 });
    await rename(tmp, path);
  };
  const notifications: Platform['notifications'] = {
    ...webNotifications,
    scheduling: false,
    async authorize() {
      throw new AppError('notification.unsupported');
    },
    async send() {
      throw new AppError('notification.unsupported');
    },
    async reconcile() {
      return { supported: false, authorized: false };
    },
    onOpen: () => () => {},
  };
  const credentials = createNativeCredentials(invoke);
  await credentials.bootstrap();
  const platform: Platform = {
    kind: 'desktop',
    git: createNativeGit(invoke),
    gitTargets: { customUrl: true },
    workspace: createNativeStore(invoke, true, true),
    archives: {
      async save() {
        throw new AppError('file.cancelled');
      },
    },
    credentials,
    observeWorkspace,
    temporaryTimers: {
      update: async () => {
        throw new AppError('storage.busy');
      },
      session: async () => {},
    },
    reminderTransaction: async () => {
      throw new AppError('notification.unsupported');
    },
    syncCache: createFileSyncCache(join(cacheDir, 'sync-cache')),
    stageArchive: () => createFileArchiveStage(cacheDir),
    prepare() {},
    lifecycle: createLifecycle(true),
    notifications,
    fetch: (url, init) => fetch(url, init),
    importFile: async () => null,
    async exportFile(name, contents) {
      await writeText(name, contents);
    },
    syncLock: {
      supported: () => true,
      async run(work) {
        const token = await invoke<string>('sync_acquire').catch(() => null);
        if (!token) return work(null);
        try {
          return await work({});
        } finally {
          await invoke('sync_release', { token }).catch(() => {});
        }
      },
    },
  };
  installPlatform(platform);
  return {
    host,
    platform,
    archives,
    readText: (path) => readFile(path, 'utf8'),
    writeText,
    close: () => host.close(),
  };
}
