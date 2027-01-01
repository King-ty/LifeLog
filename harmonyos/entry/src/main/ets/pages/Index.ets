import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { util } from '@kit.ArkTS';
import { window } from '@kit.ArkUI';
import { webview } from '@kit.ArkWeb';
import { MobileHost } from '../host/MobileHost';
import { HabitCardSettings } from '../cards/HabitCardSettings';
if (!AppStorage.has('habitCardConfig')) AppStorage.setOrCreate('habitCardConfig', '');

const privacyStore: string = 'lifelog_privacy';
const appPage: string = 'https://timeflow.local/index.html';
enum PageIssue { None, Unresponsive, Exited }
const privacyVersionKey: string = 'acceptedVersion';
// Matches the effective date in public/privacy.html; bump it when the policy
// materially changes so existing installs are asked again.
const privacyPolicyVersion: string = '2026-12-27';
const privacySummary: string =
  'LifeLog 是本地优先的时间记录与生活日志应用，不运营账号系统，也不收集你的个人信息。\n\n' +
  '• 你的记录默认仅保存在本机；只有你主动在设置中配置 GitHub 或 Gitee 同步时，才会把工作区内容发送到你自己指定的数据仓库。\n' +
  '• 网络权限仅用于连接你自己配置的同步仓库；通知与代理提醒仅在你为日程或待办开启提醒时使用；文件选择器仅在你主动导入或导出时访问你选择的文件。\n' +
  '• 桌面服务卡片在本机主应用与卡片之间传递展示快照与操作请求。\n\n' +
  '请阅读下方完整隐私政策。点击「同意并继续」即表示你已阅读并知悉上述内容；点击「不同意并退出」将关闭应用，不会读取或写入任何记录。';

@Entry
@Component
struct Index {
  @StorageLink('habitCardConfig') formId: string = '';
  @State privacyAccepted: boolean = false;
  @State pageIssue: PageIssue = PageIssue.None;
  @State safeTop: number = 0;
  @State safeBottom: number = 0;
  private policyText: string = '';
  private mainWindow: window.Window | null = null;
  controller: webview.WebviewController = new webview.WebviewController();
  host: MobileHost = MobileHost.current!;

  aboutToAppear(): void {
    this.policyText = this.loadPolicyText();
    void this.watchAvoidArea();
    if (this.readAcceptedVersion() === privacyPolicyVersion) this.enterApp();
  }
  aboutToDisappear(): void {
    try { this.mainWindow?.off('avoidAreaChange'); } catch (_) {}
    this.mainWindow = null;
  }
  onBackPress(): boolean {
    if (!this.privacyAccepted) return false;
    if (this.formId) { this.formId = ''; return true; }
    if (this.pageIssue !== PageIssue.None) return false;
    return this.host.back();
  }

  private abilityContext(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext;
  }
  private loadPolicyText(): string {
    try {
      const bytes = this.abilityContext().resourceManager.getRawFileContentSync('privacy.txt');
      return util.TextDecoder.create('utf-8').decodeToString(bytes);
    } catch (_) {
      return privacySummary;
    }
  }
  private readAcceptedVersion(): string {
    try {
      const store = preferences.getPreferencesSync(this.abilityContext(), { name: privacyStore });
      const value = store.getSync(privacyVersionKey, '');
      return typeof value === 'string' ? value : '';
    } catch (_) {
      return '';
    }
  }
  private acceptPrivacy(): void {
    try {
      const store = preferences.getPreferencesSync(this.abilityContext(), { name: privacyStore });
      store.putSync(privacyVersionKey, privacyPolicyVersion);
      store.flush();
    } catch (_) {}
    this.enterApp();
  }
  private declinePrivacy(): void {
    try { void this.abilityContext().terminateSelf(); } catch (_) {}
  }
  private enterApp(): void {
    this.host.attach(this.controller);
    this.privacyAccepted = true;
  }

  private reloadPage(): void {
    if (!this.privacyAccepted || this.pageIssue === PageIssue.None) return;
    // A busy page may recover with edits intact. Only reload on a user tap.
    try { this.controller.loadUrl(appPage); } catch (_) {}
  }

  @Builder
  pageRecovery() {
    Column() {
      Column({ space: 14 }) {
        Text(this.pageIssue === PageIssue.Exited ?
          $r('app.string.page_stopped') : $r('app.string.page_waiting'))
          .fontSize(21).fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.consent_title')).width('100%')
        Text(this.pageIssue === PageIssue.Exited ?
          $r('app.string.page_stopped_hint') : $r('app.string.page_waiting_hint'))
          .fontSize(15).lineHeight(23).fontColor($r('app.color.card_text')).width('100%')
        Button($r('app.string.page_reload'))
          .width('100%').height(46).margin({ top: 6 })
          .fontColor($r('app.color.card_on_accent'))
          .backgroundColor($r('app.color.card_accent_fill'))
          .onClick(() => { this.reloadPage(); })
      }.width('100%').constraintSize({ maxWidth: 420 })
    }
    .width('100%').height('100%').justifyContent(FlexAlign.Center)
    .padding({ top: this.safeTop, bottom: this.safeBottom, left: 28, right: 28 })
    .backgroundColor($r('app.color.start_background'))
  }

