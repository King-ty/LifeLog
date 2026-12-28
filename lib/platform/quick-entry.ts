import { browserLanguage } from '../i18n/locale.ts';
import type { WidgetAgenda, WidgetNote } from '../widget-overview.ts';
import type { WidgetStatistics } from '../widget-statistics.ts';
import type { WidgetRequest } from '../widget-actions.ts';
export type WidgetView = {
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
