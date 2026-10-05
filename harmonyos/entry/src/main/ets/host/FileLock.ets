import { fileIo as fs } from '@kit.CoreFileKit';

// A stable inode shared by UIAbility and FormExtension processes. Never rename
// or delete the lock file. No asynchronous work is allowed in the callback.
export function withFileLock<T>(path: string, work: () => T): T {
  const file = fs.openSync(path, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE);
  try {
    try { file.tryLock(true); } catch (_) { throw new Error('storage.busy'); }
    try { return work(); } finally { file.unlock(); }
  } finally { fs.closeSync(file); }
}
