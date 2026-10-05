import { createQuickEntry, type QuickEntryPort } from './quick-entry.ts';
import { invokeDesktop, onDesktopEvent } from './native-bridge.ts';
import { AppError, isErrorCode } from '../errors.ts';

const port = createQuickEntry(
  async <T>(operation: string, payload: Record<string, unknown> = {}) => {
    try {
      return await invokeDesktop<T>('widget_operation', { operation, payload });
    } catch (error) {
      throw new AppError(isErrorCode(error) ? error : 'widget.cache');
    }
  },
);
export const desktopWidgets: QuickEntryPort = {
  ...port,
  onOpen(wake) {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void onDesktopEvent('desktop-widget-open', wake)
      .then((stop) => {
        if (disposed) stop();
        else {
          unlisten = stop;
          // Drain again after registration so a cold-launch URL cannot land
          // between the initial peek and the asynchronous event subscription.
          wake();
        }
      })
      .catch(() => {});
    const stop = port.onOpen(wake);
    return () => {
      disposed = true;
      unlisten?.();
      stop();
    };
  },
};
