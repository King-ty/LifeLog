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
interface ImportIndex {
  catalog: string;
  monthCatalogs: Record<string, string>;
}
export interface Commit {
  upgrade?: boolean;
  entryIndex?: ImportIndex;
  expected: string;
  files: Record<string, string>;
  meta: Record<string, Object>;
  forceBackup: boolean;
}
export interface EntrySelection { folders: string[]; ids: string[]; days?: string[]; write?: boolean; }
interface Members { version: number; members: Record<string, string[]>; }
interface StoredRow { id: string; startedAt: string; }
interface MonthProof { folder: string; expected: string; }
export interface EntrySyncStep {
  pages?: MonthProof[];
  progress?: Object;
  manual?: boolean;
  action: string;
  selection: EntrySelection;
  stamp: string;
  expected: string;
  owner: string;
  batchId: string;
  flight: Record<string, Object>;
  head: string;
  at: string;
}
export interface TransferStep {
  op: string;
  id: string;
  slot: number;
  body: string;
  days: Record<string, string>;
  expected: string;
  status: Record<string, Object>;
  parts: Record<string, string>;
  files: Record<string, string>;
  meta: Record<string, Object>;
  entryIndex: ImportIndex;
}
interface TransferHeader {
  files: Record<string, string>;
  meta: Record<string, Object> | null;
  version: string;
  days: Record<string, string>;
  legacy: boolean;
}
interface EntryPage {
  snapshot: Snapshot;
  expected: string;
}
interface EntryProjection extends EntryPage {
  pending: Object;
  base: Object;
}
// Objects are immutable while the header token matches. Recheck the selected
// contents too, so a damaged object cannot be promoted with a later receipt.
function projectionVersion(files: Record<string, string>): string {
  let mark = 2166136261;
  const keys = Object.keys(files).sort();
  for (let i = 0; i < keys.length; i++) {
    const input = keys[i] + '\n' + files[keys[i]];
    for (let j = 0; j < input.length; j++) mark = Math.imul(mark ^ input.charCodeAt(j), 16777619);
  }
  return String(mark >>> 0);
}
export interface EntryPatch extends Commit {
  stamp: string;
  selection: EntrySelection;
  removed: string[];
  catalog: string;
  monthCatalogs: Record<string, string>;
}
interface CachedMonth { stamp: string; body: string; }
interface Repair { files: Record<string, string>; months: Record<string, CachedMonth>; }
interface Envelope extends CachedMonth { checksum: string; }
export interface Catalog { stamp: string; body: string; repair: Repair | null; }
export interface IndexPage { files: Record<string, string>; more: boolean; }
interface PageHeader extends Snapshot {
  months: Record<string, string>;
  catalog: string;
  entryBytes: number;
}
function without<T>(source: Record<string, T>, excluded: string[]): Record<string, T> {
  const kept: Record<string, T> = {};
  Object.keys(source).forEach((key: string) => { if (!excluded.includes(key)) kept[key] = source[key]; });
  return kept;
}
const objectName = /^[0-9a-f-]{36}\.json$/;
const objectTemp = /^[0-9a-f-]{36}\.json\.[0-9a-f-]{36}\.tmp$/;
const monthName = /^\d{4}\/(0[1-9]|1[0-2])$/;
const oldEntryName = /^entries\/\d{4}\/(0[1-9]|1[0-2])\/[a-zA-Z0-9-]{8,80}\.json$/;
const entryName = /^entries\/\d{4}\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\.json$/;
export interface BackupInfo { id: string; createdAt: string; entries: number; bytes: number; }
const backupPattern = /^\d{13}-[0-9a-f-]{36}\.json$/;
const maxBytes = 128 * 1024 * 1024;

function yieldToUI(): Promise<void> {
  // Zero-delay timers can run again in the same native event-loop task.
  // Leave a gap for ArkUI and its watchdog between file batches.
  return new Promise<void>((resolve: () => void) => { setTimeout(() => resolve(), 4); });
}

