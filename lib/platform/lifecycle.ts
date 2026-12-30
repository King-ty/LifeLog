export type Stop = () => void;
export type Listen = (event: string, fn: () => void) => Promise<Stop>;
// Disposal covers listeners whose asynchronous native registration resolves
// after React unmounts. Consumers never need their own race-handling wrapper.
export function createLifecycle(native: boolean, listen?: Listen) {
  return {
    online: () =>
      typeof navigator === 'undefined' || navigator.onLine !== false,
    active: () =>
      native ||
      typeof document === 'undefined' ||
      document.visibilityState !== 'hidden',
    // A mobile WebView may freeze its timers as soon as it leaves foreground.
    // Begin the save in the event handler, without waiting for debounce or a
    // microtask. This is best effort, not an OS background execution grant.
    onSuspend(
      save: () => void | Promise<void>,
      onError: (error: unknown) => void = () => {},
    ): Stop {
      let disposed = false;
      const flush = () => {
        if (disposed) return;
        try {
          void Promise.resolve(save()).catch((error) => {
            if (!disposed) onError(error);
          });
        } catch (error) {
          if (!disposed) onError(error);
        }
      };
      const visibility = () => {
        if (document.visibilityState === 'hidden') flush();
      };
      document.addEventListener('visibilitychange', visibility);
      window.addEventListener('pagehide', flush);
      return () => {
        disposed = true;
        document.removeEventListener('visibilitychange', visibility);
        window.removeEventListener('pagehide', flush);
      };
    },
    subscribe(
      wake: () => void,
      onError: (error: unknown) => void = () => {},
    ): Stop {
      let disposed = false;
      let nativeStop: Stop | undefined;
      const changed = () => {
        if (!disposed) wake();
      };
      for (const event of ['focus', 'pageshow', 'online', 'offline'])
        window.addEventListener(event, changed);
      globalThis.document?.addEventListener('visibilitychange', changed);
      if (listen)
        void listen('desktop-wake', changed)
          .then((stop) => {
            if (disposed) stop();
            else nativeStop = stop;
          })
          .catch((error) => {
            if (!disposed) onError(error);
          });
      return () => {
        disposed = true;
        nativeStop?.();
        for (const event of ['focus', 'pageshow', 'online', 'offline'])
          window.removeEventListener(event, changed);
        globalThis.document?.removeEventListener('visibilitychange', changed);
      };
    },
  };
}
