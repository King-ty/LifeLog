import core from 'liblifelog_core.so';
import { common } from '@kit.AbilityKit';
import { certificateManager } from '@kit.DeviceCertificateKit';
import { deviceInfo } from '@kit.BasicServicesKit';
import { webview } from '@kit.ArkWeb';
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { WorkspaceFiles, Commit, EntrySelection, EntryPatch, EntrySyncStep, TransferStep } from './WorkspaceFiles';
import { Credentials, Credential } from './Credentials';
import { NetworkState } from './NetworkState';
import { Reminders, SystemReminder } from './Reminders';
import { ArchiveIO, ArchiveInfo } from './ArchiveIO';
import { readImportedDocument } from './DocumentIO';
import { QuickCards, WidgetView, CardRequest } from './QuickCards';

interface CardResult { value: CardRequest | null; }
interface BooleanResult { value: boolean; }
interface Arguments extends Commit { operation: Object; data: string; offset: number; length: number; stamp: string; month: string; rebuild: boolean; selection: EntrySelection; patch: EntryPatch; step: EntrySyncStep; transfer: TransferStep; view: WidgetView; authorize: boolean; enabled: boolean; items: SystemReminder[]; retain: SystemReminder[]; title: string; body: string; id: string; value: Credential; token: string; url: string; name: string; contents: string; }
interface Request { id: string; command: string; args: Arguments; }
interface Response { id: string; ok: boolean; data: Object | null; code: string; }
const trustedPage = /^https:\/\/timeflow\.local\/index\.html(?:#.*)?$/;
const allowedErrors: string[] = ['mobile.corrupt', 'mobile.credential', 'backup.invalid', 'storage.write', 'storage.busy', 'file.cancelled', 'file.importTooLarge', 'file.invalidJson', 'notification.denied', 'notification.unavailable', 'notification.schedule'];

export class MobileHost {
  static current: MobileHost | null = null;
  static initialize(context: common.UIAbilityContext): void {
    if (!MobileHost.current) MobileHost.current = new MobileHost(context);
  }
  private context: common.UIAbilityContext;
  private store: WorkspaceFiles;
  private cards: QuickCards;
  private reminders: Reminders;
  private openReminders: boolean = false;
  private credentials: Credentials = new Credentials();
  private controller: webview.WebviewController | null = null;
  private replies: webview.WebMessagePort | null = null;
  private lease: string = '';
  private pickerOpen: boolean = false;
  private archives: ArchiveIO = new ArchiveIO();
  private backPending: boolean = false;
  private documentGeneration: number = 0;
  private network: NetworkState = new NetworkState((online: boolean | null) => {
    if (!this.trusted()) return;
    try { this.controller?.setNetworkAvailable(online !== false); } catch (_) {}
    this.emit("window.dispatchEvent(new CustomEvent('timeflow-network',{detail:" + JSON.stringify(online) + '}))');
  });
  private constructor(context: common.UIAbilityContext) {
    this.context = context;
    this.store = new WorkspaceFiles(context.filesDir);
    this.cards = new QuickCards(context.filesDir);
    this.reminders = new Reminders(context);
  }
  attach(controller: webview.WebviewController): void { this.controller = controller; this.network.start(); }
  detach(): void { this.invalidateDocument(); this.network.stop(); this.controller = null; MobileHost.current = null; }
  private trusted(): boolean {
    try { return this.controller !== null && trustedPage.test(this.controller.getUrl()); }
    catch (_) { return false; }
  }
  invalidateDocument(): void {
    this.documentGeneration++;
    this.closeReplies();
    this.store.discardDocumentTransfers();
    this.archives.close();
    this.lease = '';
    this.backPending = false;
  }
  back(): boolean {
    if (!this.trusted() || this.pickerOpen) return false;
    if (!this.backPending) void this.requestBack();
    return true;
  }
  private async requestBack(): Promise<void> {
    this.backPending = true;
    const generation = this.documentGeneration;
    try {
      const unhandled = await this.controller!.runJavaScript(
        "window.dispatchEvent(new Event('timeflow-back',{cancelable:true}))");
      // The page handles popups/navigation and flushes drafts before leaving.
      // During startup there may be no listener yet; allow returning home.
      if (unhandled === 'true' && generation === this.documentGeneration && this.trusted())
        await this.context.moveAbilityToBackground();
    } catch (_) {
      // Keep the page and its unsaved UI intact if the bridge cannot respond.
    } finally {
      if (generation === this.documentGeneration) this.backPending = false;
    }
  }
  notificationOpened(): void {
    this.openReminders = true;
    this.emit("window.dispatchEvent(new Event('timeflow-open-reminders'))");
  }
  habitCards(): QuickCards { return this.cards; }
  quickOpened(value: string): void {
    try {
      if (value.startsWith('habit-config:')) {
        const id = value.slice(13);
        if (this.cards.configurable(id)) AppStorage.setOrCreate('habitCardConfig', id);
        return;
      }
      if (this.cards.accept(value)) this.emit("window.dispatchEvent(new Event('timeflow-quick-entry'))");
      else if (value.startsWith('habit:')) {
        this.cards.accept('habits');
        this.emit("window.dispatchEvent(new Event('timeflow-quick-entry'))");
      }
    } catch (_) {}
  }
  foreground(): void {
    if (!this.trusted()) return;
    this.controller?.onActive();
    this.network.start();
    this.network.refresh();
    this.emit("window.dispatchEvent(new Event('pageshow'))");
  }
  background(): void {
    if (!this.trusted()) return;
    // Best effort: saved timer timestamps survive termination; drafts require
    // the host callback to run before the OS freezes the process.
    this.emit("window.dispatchEvent(new Event('pagehide'))");
  }
  private emit(script: string): void {
    if (!this.trusted()) return;
    this.controller?.runJavaScript(script).catch(() => {});
  }
  // API 12 asyncMethodList is fire-and-forget. Deliver an explicit response.
  postMessage(raw: string): void {
    if (!this.trusted() || raw.length > 128 * 1024 * 1024) return;
    let request: Request;
    try { request = JSON.parse(raw) as Request; } catch (_) { return; }
    if (!request || typeof request.id !== 'string' || !/^[0-9a-f-]{36}$/.test(request.id) || !request.args) return;
    const generation = this.documentGeneration;
    this.execute(request).then((data: Object | null) => {
      this.reply(generation, { id: request.id, ok: true, data, code: '' });
    }).catch((error: Error) => {
      // Node-API rejects failed Git jobs with null. Every request still needs a reply.
      const code = error && allowedErrors.includes(error.message) ? error.message : 'mobile.operation';
      this.reply(generation, { id: request.id, ok: false, data: null, code });
    });
  }
  private closeReplies(): void {
    try { this.replies?.close(); } catch (_) {}
    this.replies = null;
  }
  // One port per trusted document. Generating a new script containing each
  // batch exhausts the ArkTS shared heap during large restores.
  private reply(generation: number, response: Response): void {
    if (generation !== this.documentGeneration || !this.trusted()) return;
    try {
      if (!this.replies) {
        const ports = this.controller!.createWebMessagePorts();
        this.replies = ports[0];
        this.replies.onMessageEvent(() => {});
        this.controller!.postMessage('lifelog-native-v1', [ports[1]], 'https://timeflow.local');
      }
      this.replies.postMessageEvent(JSON.stringify(response));
    } catch (_) {
      this.closeReplies();
      // Only send a fixed error and the validated request ID via script.
      this.emit("window.dispatchEvent(new CustomEvent('timeflow-native-result',{detail:{id:'" +
        response.id + "',ok:false,code:'mobile.bridge'}}))");
    }
  }
  private async execute(request: Request): Promise<Object | null> {
    const args = request.args;
    switch (request.command) {
      case 'git_cache': return await this.gitCache(args.operation);
      case 'widgetPublish': await this.cards.publish(args.view); return null;
      case 'widgetPeek': return { value: this.cards.peek() } as CardResult;
      case 'widgetAck': this.cards.acknowledge(args.id); return null;
      case 'widgetPin': return { value: false } as BooleanResult;
      case 'reminder_system_status': return this.reminders.status(args.authorize === true);
      case 'reminder_system_reconcile': return this.reminders.reconcile(args.items, args.retain, args.enabled !== false);
      case 'test_scheduled_reminder': return this.reminders.testScheduled(args.title, args.body);
      case 'send_reminder': await this.reminders.send(args.title, args.body); return null;
      case 'reminder_open_request': return this.openReminders;
      case 'reminder_ack_open_request': this.openReminders = false; return null;
      case 'network_status': return this.network.refresh();
      case 'app_background': await this.context.moveAbilityToBackground(); return null;
      case 'core_command': return core.decide(args.data);
      case 'workspace_catalog': return this.store.catalog(args.rebuild);
      case 'workspace_index_page': return this.store.indexPage(args.stamp, args.month, args.offset);
      case 'workspace_index': return this.store.index(args.stamp, args.month, args.body);
      case 'workspace_select': return this.store.select(args.stamp, args.selection);
      case 'workspace_record': return this.store.record(args.patch);
      case 'workspace_transfer': return this.store.transfer(args.transfer);
      case 'workspace_entry_sync': return this.store.entrySync(args.step);
      case 'workspace_manifest': return this.store.manifest();
      case 'workspace_read': return this.store.read(args.upgrade === true);
      case 'workspace_commit': return this.store.commit(args);
      case 'backups_create': this.store.createBackup(); return null;
      case 'backups_list': return this.store.listBackups();
      case 'backups_read': return this.store.readBackup(args.id);
      case 'credential_read': return this.credentials.read();
      case 'credential_write': this.credentials.write(args.value); return null;
      case 'sync_acquire':
        if (this.lease) return null;
        this.lease = util.generateRandomUUID(true); return this.lease;
      case 'sync_release':
        if (args.token === this.lease) this.lease = '';
        return null;
      case 'open_external':
        if (!/^https:\/\/[^\s]+$/.test(args.url)) throw new Error('mobile.operation');
        await this.context.startAbility({ action: 'ohos.want.action.viewData', uri: args.url });
        return null;
      case 'archive_create': return this.archives.create(this.context.cacheDir);
      case 'archive_append': this.archives.append(args.id, args.data); return null;
      case 'archive_choose': return await this.importFile(true);
      case 'archive_read': return this.archives.read(args.id, args.offset, args.length);
      case 'archive_save': return await this.exportFile(args.name, '', args.id);
      case 'archive_discard': this.archives.discard(args.id); return null;
      case 'export_file': return await this.exportFile(args.name, args.contents);
      case 'import_file': return await this.importFile();
      default: throw new Error('mobile.operation');
    }
  }
  private async gitCache(operation: Object): Promise<Object> {
    // Host-only paths. Older systems without the system CA directory keep
    // using the provider API, with normal certificate validation.
    const git = (await import('liblifelog_git.so')).default;
    let roots = '';
    if (deviceInfo.sdkApiVersion >= 18) {
      try {
        roots = certificateManager.getCertificateStorePath({
          certType: certificateManager.CertType.CA_CERT_SYSTEM
        });
      } catch (_) {}
    }
    const result = await git.execute(this.context.cacheDir + '/lifelog-git', roots, JSON.stringify(operation));
    return JSON.parse(result) as Object;
  }
  private async exportFile(name: string, contents: string, archive: string = ''): Promise<null> {
    if (this.pickerOpen || !/^[A-Za-z0-9_.-]+\.(json|csv|txt|zip)$/.test(name)) throw new Error('mobile.operation');
    this.pickerOpen = true;
    try {
      const generation = this.documentGeneration;
      const options = new picker.DocumentSaveOptions();
      options.newFileNames = [name];
      const uris = await new picker.DocumentViewPicker(this.context).save(options);
      if (generation !== this.documentGeneration || !uris.length) throw new Error('file.cancelled');
      if (archive) { await this.archives.save(archive, uris[0]); return null; }
      const file = fs.openSync(uris[0], fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
      try {
        const bytes = new util.TextEncoder().encodeInto(contents);
        let written = 0;
        while (written < bytes.byteLength) {
          const count = fs.writeSync(file.fd, bytes.buffer.slice(written), { offset: written });
          if (count <= 0) throw new Error('mobile.operation');
          written += count;
        }
        fs.fsyncSync(file.fd);
      } finally { fs.closeSync(file); }
      return null;
    } finally { this.pickerOpen = false; }
  }
  private async importFile(archive: boolean = false): Promise<ArchiveInfo | string | null> {
    if (this.pickerOpen) throw new Error('mobile.operation');
    this.pickerOpen = true;
    try {
      const generation = this.documentGeneration;
      const options = new picker.DocumentSelectOptions();
      options.maxSelectNumber = 1;
      const uris = await new picker.DocumentViewPicker(this.context).select(options);
      if (generation !== this.documentGeneration || !uris.length) return null;
      if (archive) return this.archives.open(uris[0]);
      const file = fs.openSync(uris[0], fs.OpenMode.READ_ONLY);
      try {
        return readImportedDocument(file.fd);
      } finally { fs.closeSync(file); }
    } finally { this.pickerOpen = false; }
  }
}