// UI and form processes share a stable file lock around CAS, backup and rename.
// No await occurs while locked. A leftover .tmp is never treated as state.
export class WorkspaceFiles {
  private root: string;
  private file: string;
  private backups: string;
  private objects: string;
  private documentGeneration: number = 0;
  constructor(filesDir: string) {
    this.root = filesDir + '/timeflow';
    this.file = this.root + '/workspace.json';
    this.objects = this.root + '/entry-objects';
    this.backups = this.root + '/backups';
    if (!fs.accessSync(this.backups)) fs.mkdirSync(this.backups, true);
  }
  private decode(text: string): Snapshot {
    let value = JSON.parse(text) as Snapshot;
    if (value.format !== 1 || typeof value.version !== 'string' ||
      !value.files || !value.files['manifest.json'] || !value.meta) throw new Error('mobile.corrupt');
    return value;
  }
  private header(): Snapshot {
    if (!fs.accessSync(this.file)) return { format: 1, files: {}, meta: null, version: 'empty', path: this.root };
    try {
      if (fs.statSync(this.file).size > maxBytes) throw new Error('mobile.corrupt');
      const raw = fs.readTextSync(this.file);
      const value = JSON.parse(raw) as PageHeader;
      if (value.format === 1) return this.decode(raw);
      if (value.format !== 2 || !value.files || !value.files['manifest.json'] || !value.meta ||
        !value.months || !Number.isSafeInteger(value.entryBytes) || value.entryBytes < 0 ||
        typeof value.version !== 'string') throw new Error('mobile.corrupt');
      return value;
    } catch (_) { throw new Error('mobile.corrupt'); }
  }
  private object(key: string): string {
    if (!objectName.test(key)) throw new Error('mobile.corrupt');
    const path = this.objects + '/' + key;
    if (!fs.accessSync(path) || fs.statSync(path).size > maxBytes) throw new Error('mobile.corrupt');
    return fs.readTextSync(path);
  }
  private page(header: PageHeader, month: string, upgrade: boolean = false): Record<string, string> {
    if (!header.months[month]) return {};
    const items = JSON.parse(this.object(header.months[month])) as Record<string, string>;
    const keys = Object.keys(items);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (!(upgrade ? oldEntryName : entryName).test(key) || key.slice(8, 15) !== month || !objectName.test(items[key]))
        throw new Error('mobile.corrupt');
    }
    return items;
  }
  private records(path: string, body: string): StoredRow[] {
    const rows = JSON.parse(body) as StoredRow[];
    if (!Array.isArray(rows) || !rows.length) throw new Error('mobile.corrupt');
    const ids = new Set<string>();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || typeof row.id !== 'string' || typeof row.startedAt !== 'string' ||
        !/^[a-zA-Z0-9-]{8,80}$/.test(row.id) || ids.has(row.id) ||
        new Date(row.startedAt).toISOString().slice(0, 10).split('-').join('/') !== path.slice(8, 18))
        throw new Error('mobile.corrupt');
      ids.add(row.id);
    }
    return rows;
  }
  private expand(value: Snapshot, selection?: EntrySelection, upgrade: boolean = false): Snapshot {
    if (value.format === 1) return value;
    const header = value as PageHeader;
    const files = without<string>(value.files, []);
    const months = Object.keys(header.months);
    const ids = new Set<string>(selection ? selection.ids : []);
    const days: string[] = selection && selection.days ? selection.days.slice() : [];
    const shards: Record<string, string> = {};
    for (let i = 0; i < months.length; i++) {
      const month = months[i];
      const all = !selection || selection.folders.includes(month);
      if (!all && !ids.size && !days.some((d: string) => d.startsWith(month + '/'))) continue;
      let inspect = !all && ids.size > 0;
      if (!all && (inspect || selection?.write)) {
        const raw = this.cached(month, header.months[month]);
        if (raw) {
          const part = JSON.parse(raw) as Members;
          if (inspect && part.version === 2 && part.members) {
            Object.keys(part.members).forEach((date: string) => {
              if (part.members[date].some((id: string) => ids.has(id))) days.push(month + '/' + date);
            });
            inspect = false;
          }
          if (selection?.write && days.some((d: string) => d.startsWith(month + '/'))) shards[month] = raw;
        }
      }
      if (!all && !inspect && !days.some((d: string) => d.startsWith(month + '/'))) continue;
      const page = this.page(header, month, upgrade);
      const names = Object.keys(page);
      for (let j = 0; j < names.length; j++) {
        const name = names[j];
        if (all || days.includes(name.slice(8, 18))) files[name] = this.object(page[name]);
        else if (inspect) {
          const text = this.object(page[name]);
          if (this.records(name, text).some((row: StoredRow) => ids.has(row.id))) files[name] = text;
        }
      }
    }
    if (selection?.write && value.meta) value.meta['entryMonths'] = shards;
    return { format: 1, files, version: value.version, meta: value.meta, path: this.root };
  }
  manifest(): string | null {
    return this.header().files['manifest.json'] || null;
  }
  read(upgrade: boolean = false): Snapshot {
    const header = this.header();
    if (header.format === 1) return header;
    // An empty page map is self-contained, as the old format was.
    if (!Object.keys((header as PageHeader).months).length) return this.expand(header);
    return withFileLock(this.root + '/workspace.lock', (): Snapshot => this.expand(this.header(), undefined, upgrade));
  }
  // Only the foreground document owns transfers. A killed preview never
  // runs dispose. Widgets open this same store, so do not clean on open.
  discardDocumentTransfers(): void {
    this.documentGeneration++;
    const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
    const scratch = new RegExp('^transfer-' + uuid + '-[0-9]+\\.json(?:\\.' + uuid + '\\.tmp)?$');
    try {
      const abandoned = fs.listFileSync(this.root).filter((key: string) => scratch.test(key));
      if (!abandoned.length) return;
      // Only a killed transfer can leave unpublished objects here. Inspect
      // the active graph under the widget lock, never the daily bodies.
      const unused = withFileLock(this.root + '/workspace.lock', (): string[] => {
        const header = this.header() as PageHeader;
        if (header.format !== 2 || !fs.accessSync(this.objects)) return [];
        const live = new Set<string>(this.referencedObjects(header));
        return fs.listFileSync(this.objects).filter((key: string) =>
          objectTemp.test(key) || (objectName.test(key) && !live.has(key)));
      });
      void this.retireTransfer(unused, abandoned);
    } catch (_) {}
  }
  private referencedObjects(header: PageHeader): string[] {
    const names: string[] = [];
    Object.keys(header.months).forEach((month: string) => {
      const page = this.page(header, month);
      Object.keys(page).forEach((name: string) => { names.push(page[name]); });
      names.push(header.months[month]);
    });
    return names;
  }
  private async retireTransfer(objects: string[], scratch: string[]): Promise<null> {
    for (let i = 0; i < objects.length; i += 128) {
      if (i > 0) await yieldToUI();
      this.retire(objects.slice(i, i + 128));
    }
    for (let i = 0; i < scratch.length; i++) {
      if (i > 0 && i % 128 === 0) await yieldToUI();
      try { fs.unlinkSync(this.root + '/' + scratch[i]); } catch (_) {}
    }
    return null;
  }
  // Private scratch pages never enter a live month map. A reader can see
  // either the old immutable graph or the new one after the header rename.
  transfer(step: TransferStep): Object | null {
    if (!/^[a-zA-Z0-9-]{8,80}$/.test(step.id)) throw new Error('mobile.corrupt');
    const prefix = 'transfer-' + step.id + '-';
    if (step.op === 'put' || step.op === 'get') {
      if (!Number.isSafeInteger(step.slot) || step.slot < 0) throw new Error('mobile.corrupt');
      const path = this.root + '/' + prefix + String(step.slot) + '.json';
      if (step.op === 'get') return this.readStaged(path);
      if (fs.accessSync(path)) throw new Error('mobile.corrupt');
      this.atomic(path, step.body);
      return this.checksum(prefix, step.body);
    }
    if (step.op === 'dispose') {
      const scratch = fs.listFileSync(this.root).filter((key: string) =>
        key.startsWith(prefix) && /^\d+\.json$/.test(key.slice(prefix.length)));
      return this.retireTransfer([], scratch);
    }
    if (step.op === 'commit') return this.replaceTransfer(step, prefix);
    return withFileLock(this.root + '/workspace.lock', (): Object | null => {
      const header = this.header() as PageHeader;
      if (step.op === 'header' || step.op === 'inspect') {
        const days: Record<string, string> = {};
        if (step.op === 'inspect' && header.format === 2) {
          Object.keys(header.months).sort().forEach((month: string) => {
            const page = this.page(header, month);
            Object.keys(page).sort().forEach((name: string) => {
              const size = fs.statSync(this.objects + '/' + page[name]).size;
              days[name] = String(size) + ':' + page[name];
            });
          });
        }
        const result: TransferHeader = { files: header.files, meta: header.meta, version: header.version, days, legacy: header.format === 1 };
        return result;
      }
      if (step.op === 'read') {
        const result: Record<string, string> = {};
        const pages = new Map<string, Record<string, string>>();
        const keys = Object.keys(step.days);
        for (let i = 0; i < keys.length; i++) {
          const name = keys[i];
          if (!entryName.test(name)) throw new Error('mobile.corrupt');
          const month = name.slice(8, 15);
          if (!pages.has(month)) pages.set(month, this.page(header, month));
          const key = pages.get(month)![name];
          if (!key || !step.days[name].endsWith(':' + key)) return null;
          const text = this.object(key);
          if (String(new util.TextEncoder().encodeInto(text).byteLength) + ':' + key !== step.days[name]) return null;
          result[name] = text;
        }
        return result;
      }
      if (header.version !== step.expected || !header.meta) return null;
      if (step.op === 'firstUpload' || step.op === 'confirmFirst') {
        if (header.meta['baseline'] || header.meta['flight'] || !header.meta['syncOwner']) throw new Error('mobile.corrupt');
        const confirm = step.op === 'confirmFirst';
        const meta = without<Object>(header.meta, confirm ? ['pendingEntries','initialUpload'] : ['initialUpload']);
        if (confirm) {
          const receipt = header.meta['initialUpload'] as Record<string, Object>;
          const baseline = step.meta['baseline'] as Record<string, Object>;
          if (!receipt || !receipt['publishing'] || !baseline || receipt['checksum'] !== baseline['checksum'] ||
            receipt['remoteKey'] !== step.meta['linkedRemoteKey'] || receipt['workspaceId'] !== step.meta['linkedWorkspaceId'] ||
            !step.meta['baselineHead']) throw new Error('mobile.corrupt');
          const fields: string[] = ['linkedRemote','linkedRemoteKey','linkedWorkspaceId','baseline','baselineHead','revision','lastSyncedAt','dirty','autoBlocked','autoBlockedError','autoFailures','nextAutoAttemptAt'];
          fields.forEach((key: string) => { meta[key] = step.meta[key]; });
        } else if (step.status['initialUpload']) meta['initialUpload'] = step.status['initialUpload'];
        header.meta = meta;
        header.version = util.generateRandomUUID(true);
        this.atomic(this.file, JSON.stringify(header));
        return header.version;
      }
      if (step.op === 'status' || step.op === 'connect') {
        const fields: string[] = ['syncOwner','autoBlocked','autoBlockedError','autoFailures','nextAutoAttemptAt','approvedTarget'];
        if (step.op === 'connect') {
          const current = header.meta;
          if (current['baseline'] || current['flight'] || current['initialUpload'] || current['syncOwner'] ||
            current['remote'] || current['historyProgress'] || !step.status['remote']) throw new Error('mobile.corrupt');
          fields.push('remote','revision','connectionRevision','baselineHead','lastSyncedAt');
        }
        const meta = without<Object>(header.meta, fields);
        fields.forEach((key: string) => {
          if (step.status[key] !== undefined) meta[key] = step.status[key];
        });
        header.meta = meta;
        header.version = util.generateRandomUUID(true);
        this.atomic(this.file, JSON.stringify(header));
        return true;
      }
      if (step.op === 'check') return true;
      throw new Error('mobile.corrupt');
    });
  }
  private readStaged(path: string): string {
    if (!fs.accessSync(path) || fs.statSync(path).size > maxBytes) throw new Error('storage.journal');
    return fs.readTextSync(path);
  }
  // Only publish after the version check under the shared lock. Building
  // thousands of private day files in one UI turn trips the OS watchdog.
  private async replaceTransfer(step: TransferStep, prefix: string): Promise<boolean | null> {
    const generation = this.documentGeneration;
    const current = (): PageHeader | null => {
      const prior = this.header() as PageHeader;
      if (generation !== this.documentGeneration || prior.format !== 2 ||
        prior.version !== step.expected || !prior.meta) return null;
      return prior;
    };
    const lock = this.root + '/workspace.lock';
    if (!withFileLock(lock, current)) return null;
    if (!step.files['manifest.json'] || !step.files['preferences.json'] ||
      !step.meta || !step.entryIndex) throw new Error('mobile.corrupt');
    if (!fs.accessSync(this.objects)) fs.mkdirSync(this.objects, true);
    const header: PageHeader = { format: 2, version: util.generateRandomUUID(true), path: this.root,
      files: step.files, meta: step.meta, catalog: '', entryBytes: 0, months: {} };
    const created: string[] = [];
    let retired: string[] = [];
    let published = false;
    const pages = new Map<string, Record<string, string>>();
    try {
      const slots = Object.keys(step.parts);
      let until = Date.now() + 16;
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (!/^\d+$/.test(slot)) throw new Error('storage.journal');
        const text = this.readStaged(this.root + '/' + prefix + slot + '.json');
        if (this.checksum(prefix, text) !== step.parts[slot]) throw new Error('storage.journal');
        const files = JSON.parse(text) as Record<string, string>;
        const names = Object.keys(files);
        for (let j = 0; j < names.length; j++) {
          const name = names[j];
          if (!entryName.test(name)) throw new Error('mobile.corrupt');
          const month = name.slice(8, 15);
          if (!pages.has(month)) pages.set(month, {});
          const page = pages.get(month)!;
          if (page[name]) throw new Error('mobile.corrupt');
          this.records(name, files[name]);
          page[name] = this.storeObject(files[name], created);
          header.entryBytes += this.entrySize(name, files[name]);
          if (Date.now() >= until || created.length % 32 === 0) {
            await yieldToUI();
            if (generation !== this.documentGeneration) return null;
            until = Date.now() + 16;
          }
        }
      }
      const months = Array.from(pages.keys());
      for (let i = 0; i < months.length; i++) {
        const month = months[i];
        header.months[month] = this.storeObject(JSON.stringify(pages.get(month)!), created);
        if (i % 32 === 31) await yieldToUI();
      }
      return withFileLock(lock, (): boolean | null => {
        const prior = current();
        if (!prior) return null;
        retired = this.referencedObjects(prior);
        this.atomic(this.file, JSON.stringify(header));
        published = true;
        this.installIndex(header, step.entryIndex);
        return true;
      });
    } finally {
      await this.retireTransfer(published ? retired : created, []);
    }
  }
  private storeObject(text: string, created: string[]): string {
    const key = util.generateRandomUUID(true) + '.json';
    this.atomic(this.objects + '/' + key, text);
    created.push(key);
    return key;
  }
  private retire(names: string[]): void {
    names.forEach((key: string) => {
      if (objectName.test(key) || objectTemp.test(key)) {
        try { fs.unlinkSync(this.objects + '/' + key); } catch (_) {}
      }
    });
  }
  private entrySize(key: string, text: string): number {
    return new util.TextEncoder().encodeInto(JSON.stringify(key) + ':' + JSON.stringify(text) + ',').byteLength;
  }
  // Write immutable objects and a new month map first. Atomic replacement of
  // the small header is the commit point. A failed rename keeps the old graph.
  private publish(header: PageHeader, changes: Record<string, string>, removed: string[]): void {
    if (!fs.accessSync(this.objects)) fs.mkdirSync(this.objects, true);
    const created: string[] = [];
    const retired: string[] = [];
    const pages = new Map<string, Record<string, string>>();
    try {
      const deleted = new Set<string>(removed);
      const names = Object.keys(changes).concat(removed);
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        if (!entryName.test(name)) throw new Error('mobile.corrupt');
        const month = name.slice(8, 15);
        if (!pages.has(month)) pages.set(month, this.page(header, month));
        const page = pages.get(month)!;
        if (page[name]) {
          retired.push(page[name]);
          header.entryBytes -= this.entrySize(name, this.object(page[name]));
        }
        if (deleted.has(name)) {
          if (!page[name] || changes[name]) throw new Error('mobile.corrupt');
        } else {
          page[name] = this.storeObject(changes[name], created);
          header.entryBytes += this.entrySize(name, changes[name]);
        }
      }
      pages.forEach((page: Record<string, string>, month: string) => {
        if (header.months[month]) retired.push(header.months[month]);
        const next: Record<string, string> = {};
        Object.keys(page).forEach((name: string) => { if (!deleted.has(name)) next[name] = page[name]; });
        if (Object.keys(next).length) header.months[month] = this.storeObject(JSON.stringify(next), created);
        else header.months = without<string>(header.months, [month]);
      });
      const raw = JSON.stringify(header);
      // The atomic writer bounds each immutable object and the header independently.
      this.atomic(this.file, raw);
    } catch (error) {
      this.retire(created);
      throw error as Error;
    }
    this.retire(retired);
  }
  // A legacy single-file snapshot must be decoded once. All later full
  // commits keep unchanged immutable pages, including their index tokens.
  private paged(value: Snapshot, prior?: PageHeader, before?: Record<string, string>): PageHeader {
    const files: Record<string, string> = {};
    const changes: Record<string, string> = {};
    Object.keys(value.files).forEach((key: string) => {
      if (!key.startsWith('entries/')) files[key] = value.files[key];
      else if (!before || before[key] !== value.files[key]) changes[key] = value.files[key];
    });
    const removed = before ? Object.keys(before).filter((key: string) =>
      key.startsWith('entries/') && value.files[key] === undefined) : [];
    const header: PageHeader = { format: 2, files, meta: value.meta, path: this.root, version: value.version,
      catalog: '', entryBytes: prior ? prior.entryBytes : 0, months: prior ? prior.months : {} };
    this.publish(header, changes, removed);
    return header;
  }
  private indexPath(month: string): string {
    if (!month) return this.root + '/entry-catalog.json';
    if (!monthName.test(month)) throw new Error('mobile.corrupt');
    return this.root + '/entry-months/' + month.replace('/', '-') + '.json';
  }
  private checksum(stamp: string, body: string): string {
    const fields: Record<string, string> = {};
    fields['stamp'] = stamp;
    fields['body'] = body;
    return projectionVersion(fields);
  }
  private cached(month: string, stamp: string): string {
    const path = this.indexPath(month);
    try {
      if (!fs.accessSync(path) || fs.statSync(path).size > maxBytes) return '';
      const entry = JSON.parse(fs.readTextSync(path)) as Envelope;
      if (entry.stamp === stamp && typeof entry.body === 'string' &&
        entry.checksum === this.checksum(stamp, entry.body)) return entry.body;
    } catch (_) {}
    return '';
  }
  private saveIndex(month: string, stamp: string, body: string): void {
    // A failed cache write cannot turn a committed record into a failed one.
    try {
      const folder = this.root + '/entry-months';
      if (month && !fs.accessSync(folder)) fs.mkdirSync(folder, true);
      const value: Envelope = { stamp, body, checksum: this.checksum(stamp, body) };
      this.atomic(this.indexPath(month), JSON.stringify(value));
    } catch (_) {}
  }
  catalog(rebuild: boolean): Catalog | null {
    return withFileLock(this.root + '/workspace.lock', (): Catalog | null => {
      const value = this.header();
      if (!value.meta) return null;
      const header = value.format === 2 ? value as PageHeader : this.paged(value);
      const body = rebuild ? '' : this.cached('', JSON.stringify(header.months));
      if (body) return { stamp: header.version, body, repair: null };
      const months: Record<string, CachedMonth> = {};
      Object.keys(header.months).forEach((key: string) => {
        const stamp = header.months[key];
        if (!objectName.test(stamp)) throw new Error('mobile.corrupt');
        months[key] = { stamp, body: this.cached(key, stamp) };
      });
      const repair: Repair = { files: header.files, months };
      return { stamp: header.version, body: rebuild ? '' : header.catalog, repair };
    });
  }
  indexPage(stamp: string, month: string, offset: number): IndexPage | null {
    return withFileLock(this.root + '/workspace.lock', (): IndexPage | null => {
      if (!monthName.test(month) || !Number.isSafeInteger(offset) || offset < 0) throw new Error('mobile.corrupt');
      const header = this.header() as PageHeader;
      if (header.format !== 2 || !header.meta || header.months[month] !== stamp) return null;
      const page = this.page(header, month);
      const names = Object.keys(page).sort();
      if (offset > names.length) return null;
      const files: Record<string, string> = {};
      let size = 0;
      let i = offset;
      for (; i < names.length && i < offset + 8; i++) {
        const key = page[names[i]];
        const length = fs.statSync(this.objects + '/' + key).size;
        if (i > offset && size + length > 1024 * 1024) break;
        files[names[i]] = this.object(key);
        size += length;
      }
      return { files, more: i < names.length };
    });
  }
  index(stamp: string, month: string, body: string): boolean {
    return withFileLock(this.root + '/workspace.lock', (): boolean => {
      const header = this.header() as PageHeader;
      if (header.format !== 2 || !header.meta) return false;
      if (month) {
        if (!monthName.test(month) || header.months[month] !== stamp) return false;
        this.saveIndex(month, stamp, body);
      } else {
        if (header.version !== stamp) return false;
        this.saveIndex('', JSON.stringify(header.months), body);
      }
      return true;
    });
  }
  select(stamp: string, selection: EntrySelection): Snapshot | null {
    return withFileLock(this.root + '/workspace.lock', (): Snapshot | null => {
      const value = this.header();
      if (value.version !== stamp || value.format !== 2 || !value.meta) return null;
      const result = this.expand(value, selection);
      const meta = value.meta;
      meta['dirty'] = !meta['baseline'] || !!meta['flight'] || !!meta['dirty'];
      result.meta = without<Object>(meta, ['baseline','joinBackups','flight','pendingEntries']);
      return result;
    });
  }
  // Recheck each proof under the write lock with only one month's bodies live.
  private matchMonths(pages: MonthProof[]): boolean {
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const month = this.expand(this.header(), { folders: [page.folder], ids: [] } as EntrySelection);
      if (projectionVersion(month.files) !== page.expected) return false;
    }
    return true;
  }
  entrySync(step: EntrySyncStep): Object | null {
    return withFileLock(this.root + '/workspace.lock', (): Object | null => {
      const header = this.header() as PageHeader;
      if (header.format !== 2 || !header.meta || header.version !== step.stamp) return null;
      const meta = header.meta;
      const base = meta['baseline'] as Record<string, Object>;
      const conflicts = meta['conflicts'] as Object[];
      if (!base || base['kind'] !== 'timeflow-base-v1' || !String(base['checksum']).startsWith('file-months-v2:') ||
        (step.manual !== true && meta['autoSync'] === false) || meta['dirty'] !== (step.action !== 'pull') ||
        meta['recoveryPending'] || meta['historyProgress'] || meta['historyRemaining'] || !conflicts || conflicts.length) return null;
      // expand materializes selected objects into files. Keep the actual
      // header isolated; its file map must never acquire entry bodies.
      const selected = this.expand(this.header(), step.selection);
      const expected = projectionVersion(selected.files);
      if (step.action === 'read' || step.action === 'pull' || step.action === 'page') {
        if (meta['flight'] || meta['syncOwner'] || (step.action === 'read' && !meta['pendingEntries'])) return null;
        selected.meta = without<Object>(meta, ['baseline','joinBackups','flight','pendingEntries']);
        if (step.action === 'page') return { snapshot: selected, expected } as EntryPage;
        return { snapshot: selected, base, expected, pending: meta['pendingEntries'] } as EntryProjection;
      }
      if (!step.owner || !step.batchId || (step.action !== 'checkpoint' && step.expected !== expected)) return null;
      if (step.pages && !this.matchMonths(step.pages)) return null;
      if (step.action === 'checkpoint') {
        const flight = meta['flight'] as Record<string, Object>;
        if (!step.progress || !flight || meta['syncOwner'] !== step.owner || flight['batchId'] !== step.batchId ||
          flight['remoteKey'] !== meta['linkedRemoteKey'] || flight['expectedHead'] !== meta['baselineHead']) return null;
        flight['upload'] = step.progress;
      } else if (step.action === 'claim') {
        const flight = step.flight;
        const sent = flight['sent'] as Record<string, Object>;
        const confirmed = flight['captured'] as Record<string, Object>;
        if (meta['flight'] || meta['syncOwner'] || flight['batchId'] !== step.batchId ||
          flight['remoteKey'] !== meta['linkedRemoteKey'] || flight['expectedHead'] !== meta['baselineHead'] ||
          sent['id'] !== base['id'] || confirmed['id'] !== base['id'] || sent['kind'] !== base['kind'] ||
          confirmed['kind'] !== base['kind'] || confirmed['checksum'] !== sent['checksum'] ||
          Object.keys(confirmed['originals']).length) return null;
        meta['syncOwner'] = step.owner;
        meta['flight'] = flight;
      } else if (step.action === 'confirm') {
        const flight = meta['flight'] as Record<string, Object>;
        if (!step.head || !flight || meta['syncOwner'] !== step.owner || flight['batchId'] !== step.batchId ||
          flight['remoteKey'] !== meta['linkedRemoteKey'] || flight['expectedHead'] !== meta['baselineHead']) return null;
        meta['baseline'] = flight['captured'];
        meta['baselineHead'] = step.head;
        meta['lastSyncedAt'] = step.at;
        meta['dirty'] = false;
        meta['autoFailures'] = 0;
        meta['nextAutoAttemptAt'] = 0;
        header.meta = without<Object>(meta, ['flight','syncOwner','pendingEntries','autoBlocked','autoBlockedError']);
      } else return null;
      header.version = util.generateRandomUUID(true);
      const text = JSON.stringify(header);
      this.atomic(this.file, text);
      return header.version;
    });
  }
  record(input: EntryPatch): string | null {
    return withFileLock(this.root + '/workspace.lock', (): string | null => {
      const header = this.header() as PageHeader;
      if (header.format !== 2 || !header.meta || input.stamp !== header.version || input.expected !== header.version) return null;
      if (input.meta['entryUndo'] === undefined) header.meta = without<Object>(header.meta, ['entryUndo']);
      const meta = header.meta!;
      if (Number(meta['revision']) + 1 !== input.meta['revision']) return null;
      if (input.forceBackup) this.backupLocked(this.expand(this.header()));
      const changed: Record<string, string> = {};
      const pending = (meta['pendingEntries'] || {}) as Record<string, number>;
      const base = meta['baseline'] as Record<string, Object>;
      const pull = input.meta['pull'] as Record<string, Object>;
      if (pull) {
        if (pull['pages'] && !this.matchMonths(pull['pages'] as MonthProof[])) return null;
        if (!base || meta['dirty'] !== false || input.meta['dirty'] !== false || meta['syncOwner'] || meta['flight'] ||
          base['kind'] !== 'timeflow-base-v1' || base['checksum'] !== pull['base'] ||
          meta['linkedRemoteKey'] !== pull['key'] || meta['baselineHead'] !== pull['previous'] ||
          !pull['head'] || !String(pull['checksum']).startsWith('file-months-v2:') ||
          Object.keys(base['originals']).length || Object.keys(pending).length) return null;
        base['checksum'] = pull['checksum'];
        meta['baselineHead'] = pull['head'];
        meta['lastSyncedAt'] = pull['at'];
      } else if (base && base['kind'] === 'timeflow-base-v1') {
        const originals = base['originals'] as Record<string, Object | null>;
        const additions = input.meta['originals'] as Record<string, Object | null>;
        if (!originals || !additions) throw new Error('mobile.corrupt');
        Object.keys(additions).forEach((key: string) => {
          if (originals[key] === undefined) originals[key] = additions[key];
        });
      }
      ['revision','localRevision','dirty','entryUndo','widgetSettings'].forEach((key: string) => {
        if (input.meta[key] !== undefined) meta[key] = input.meta[key];
      });
      const names = Object.keys(input.files);
      const prior = new Map<string, string>();
      const next = new Map<string, string>();
      const pages = new Map<string, Record<string, string>>();
      const paths = names.filter((key: string) => key.startsWith('entries/')).concat(input.removed);
      for (let i = 0; i < paths.length; i++) {
        const key = paths[i];
        if (!entryName.test(key)) throw new Error('mobile.corrupt');
        const month = key.slice(8, 15);
        if (!pages.has(month)) pages.set(month, this.page(header, month));
        const object = pages.get(month)![key];
        if (input.removed.includes(key) && (!object || input.files[key] !== undefined)) throw new Error('mobile.corrupt');
        if (object) this.records(key, this.object(object)).forEach((row: StoredRow) => {
          if (prior.has(row.id)) throw new Error('mobile.corrupt');
          prior.set(row.id, JSON.stringify(row));
        });
      }
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        if (entryName.test(name)) {
          this.records(name, input.files[name]).forEach((row: StoredRow) => {
            if (next.has(row.id)) throw new Error('mobile.corrupt');
            next.set(row.id, JSON.stringify(row));
          });
          changed[name] = input.files[name];
        } else if (name === 'manifest.json' || name === 'preferences.json' ||
          /^(tags|plans)\/[a-zA-Z0-9-]+\.json$/.test(name)) {
          header.files[name] = input.files[name];
        } else throw new Error('mobile.corrupt');
      }
      prior.forEach((value: string, id: string) => {
        if (!next.has(id)) throw new Error('mobile.corrupt');
      });
      next.forEach((value: string, id: string) => {
        if (!pull && prior.get(id) !== value) pending[id] = Number(meta['revision']);
      });
      meta['pendingEntries'] = pending;
      header.version = util.generateRandomUUID(true);
      header.catalog = '';
      this.publish(header, changed, input.removed);
      const parts = input.monthCatalogs;
      if (parts) Object.keys(parts).forEach((month: string) => {
        if (header.months[month]) this.saveIndex(month, header.months[month], parts[month]);
      });
      this.saveIndex('', JSON.stringify(header.months), input.catalog);
      return header.version;
    });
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
    const header = this.header();
    if (header.version !== input.expected) return null;
    const previous = this.expand(header, undefined, input.upgrade === true);
    if (!input.files || !input.files['manifest.json'] || !input.meta) throw new Error('mobile.corrupt');
    const next: Snapshot = { format: 1, files: input.files, meta: input.meta,
      version: util.generateRandomUUID(true), path: this.root };
    // Serialize first; invalid/oversized input must not modify the workspace.
    const encoded = JSON.stringify(next);
    if (new util.TextEncoder().encodeInto(encoded).byteLength > maxBytes) throw new Error('storage.write');
    if (input.upgrade) {
      // The raw header plus the untouched immutable objects form the recovery
      // copy. An earlier attempt may only be reused with identical contents.
      const original = fs.readTextSync(this.file);
      if (!/^[a-zA-Z0-9-]{1,80}$/.test(previous.version)) throw new Error('mobile.corrupt');
      const archive = this.root + '/before-entry-days-' + previous.version + '.json';
      if (!fs.accessSync(archive)) this.atomic(archive, original);
      else if (fs.readTextSync(archive) !== original) throw new Error('mobile.corrupt');
    } else if (previous.meta && input.forceBackup) this.backupLocked(previous);
    const stored = header.format === 2 && !input.upgrade ? this.paged(next, header as PageHeader, previous.files) : this.paged(next);
    // The new immutable month references exist only after publication. Index
    // persistence is optional and must not change the result of the commit.
    this.installIndex(stored, input.entryIndex);
    return next;
  }
  private installIndex(stored: PageHeader, index?: ImportIndex): void {
    if (index) {
      try {
        const months = Object.keys(stored.months);
        for (let i = 0; i < months.length; i++) {
          const month = months[i];
          const stamp = stored.months[month];
          const body = index.monthCatalogs[month];
          if (body && this.cached(month, stamp) !== body) this.saveIndex(month, stamp, body);
        }
        this.saveIndex('', JSON.stringify(stored.months), index.catalog);
      } catch (_) {}
    }
  }
  private ids(): string[] {
    return fs.listFileSync(this.backups).filter((name: string) => backupPattern.test(name)).sort().reverse();
  }
  createBackup(snapshot?: Snapshot): void {
    withFileLock(this.root + '/workspace.lock', (): void => this.backupLocked(snapshot || this.expand(this.header())));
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
        entries: Object.keys(snapshot.files).filter((key: string) => key.startsWith('entries/')).reduce((n: number, key: string) => n + this.records(key, snapshot.files[key]).length, 0),
        bytes: fs.statSync(file).size };
    });
  }
  readBackup(id: string): Snapshot {
    if (!backupPattern.test(id)) throw new Error('backup.invalid');
    return this.decode(fs.readTextSync(this.backups + '/' + id));
  }
}
