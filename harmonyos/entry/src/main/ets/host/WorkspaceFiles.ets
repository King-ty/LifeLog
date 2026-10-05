import { fileIo as fs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { withFileLock } from './FileLock';

export interface Snapshot {
  format: number;
  files: Record<string, string>;
  meta: Record<string, Object> | null;
  version: string;
  path: string;
}
export interface Commit {
  expected: string;
  files: Record<string, string>;
  meta: Record<string, Object>;
  forceBackup: boolean;
}
export interface BackupInfo { id: string; createdAt: string; entries: number; bytes: number; }
const backupPattern = /^\d{13}-[0-9a-f-]{36}\.json$/;
const maxBytes = 128 * 1024 * 1024;

// UI and form processes share a stable file lock around CAS, backup and rename.
// No await occurs while locked. A leftover .tmp is never treated as state.
export class WorkspaceFiles {
  private root: string;
  private file: string;
  private backups: string;
  constructor(filesDir: string) {
    this.root = filesDir + '/timeflow';
    this.file = this.root + '/workspace.json';
    this.backups = this.root + '/backups';
    if (!fs.accessSync(this.backups)) fs.mkdirSync(this.backups, true);
  }
  private decode(text: string): Snapshot {
    let value = JSON.parse(text) as Snapshot;
    if (value.format !== 1 || typeof value.version !== 'string' ||
      !value.files || !value.files['manifest.json'] || !value.meta) throw new Error('mobile.corrupt');
    return value;
  }
  read(): Snapshot {
    if (!fs.accessSync(this.file)) return { format: 1, files: {}, meta: null, version: 'empty', path: this.root };
    try {
      if (fs.statSync(this.file).size > maxBytes) throw new Error('mobile.corrupt');
      return this.decode(fs.readTextSync(this.file));
    } catch (_) { throw new Error('mobile.corrupt'); }
  }
  private atomic(path: string, text: string): void {
    const bytes = new util.TextEncoder().encodeInto(text);
    if (bytes.byteLength > maxBytes) throw new Error('storage.write');
    const temp = path + '.' + util.generateRandomUUID(true) + '.tmp';
    let file = fs.openSync(temp, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
    try {
      let written = 0;
      while (written < bytes.byteLength) {
        let count = fs.writeSync(file.fd, bytes.buffer.slice(written), { offset: written });
        if (count <= 0) throw new Error('storage.write');
        written += count;
      }
      fs.fsyncSync(file.fd);
    } catch (_) {
      fs.closeSync(file);
      try { fs.unlinkSync(temp); } catch (_) {}
      throw new Error('storage.write');
    }
    fs.closeSync(file);
    try { fs.renameSync(temp, path); }
    catch (_) { try { fs.unlinkSync(temp); } catch (_) {} throw new Error('storage.write'); }
  }
  commit(input: Commit): Snapshot | null {
    try { return withFileLock(this.root + '/workspace.lock', (): Snapshot | null => this.commitLocked(input)); }
    catch (error) { if ((error as Error).message === 'storage.busy') return null; throw error as Error; }
  }
  private commitLocked(input: Commit): Snapshot | null {
    const previous = this.read();
    if (previous.version !== input.expected) return null;
    if (!input.files || !input.files['manifest.json'] || !input.meta) throw new Error('mobile.corrupt');
    const next: Snapshot = { format: 1, files: input.files, meta: input.meta,
      version: util.generateRandomUUID(true), path: this.root };
    // Serialize first; invalid/oversized input must not modify the workspace.
    const encoded = JSON.stringify(next);
    if (new util.TextEncoder().encodeInto(encoded).byteLength > maxBytes) throw new Error('storage.write');
    if (previous.meta) {
      const ids = this.ids();
      const newest = ids.length ? Number(ids[0].slice(0, 13)) : 0;
      const now = Date.now();
      const before = JSON.parse(previous.files['manifest.json']) as Record<string, Object>;
      const after = JSON.parse(next.files['manifest.json']) as Record<string, Object>;
      if (input.forceBackup || before['workspaceId'] !== after['workspaceId'] || !newest || now < newest || now - newest >= 900000)
        this.backupLocked(previous);
    }
    this.atomic(this.file, encoded);
    return next;
  }
  private ids(): string[] {
    return fs.listFileSync(this.backups).filter((name: string) => backupPattern.test(name)).sort().reverse();
  }
  createBackup(snapshot?: Snapshot): void {
    withFileLock(this.root + '/workspace.lock', (): void => this.backupLocked(snapshot || this.read()));
  }
  private backupLocked(snapshot: Snapshot): void {
    if (!snapshot.meta) return;
    const ids = this.ids();
    const latest = ids.length ? Number(ids[0].slice(0, 13)) : 0;
    // IDs determine retention order: even a corrected clock or two snapshots
    // in the same millisecond must keep the new recovery copy newest.
    const timestamp = Math.max(Date.now(), latest + 1);
    const id = timestamp.toString() + '-' + util.generateRandomUUID(true) + '.json';
    this.atomic(this.backups + '/' + id, JSON.stringify(snapshot));
    // Cleanup is best-effort after the new snapshot has been safely persisted.
    this.ids().slice(30).forEach((old: string) => { try { fs.unlinkSync(this.backups + '/' + old); } catch (_) {} });
  }
  listBackups(): BackupInfo[] {
    return this.ids().map((id: string): BackupInfo => {
      const file = this.backups + '/' + id;
      const snapshot = this.decode(fs.readTextSync(file));
      return { id, createdAt: new Date(Number(id.slice(0, 13))).toISOString(),
        entries: Object.keys(snapshot.files).filter((key: string) => key.startsWith('entries/')).length,
        bytes: fs.statSync(file).size };
    });
  }
  readBackup(id: string): Snapshot {
    if (!backupPattern.test(id)) throw new Error('backup.invalid');
    return this.decode(fs.readTextSync(this.backups + '/' + id));
  }
}
