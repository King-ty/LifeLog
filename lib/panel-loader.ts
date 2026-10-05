/** Share a chunk request and reuse resolved modules synchronously on later visits. */
export function panelLoader<T>(load: () => Promise<T>) {
  let value: T | undefined;
  let pending: Promise<T> | undefined;
  return {
    peek: () => value,
    load: () => {
      if (value) return Promise.resolve(value);
      if (!pending)
        pending = Promise.resolve()
          .then(load)
          .then((module) => {
            value = module;
            return module;
          })
          .catch((error: unknown) => {
            pending = undefined;
            throw error;
          });
      return pending;
    },
  };
}
