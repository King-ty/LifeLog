import { fileIo as fs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';

// Shared import ceiling with the Web, Android and iOS readers.
const MAX_IMPORT_BYTES = 64 * 1024 * 1024;

export function readImportedDocument(fd: number): string {
  const size = fs.statSync(fd).size;
  if (size > MAX_IMPORT_BYTES) throw new Error('file.importTooLarge');
  const data = new Uint8Array(size);
  let read = 0;
  while (read < size) {
    const chunk = new ArrayBuffer(Math.min(8192, size - read));
    const count = fs.readSync(fd, chunk, { offset: read });
    if (!count) throw new Error('mobile.operation');
    data.set(new Uint8Array(chunk, 0, count), read);
    read += count;
  }
  return util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(data);
}
