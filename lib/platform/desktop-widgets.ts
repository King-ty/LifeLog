import type { QuickEntryPort } from './quick-entry.ts';

const load = () =>
  import('./desktop-widgets-native.ts').then((m) => m.desktopWidgets);
export const desktopWidgets: QuickEntryPort = {
  publish: async (view) => (await load()).publish(view),
  peek: async () => (await load()).peek(),
  acknowledge: async (id, error) => (await load()).acknowledge(id, error),
  pin: async (kind) => (await load()).pin(kind),
  onOpen(wake) {
    let disposed = false;
    let stop: (() => void) | undefined;
    void load()
      .then((port) => {
        if (!disposed) stop = port.onOpen(wake);
      })
      .catch(() => {
        if (!disposed) wake();
      });
    return () => {
      disposed = true;
      stop?.();
    };
  },
};
