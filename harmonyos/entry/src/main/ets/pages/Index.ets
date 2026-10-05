import { webview } from '@kit.ArkWeb';
import { MobileHost } from '../host/MobileHost';
import { HabitCardSettings } from '../cards/HabitCardSettings';
if (!AppStorage.has('habitCardConfig')) AppStorage.setOrCreate('habitCardConfig', '');

@Entry
@Component
struct Index {
  @StorageLink('habitCardConfig') formId: string = '';
  controller: webview.WebviewController = new webview.WebviewController();
  host: MobileHost = MobileHost.current!;
  aboutToAppear(): void { this.host.attach(this.controller); }
  onBackPress(): boolean { if (this.formId) { this.formId = ''; return true; } return this.host.back(); }
  build() {
    Stack() {
      Web({ src: 'https://timeflow.local/index.html', controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .databaseAccess(true)
        .fileAccess(false)
        .mixedMode(MixedMode.None)
        .multiWindowAccess(false)
        .keyboardAvoidMode(WebKeyboardAvoidMode.RESIZE_CONTENT)
        .javaScriptProxy({ object: this.host, name: 'TimeFlowNative', methodList: [],
          asyncMethodList: ['postMessage'], controller: this.controller })
        .onPageBegin(() => { this.host.newDocument(); })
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
            response.setResponseMimeType(path.endsWith('.html') ? 'text/html' : path.endsWith('.js') ? 'application/javascript' : path.endsWith('.css') ? 'text/css' : 'application/octet-stream');
            response.setResponseHeader([{ headerKey: 'Cache-Control', headerValue: 'no-store' },
              { headerKey: 'X-Content-Type-Options', headerValue: 'nosniff' }]);
          } catch (_) {
            response.setResponseCode(404); response.setReasonMessage('Not Found'); response.setResponseData('');
          }
          return response;
        })
        .width('100%').height('100%')
      if (this.formId) { HabitCardSettings().id(this.formId) }
    }.width('100%').height('100%')
  }
}
