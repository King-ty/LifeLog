import { browserLanguage } from '../i18n/locale.ts';
import type { WidgetAgenda, WidgetNote } from '../widget-overview.ts';
import type { WidgetStatistics } from '../widget-statistics.ts';
import type { WidgetRequest } from '../widget-actions.ts';
export type WidgetView = {
  timers?: import('../widget-timers.ts').WidgetTimers;
  privacy?: import('../display-privacy.ts').DisplayPrivacy;
  statistics?: WidgetStatistics;
  agenda?: WidgetAgenda;
  latestNote?: WidgetNote;
  habits?: import('../widget-habits.ts').WidgetHabits;
  revision?: number;
  locale?: string;
  workspaceId: string;
  entryId: string | null;
  startedAt: string | null;
  title: string;
  subtitle: string;
  color: string;
  labels: {
    manual?: string;
    shortStart?: string;
    shortStop?: string;
    start: string;
    stop: string;
    note: string;
    quick: string;
    hint: string;
  };
};
export type QuickEntryPort = {
  publish(view: WidgetView): Promise<void>;
  peek(): Promise<WidgetRequest | null>;
  acknowledge(id: string, error?: string): Promise<void>;
  onOpen(wake: () => void): () => void;
  pin(
    kind?: 'timer' | 'statistics' | 'agenda' | 'note' | 'habits' | 'habit',
  ): Promise<boolean>;
};

export type WidgetHandler = (
  request: WidgetRequest,
) => Promise<boolean | 'review'>;

// Only one native request may own the editor. Keep that request durable until
// the prompt closes, so terminating the process while deciding cannot drop it.
export function createWidgetInbox() {
  let processing = false;
  let rerun = false;
  let reviewing = '';
  return async (
    port: Pick<QuickEntryPort, 'peek' | 'acknowledge'>,
    handle: WidgetHandler,
    resume = false,
  ) => {
    if (reviewing && !resume) return;
    if (processing) {
      rerun = true;
      return;
    }
    processing = true;
    try {
      if (reviewing) {
        await port.acknowledge(reviewing);
        reviewing = '';
      }
      do {
        rerun = false;
        while (true) {
          const request = await port.peek();
          if (!request) break;
          const result = await handle(request);
          if (result === 'review') {
            reviewing = request.id;
            return;
          }
          if (!result) break;
          await port.acknowledge(request.id);
        }
      } while (rerun);
    } finally {
      processing = false;
    }
  };
}

export function createQuickEntry(
  operation: <T>(name: string, payload?: Record<string, unknown>) => Promise<T>,
): QuickEntryPort {
  // Preserve publication order without holding up an already committed save.
  let tail = Promise.resolve();
  return {
    publish(view) {
      const next = tail
        .catch(() => {})
        .then(() =>
          operation<void>('widgetPublish', {
            view: { ...view, locale: browserLanguage().locale },
          }),
        );
      tail = next;
      return next;
    },
    peek: async () =>
      (await operation<{ value: WidgetRequest | null }>('widgetPeek')).value,
    acknowledge: (id, error) => operation<void>('widgetAck', { id, error }),
    pin: async (kind = 'timer') =>
      (await operation<{ value: boolean }>('widgetPin', { kind })).value,
    onOpen(wake) {
      window.addEventListener('timeflow-quick-entry', wake);
      window.addEventListener('pageshow', wake);
      wake(); // Also consume a cold launch after the WebView finishes loading.
      return () => {
        window.removeEventListener('timeflow-quick-entry', wake);
        window.removeEventListener('pageshow', wake);
      };
    },
  };
}
