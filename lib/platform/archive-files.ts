import { AppError } from '../errors.ts';
import type { ArchiveInput } from '../archive-backup.ts';
import type { NativeInvoke } from './native-store.ts';
type Sink = (stream: WritableStream<Uint8Array>) => Promise<unknown>;
export type ArchiveFiles = {
  save: (name: string, write: Sink) => Promise<void>;
  choose?: () => Promise<null | {
    input: ArchiveInput;
    dispose: () => Promise<void>;
  }>;
};

export const webArchives: ArchiveFiles = {
  async save(name, write) {
    // Browsers without a filesystem picker can still spool compressed parts
    // as immutable Blob segments without building a base64 or UTF-16 copy.
    const chunks: Blob[] = [];
    await write(
      new WritableStream<Uint8Array>({
        write(chunk) {
          chunks.push(new Blob([chunk.slice()]));
        },
      }),
    );
    const url = URL.createObjectURL(
      new Blob(chunks, { type: 'application/zip' }),
    );
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  },
};

const blockSize = 192 * 1024;
function toBase64(data: Uint8Array) {
  let s = '';
  for (let i = 0; i < data.length; i += 8192)
    s += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(s);
}
export function nativeArchives(
  invoke: NativeInvoke,
  picker: boolean,
): ArchiveFiles {
  function dispose(id: string) {
    return invoke<void>('archive_discard', { id });
  }
  return {
    async save(name, write) {
      const id = await invoke<string>('archive_create');
      try {
        // Coalesce tiny local headers and footer writes before crossing IPC.
        const chunk = new Uint8Array(blockSize);
        let size = 0;
        async function flush() {
          if (!size) return;
          await invoke('archive_append', {
            id,
            data: toBase64(chunk.subarray(0, size)),
          });
          size = 0;
        }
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
        await invoke('archive_save', { name, id });
      } finally {
        await dispose(id);
      }
    },
    choose: !picker
      ? undefined
      : async () => {
          const result = await invoke<{ id: string; size: number } | null>(
            'archive_choose',
          );
          if (!result) return null;
          const { id, size } = result;
          return {
            dispose: () => dispose(id),
            input: {
              size,
              async read(offset, length) {
                if (offset < 0 || length < 0 || offset + length > size)
                  throw new AppError('file.backupInvalid');
                const bytes = new Uint8Array(length);
                for (let i = 0; i < length; i += blockSize) {
                  const take = Math.min(length - i, blockSize);
                  const raw = atob(
                    await invoke<string>('archive_read', {
                      id,
                      offset: offset + i,
                      length: take,
                    }),
                  );
                  if (raw.length !== take)
                    throw new AppError('file.backupInvalid');
                  for (let k = 0; k < take; k++)
                    bytes[i + k] = raw.charCodeAt(k);
                }
                return bytes;
              },
            },
          };
        },
  };
}
