/** Compare JSON record content without allocating a sorted serialization of it.
 * Like canonical(), updatedAt alone is not a user change. This is deliberately
 * not a cache: callers may mutate their workspaces between comparisons.
 */
export function sameContent(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    for (let i = 0; i < a.length; i++) {
      if (i in a !== i in b || !sameContent(a[i], b[i])) return false;
    }
    return true;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const left = a as Record<string, unknown>,
      right = b as Record<string, unknown>;
    let count = 0;
    for (const key of Object.keys(left)) {
      if (key === 'updatedAt') continue;
      if (!Object.hasOwn(right, key) || !sameContent(left[key], right[key]))
        return false;
      count++;
    }
    for (const key of Object.keys(right)) {
      if (key !== 'updatedAt') count--;
    }
    return count === 0;
  }
  // Preserve canonical's JSON treatment of optional primitive values.
  return (JSON.stringify(a) ?? 'null') === (JSON.stringify(b) ?? 'null');
}