  private async watchAvoidArea(): Promise<void> {
    try {
      const win = await window.getLastWindow(this.abilityContext());
      this.mainWindow = win;
      this.readAvoidArea(win);
      win.on('avoidAreaChange', () => { this.readAvoidArea(win); });
    } catch (_) {}
  }
  private readAvoidArea(win: window.Window): void {
    try {
      const system = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
      const indicator = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR);
      const ui = this.getUIContext();
      this.safeTop = Math.max(0, Math.round(ui.px2vp(system.topRect.height)));
      this.safeBottom = Math.max(0, Math.round(ui.px2vp(indicator.bottomRect.height)));
      this.injectSafeArea();
    } catch (_) {}
  }
  // ArkWeb reports env(safe-area-inset-*) as 0, so hand the real insets to CSS.
  private injectSafeArea(): void {
    if (!this.privacyAccepted) return;
    const script = "(()=>{const s=document.documentElement.style;" +
      "s.setProperty('--lifelog-safe-top','" + this.safeTop + "px');" +
      "s.setProperty('--lifelog-safe-bottom','" + this.safeBottom + "px');})()";
    this.controller.runJavaScript(script).catch(() => {});
  }

  @Builder
  privacyConsent() {
    Column() {
      Text('隐私政策提示')
        .fontSize(22).fontWeight(FontWeight.Bold).fontColor($r('app.color.consent_title'))
        .width('100%').margin({ bottom: 12 })
      Scroll() {
        Column() {
          Text(privacySummary)
            .fontSize(14).lineHeight(22).fontColor($r('app.color.consent_title'))
            .width('100%').margin({ bottom: 16 })
          Text(this.policyText)
            .fontSize(13).lineHeight(21).fontColor($r('app.color.card_text'))
            .width('100%')
            .padding(14)
            .borderRadius(14)
            .backgroundColor($r('app.color.card_bg'))
            .border({ width: 1, color: $r('app.color.consent_border') })
        }.width('100%').alignItems(HorizontalAlign.Start)
      }
      .layoutWeight(1).width('100%').scrollBar(BarState.Auto).align(Alignment.TopStart)
      Row({ space: 12 }) {
        Button('不同意并退出')
          .layoutWeight(1).height(46).fontSize(15)
          .fontColor($r('app.color.card_text'))
          .backgroundColor($r('app.color.card_button_soft'))
          .onClick(() => { this.declinePrivacy(); })
        Button('同意并继续')
          .layoutWeight(1).height(46).fontSize(15)
          .fontColor($r('app.color.card_on_accent'))
          .backgroundColor($r('app.color.card_accent_fill'))
          .onClick(() => { this.acceptPrivacy(); })
      }.width('100%').margin({ top: 16 })
    }
    .width('100%').height('100%')
    .padding({ top: this.safeTop + 24, bottom: this.safeBottom + 20, left: 20, right: 20 })
    .backgroundColor($r('app.color.start_background'))
  }

  build() {
    Stack() {
      if (this.privacyAccepted) {
        Web({ src: appPage, controller: this.controller })
          .javaScriptAccess(true)
          .domStorageAccess(true)
          .databaseAccess(true)
          .fileAccess(false)
          .mixedMode(MixedMode.None)
          .multiWindowAccess(false)
          .keyboardAvoidMode(WebKeyboardAvoidMode.RESIZE_CONTENT)
          .javaScriptProxy({ object: this.host, name: 'TimeFlowNative', methodList: [],
            asyncMethodList: ['postMessage'], controller: this.controller })
          .onPageBegin(() => { this.host.invalidateDocument(); this.injectSafeArea(); })
          .onPageEnd(() => { this.injectSafeArea(); })
          .onRenderExited(() => {
            this.host.invalidateDocument();
            this.pageIssue = PageIssue.Exited;
          })
          .onRenderProcessNotResponding(() => {
            if (this.pageIssue === PageIssue.None) this.pageIssue = PageIssue.Unresponsive;
          })
          .onRenderProcessResponding(() => {
            if (this.pageIssue === PageIssue.Unresponsive) this.pageIssue = PageIssue.None;
          })
          .onFirstContentfulPaint(() => { this.pageIssue = PageIssue.None; })
          .onLoadIntercept((event) => {
            if (!event) return true;
            return !/^https:\/\/timeflow\.local\/index\.html(?:#.*)?$/.test(event.data.getRequestUrl());
          })
          .onInterceptRequest((event) => {
            const response = new WebResourceResponse();
            if (!event) {
              response.setResponseCode(403); response.setReasonMessage('Forbidden'); response.setResponseData('');
              return response;
            }
            const url = event.request.getRequestUrl();
            // GitHub fetch is CORS-enabled and cannot load scripts/frames under
            // the packaged CSP. All application assets stay inside the HAP.
            if (url.startsWith('https://api.github.com/') || url.startsWith('https://gitee.com/api/v5/')) return null;
            const prefix = 'https://timeflow.local/';
            const path = url.startsWith(prefix) ? url.slice(prefix.length) : '';
            if (!/^(index\.html|assets\/[A-Za-z0-9_.-]+)$/.test(path)) {
              response.setResponseCode(403); response.setReasonMessage('Forbidden'); response.setResponseData('');
              return response;
            }
            try {
              const content = this.getUIContext().getHostContext()!.resourceManager.getRawFileContentSync('web/' + path);
              response.setResponseData(content.buffer);
              response.setResponseCode(200);
              response.setReasonMessage('OK');
              response.setResponseEncoding('utf-8');
              response.setResponseMimeType(path.endsWith('.html') ? 'text/html' : path.endsWith('.js') ? 'application/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
              response.setResponseHeader([{ headerKey: 'Cache-Control', headerValue: 'no-store' },
                { headerKey: 'X-Content-Type-Options', headerValue: 'nosniff' }]);
            } catch (_) {
              response.setResponseCode(404); response.setReasonMessage('Not Found'); response.setResponseData('');
            }
            return response;
          })
          .width('100%').height('100%')
        if (this.pageIssue !== PageIssue.None) { this.pageRecovery() }
        if (this.formId) { HabitCardSettings().id(this.formId) }
      } else {
        this.privacyConsent()
      }
    }.width('100%').height('100%')
  }
}
