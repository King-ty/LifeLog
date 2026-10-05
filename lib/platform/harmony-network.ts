import type { Stop } from './lifecycle.ts';

// ArkWeb's navigator.onLine can stay false even with a working connection.
// Use the host's default-network signal, retaining unknown as a requestable
// state instead of turning a detector/bridge failure into permanent offline.
export function createHarmonyNetwork(read: () => Promise<boolean | null>) {
  let online: boolean | null = null;
  let revision = 0;
  let stop: Stop | undefined;
  const listeners = new Set<() => void>();
  const update = (value: unknown) => {
    online = typeof value === 'boolean' ? value : null;
    for (const listener of listeners) listener();
  };
  return {
    online: () => online !== false,
    prepare(target: Window) {
      stop?.();
      online = null;
      const refresh = () => {
        const current = ++revision;
        void read().then(
          (value) => {
            if (current === revision) update(value);
          },
          () => {
            if (current === revision) update(null);
          },
        );
      };
      const changed = (event: Event) => {
        revision++;
        update((event as CustomEvent).detail);
      };
      target.addEventListener('timeflow-network', changed);
      target.addEventListener('pageshow', refresh);
      target.addEventListener('focus', refresh);
      stop = () => {
        revision++;
        target.removeEventListener('timeflow-network', changed);
        target.removeEventListener('pageshow', refresh);
        target.removeEventListener('focus', refresh);
      };
      refresh();
    },
    subscribe(wake: () => void): Stop {
      listeners.add(wake);
      return () => {
        listeners.delete(wake);
      };
    },
  };
}
