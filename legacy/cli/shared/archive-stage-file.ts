import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ArchiveStage } from '../../../lib/archive-backup.ts';
import { AppError } from '../../../lib/errors.ts';

const keyName = (key: number) => {
  if (!Number.isSafeInteger(key) || key < 0)
    throw new AppError('file.backupInvalid');
  return String(key);
};

/** File-backed fallback archive staging for headless hosts (IndexedDB-free). */
export async function createFileArchiveStage(
  parentDir?: string,
): Promise<ArchiveStage> {
  const root = await mkdtemp(
    join(parentDir ?? tmpdir(), 'lifelog-archive-stage-'),
  );
  const files = new Map<number, string>();
  return {
    async put(key, data) {
      const path = join(root, keyName(key));
      await writeFile(path, data, { mode: 0o600 });
      files.set(key, path);
    },
    async get(key) {
      const path = files.get(key);
      if (!path) throw new AppError('file.backupInvalid');
      const fh = await open(path, 'r');
      try {
        const { size } = await fh.stat();
        const out = new Uint8Array(size);
        let offset = 0;
        while (offset < size) {
          const { bytesRead } = await fh.read(
            out,
            offset,
            size - offset,
            offset,
          );
          if (!bytesRead) throw new AppError('file.backupInvalid');
          offset += bytesRead;
        }
        return out;
      } finally {
        await fh.close();
      }
    },
    dispose: () => rm(root, { recursive: true, force: true }),
  };
}
