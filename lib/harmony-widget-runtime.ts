import {
  prepareBackgroundWidget,
  backgroundWidgetView,
} from './widget-background.ts';
import type { Exchange } from './action-engine.ts';
import { AppError } from './errors.ts';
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
export function prepare(
  snapshot: string,
  request: string,
  plan: Exchange,
): string {
  try {
    if (typeof plan !== 'function') throw new AppError('storage.busy');
    return JSON.stringify(
      prepareBackgroundWidget(
        JSON.parse(snapshot) as DesktopSnapshot,
        JSON.parse(request) as WidgetRequest,
        plan,
      ),
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'storage.busy')
      throw new Error('storage.busy');
    if (
      error instanceof AppError &&
      (error.code === 'timer.short' || error.code === 'timer.reversed')
    )
      return JSON.stringify({ review: true });
    throw error;
  }
}
export function view(
  snapshot: string,
  locale: string,
  zone: string,
  plan: Exchange,
): string {
  if (typeof plan !== 'function') throw new Error('storage.busy');
  return JSON.stringify(
    backgroundWidgetView(
      JSON.parse(snapshot) as DesktopSnapshot,
      locale === 'en' ? 'en' : 'zh-CN',
      zone,
      plan,
    ),
  );
}

export { timerBridge } from './widget-recording.ts';
