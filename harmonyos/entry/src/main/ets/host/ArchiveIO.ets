import { fileIo as fs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';

export interface ArchiveInfo { id: string; size: number; }
interface Resource { file: fs.File; temp: string; }

export class ArchiveIO {
  private files: Map<string, Resource> = new Map<string, Resource>();
  private codec: util.Base64Helper = new util.Base64Helper();

  create(cacheDir: string): string {
    try {
      const id = util.generateRandomUUID(true);
      const temp = cacheDir + '/archive-' + id;
      const file = fs.openSync(temp, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
      this.files.set(id, { file, temp });
      return id;
    } catch (_) { throw new Error('storage.write'); }
  }
  open(uri: string): ArchiveInfo {
    try {
      const id = util.generateRandomUUID(true);
      const file = fs.openSync(uri, fs.OpenMode.READ_ONLY);
      try {
        const size = fs.statSync(file.fd).size;
        this.files.set(id, { file, temp: '' });
        return { id, size };
      } catch (_) { fs.closeSync(file); throw new Error('mobile.operation'); }
    } catch (_) { throw new Error('storage.write'); }
  }
  private resource(id: string): Resource {
    const item = this.files.get(id);
    if (!item) throw new Error('mobile.operation');
    return item;
  }
  append(id: string, encoded: string): void {
    try {
      const resource = this.resource(id);
      if (!resource.temp || encoded.length > 262144) throw new Error('mobile.operation');
      const bytes = this.codec.decodeSync(encoded);
      let written = 0;
      while (written < bytes.length) {
        const count = fs.writeSync(resource.file.fd, bytes.slice(written).buffer);
        if (count <= 0) throw new Error('storage.write');
        written += count;
      }
    } catch (_) { throw new Error('storage.write'); }
  }
  read(id: string, offset: number, length: number): string {
    try {
      const resource = this.resource(id);
      if (offset < 0 || length < 0 || length > 196608) throw new Error('mobile.operation');
      const result = new Uint8Array(length);
      let used = 0;
      while (used < length) {
        const buffer = new ArrayBuffer(length - used);
        const n = fs.readSync(resource.file.fd, buffer, { offset: offset + used });
        if (n <= 0) throw new Error('mobile.operation');
        result.set(new Uint8Array(buffer, 0, n), used);
        used += n;
      }
      return this.codec.encodeToStringSync(result);
    } catch (_) { throw new Error('storage.write'); }
  }
  async save(id: string, uri: string): Promise<void> {
    try {
      const resource = this.resource(id);
      if (!resource.temp) throw new Error('mobile.operation');
      fs.fsyncSync(resource.file.fd);
      const target = fs.openSync(uri, fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
      try {
        await fs.copyFile(resource.temp, target.fd);
        fs.fsyncSync(target.fd);
      } finally { fs.closeSync(target); }
    } catch (_) { throw new Error('storage.write'); }
  }
  discard(id: string): void {
    try {
      const resource = this.files.get(id);
      if (!resource) return;
      this.files.delete(id);
      try { fs.closeSync(resource.file); }
      finally { if (resource.temp) fs.unlinkSync(resource.temp); }
    } catch (_) { throw new Error('storage.write'); }
  }
  close(): void {
    this.files.forEach((_resource: Resource, id: string) => {
      try { this.discard(id); } catch (_) {}
    });
  }
}
