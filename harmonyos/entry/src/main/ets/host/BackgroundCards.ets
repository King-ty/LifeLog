import { util, url } from '@kit.ArkTS';
import { i18n } from '@kit.LocalizationKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import * as runtime from '../generated/widget-runtime';
import { WorkspaceFiles, Commit } from './WorkspaceFiles';
import { QuickCards, WidgetView } from './QuickCards';

// Form message handling is short-lived. No UIAbility, WebView, network, or
// resident service. Native CAS and the shared mutations own the durable write.
export class BackgroundCards {
  private store: WorkspaceFiles;
  private cards: QuickCards;
  constructor(filesDir: string) {
    this.store = new WorkspaceFiles(filesDir);
    this.cards = new QuickCards(filesDir);
    runtime.initialize((): string => util.generateRandomUUID(true), (text: string): string => {
      const parsed = new url.URL(text);
      return JSON.stringify({ hostname: parsed.hostname, pathname: parsed.pathname, search: parsed.search,
        hash: parsed.hash, username: parsed.username, password: parsed.password, protocol: parsed.protocol, port: parsed.port });
    });
  }
  async run(value: string = ''): Promise<void> {
    const started = Date.now();
    let phase = 'accept';
    let processed = 0;
    try {
      if (value && !this.cards.accept(value)) throw new Error('stale');
      for (let attempt = 0; attempt < 8; attempt++) {
        if (Date.now() - started > 7000) break;
        const request = this.cards.mutation();
        if (!request) break;
        try {
          phase = 'read';
          const previous = this.store.read();
          phase = 'prepare';
          const input = JSON.parse(runtime.prepare(JSON.stringify(previous), JSON.stringify(request))) as Commit;
          input.expected = previous.version; input.forceBackup = false;
          phase = 'commit';
          if (!this.store.commit(input)) { await this.pause(); continue; }
          phase = 'ack';
          this.cards.acknowledge(request.id);
          processed++;
        } catch (error) {
          if ((error as Error).message === 'storage.busy') { await this.pause(); continue; }
          // Invalid/deleted/conflicted targets must not be replayed later.
          // I/O failures retain the durable request for the next invocation.
          if (phase === 'prepare') this.cards.acknowledge(request.id);
          throw error as Error;
        }
      }
      if (this.cards.mutation()) throw new Error('storage.busy');
      this.cards.setError('');
      phase = 'view';
      await this.refreshView();
      if (value || processed) hilog.info(0, 'LifeLogCard', 'background requests %{public}d, saved in %{public}d ms', processed, Date.now() - started);
    } catch (error) {
      // Keep details out of launcher data/logs: the workspace can contain private text.
      hilog.error(0, 'LifeLogCard', 'background action failed at %{public}s: %{public}s', phase, (error as Error).name);
      this.cards.setError(this.cards.locale() === 'en' ? 'Open LifeLog to review' : '请打开 LifeLog 查看');
      // Refresh expired/deleted targets, but keep visible failure feedback.
      try { await this.refreshView(); } catch (_) {}
      await this.cards.refresh();
    }
  }
  private async refreshView(): Promise<void> {
    const latest = this.store.read();
    if (latest.meta) await this.cards.publish(JSON.parse(runtime.view(JSON.stringify(latest), this.cards.locale(), i18n.getTimeZone().getID())) as WidgetView);
  }
  private pause(): Promise<void> { return new Promise((resolve) => { setTimeout(resolve, 60); }); }
}
