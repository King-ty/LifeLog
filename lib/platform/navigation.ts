export type NativeNavigation = {
  onBack(
    handler: () => Promise<void>,
    onError: (error: unknown) => void,
  ): () => void;
  background(): Promise<void>;
};

/** Only native hosts emit this event. A handled press must not also exit. */
export function createNativeNavigation(
  background: () => Promise<void>,
): NativeNavigation {
  return {
    background,
    onBack(handler, onError) {
      let pending = false;
      const listener = (event: Event) => {
        event.preventDefault();
        if (pending) return;
        pending = true;
        void Promise.resolve()
          .then(handler)
          .catch(onError)
          .finally(() => {
            pending = false;
          });
      };
      window.addEventListener('timeflow-back', listener);
      return () => window.removeEventListener('timeflow-back', listener);
    },
  };
}
