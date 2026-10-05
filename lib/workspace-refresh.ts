/** Coalesce external refreshes and reject reads superseded by a commit/event. */
export function workspaceRefresh<T>(
  read: () => Promise<T>,
  apply: (state: T) => void,
  fail: (error: unknown) => void,
) {
  let generation = 0,
    running = false,
    pending = false,
    disposed = false;
  async function drain() {
    if (running || disposed) return;
    running = true;
    try {
      while (pending && !disposed) {
        pending = false;
        const captured = generation;
        try {
          const state = await read();
          if (!disposed && captured === generation) apply(state);
        } catch (error) {
          if (!disposed && captured === generation) fail(error);
        }
      }
    } finally {
      running = false;
    }
  }
  return {
    refresh(state?: T) {
      if (disposed) return;
      generation++;
      if (state !== undefined) {
        pending = false;
        apply(state);
      } else {
        pending = true;
        void drain();
      }
    },
    dispose() {
      disposed = true;
      generation++;
      pending = false;
    },
  };
}
