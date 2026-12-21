import {
  prepareBackgroundWidget,
  backgroundWidgetView,
} from './widget-background.ts';
import { configure } from './harmony-widget-shims.ts';
import { provideEnglishCatalog } from './i18n/index.ts';
import { en } from '../locales/en.ts';
import type { DesktopSnapshot } from './desktop-state.ts';
import type { WidgetRequest } from './widget-actions.ts';

provideEnglishCatalog(en);

// JSON is the typed boundary between ArkTS and the generated JavaScript module.
// There is no WebView, eval, networking, credential access, or new data format.
export function initialize(
  uuid: () => string,
  parseUrl: (text: string) => string,
) {
  configure(uuid, parseUrl);
}
export function prepare(snapshot: string, request: string): string {
  return JSON.stringify(
    prepareBackgroundWidget(
      JSON.parse(snapshot) as DesktopSnapshot,
      JSON.parse(request) as WidgetRequest,
    ),
  );
}
export function view(snapshot: string, locale: string, zone: string): string {
  return JSON.stringify(
    backgroundWidgetView(
      JSON.parse(snapshot) as DesktopSnapshot,
      locale === 'en' ? 'en' : 'zh-CN',
      zone,
    ),
  );
}
