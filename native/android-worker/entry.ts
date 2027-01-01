import { timerBridge } from '../../lib/widget-recording.ts';
import { AppError } from '../../lib/errors.ts';
import { runBackgroundWidget } from '../../lib/widget-background.ts';
import { createI18n, provideEnglishCatalog } from '../../lib/i18n/index.ts';
import { en } from '../../locales/en.ts';

provideEnglishCatalog(en);
import type { WidgetRequest } from '../../lib/widget-actions.ts';
import type { Locale } from '../../lib/i18n/locale.ts';

declare const LifeLogWidget: {
  call(request: string): string;
  finish(result: string): void;
};
function call<T>(operation: string, args: object = {}): T {
  const reply = JSON.parse(
    LifeLogWidget.call(JSON.stringify({ operation, ...args })),
  );
  if (reply.error) throw new Error(reply.error);
  return reply.value;
}
void (async () => {
  const input = call<{
    request: WidgetRequest;
    locale: Locale;
    systemZone: string;
  }>('input');
  if (input.request.kind === 'start' || input.request.kind === 'stop') {
    LifeLogWidget.finish(
      timerBridge(
        (raw) => LifeLogWidget.call(raw),
        JSON.stringify(input.request),
        input.locale,
        input.systemZone,
      ),
    );
    return;
  }
  let retryable = false;
  const storage = <T>(operation: string, args: object = {}): T => {
    try {
      return call<T>(operation, args);
    } catch (error) {
      retryable = true;
      throw error;
    }
  };
  try {
    const view = await runBackgroundWidget(
      input.request,
      {
        plan: (message) => storage<string>('rule', { message }),
        read: async () => storage('read'),
        commit: async (expected, next) =>
          storage('commit', { expected, ...next }),
      },
      input.locale,
      input.systemZone,
    );
    LifeLogWidget.finish(JSON.stringify({ view }));
  } catch (error) {
    LifeLogWidget.finish(
      JSON.stringify({
        error: createI18n(input.locale).message(error),
        review:
          error instanceof AppError &&
          (error.code === 'timer.short' || error.code === 'timer.reversed'),
        retryable:
          retryable ||
          (error instanceof AppError && error.code === 'storage.busy'),
      }),
    );
  }
})();
