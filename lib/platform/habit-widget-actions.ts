import { applyHabitWidgetRequest } from '../widget-habits.ts';
import { loadWidgetSnapshot } from '../widget-snapshot.ts';
import type { LocalState } from '../local-state.ts';
import type { WidgetRequest } from '../widget-actions.ts';
import type { createI18n } from '../i18n/index.ts';
import type { QuickEntryPort } from './quick-entry.ts';

/** Loaded only for an actual habit-widget action, never during phone startup. */
export async function handleHabitWidgetAction(
  request: WidgetRequest,
  options: {
    blocked: boolean;
    onError?(message: string): void;
    flush(): Promise<void>;
    save(apply: (state: LocalState) => void): Promise<LocalState>;
    port: QuickEntryPort;
    zone: string;
    i18n: Pick<
      ReturnType<typeof createI18n>,
      'tr' | 'duration' | 'dateTime' | 'message'
    >;
  },
) {
  const { port, i18n, zone } = options;
  let next: LocalState;
  try {
    if (options.blocked)
      throw new Error(i18n.tr('请先保存或关闭当前编辑，再点击桌面快捷入口'));
    await options.flush();
    next = await options.save((state) =>
      applyHabitWidgetRequest(state, request),
    );
  } catch (error) {
    await port.acknowledge(request.id, i18n.message(error));
    options.onError?.(i18n.message(error));
    return true;
  }
  // A display refresh failure does not undo a successful transaction. The
  // ordinary publication effect retries; commit-before-ack replay is idempotent.
  await loadWidgetSnapshot(next, zone, Date.now(), true, i18n, true)
    .then((view) => port.publish(view))
    .catch(() => {});
  return true;
}
