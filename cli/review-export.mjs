import { tmpdir } from 'node:os';
import { open, link, rm, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from '../lib/errors.ts';

// Explicit --backup requests an independent, exclusively created ZIP.
// Never publish a partial file or silently continue on a failed export.
export async function exportBeforeChange(target, workspace, metadata) {
  if (target === undefined) return;
  if (typeof target !== 'string' || !target.toLowerCase().endsWith('.zip'))
    throw new AppError('backup.destination');
  const { writeArchive } = await import('../lib/archive-backup.ts');
  const name = resolve(target);
  const temp = name + '.tmp-' + randomUUID();
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await writeArchive(
        { ...metadata, remote: null, workspace },
        new WritableStream({
          async write(data) {
            let offset = 0;
            while (offset < data.length) {
              const { bytesWritten } = await file.write(
                data,
                offset,
                data.length - offset,
              );
              if (!bytesWritten) throw new AppError('storage.write');
              offset += bytesWritten;
            }
          },
        }),
      );
      await file.sync();
    } finally {
      await file.close();
    }
    await link(temp, name);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function readZip(path) {
  const { readArchive } = await import('../lib/archive-backup.ts');
  const root = await mkdtemp(resolve(tmpdir(), 'lifelog-restore-'));
  try {
    const file = await open(path, 'r');
    try {
      const { size } = await file.stat();
      return await readArchive(
        {
          size,
          async read(offset, length) {
            const data = Buffer.alloc(length);
            let n = 0;
            while (n < length) {
              const { bytesRead } = await file.read(
                data,
                n,
                length - n,
                offset + n,
              );
              if (!bytesRead) throw new AppError('file.backupInvalid');
              n += bytesRead;
            }
            return data;
          },
        },
        {
          put: (i, bytes) =>
            writeFile(resolve(root, String(i)), bytes, { mode: 0o600 }),
          get: (i) => readFile(resolve(root, String(i))),
          dispose: async () => {},
        },
      );
    } finally {
      await file.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
