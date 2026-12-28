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

const WORKSPACE_COLLECTIONS = new Set([
  'entries',
  'tasks',
  'notes',
  'plans',
  'planSeries',
  'projects',
  'projectBudgets',
  'habits',
  'habitLogs',
  'templates',
  'categories',
  'tags',
]);
const byId = (a: { id: string }, b: { id: string }) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
function sameCollection(a: { id: string }[], b: { id: string }[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  // Local edits keep both sides in the same order; sort only when a merge or
  // import reordered a collection.
  for (let i = 0; i < a.length; i++)
    if (a[i].id !== b[i].id)
      return sameContent([...a].sort(byId), [...b].sort(byId));
  return sameContent(a, b);
}
/** Same result as comparing workspaceFingerprint() on both sides (ignores
 * updatedAt, collection order and object key order) without serializing. */
export function sameWorkspaceContent(a: unknown, b: unknown) {
  if (a === b) return true;
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (key === 'updatedAt') continue;
    if (WORKSPACE_COLLECTIONS.has(key)) {
      if (
        !sameCollection(
          (left[key] as { id: string }[] | undefined) || [],
          (right[key] as { id: string }[] | undefined) || [],
        )
      )
        return false;
    } else if (!sameContent(left[key], right[key])) return false;
  }
  return true;
}
