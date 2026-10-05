// Bound each locale instance's formatter cache. Options are keyed by value,
// not object identity: callers frequently create literals while rendering rows.
export function formatterCache<T extends object, F>(create: (options: T) => F) {
  const cache = new Map<string, F>();
  return (options: T): F => {
    const prototype = Object.getPrototypeOf(options);
    const descriptors = Object.getOwnPropertyDescriptors(options);
    // Preserve Intl's coercion/getter semantics for unusual caller options.
    if (
      (prototype !== null && prototype !== Object.prototype) ||
      Object.values(descriptors).some(
        (d) =>
          !('value' in d) ||
          !['undefined', 'string', 'number', 'boolean'].includes(
            typeof d.value,
          ) ||
          (typeof d.value === 'number' && !Number.isFinite(d.value)),
      )
    )
      return create(options);
    const key = JSON.stringify(
      Object.keys(descriptors)
        .sort()
        .map((key) => [key, descriptors[key].value]),
    );
    const found = cache.get(key);
    if (found !== undefined) return found;
    const value = create(options); // Invalid options must still throw; never cache errors.
    if (cache.size >= 32) cache.delete(cache.keys().next().value!);
    cache.set(key, value);
    return value;
  };
}
