/**
 * For immutable UI snapshots only. Each snapshot retains at most one result
 * per selector and is eligible for GC as soon as the view is released.
 * Do not pass a mutable transaction or reuse an object after changing it.
 */
export function snapshotResult<S extends object, Args extends unknown[], R>(
  compute: (snapshot: S, ...args: Args) => R,
) {
  const cache = new WeakMap<S, { args: Args; value: R }>();
  return (snapshot: S, ...args: Args) => {
    const previous = cache.get(snapshot);
    if (
      previous &&
      previous.args.length === args.length &&
      args.every((arg, i) => Object.is(arg, previous.args[i]))
    )
      return previous.value;
    const value = compute(snapshot, ...args);
    cache.set(snapshot, { args, value });
    return value;
  };
}
