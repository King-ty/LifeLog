import {
  compactBase,
  expandBase,
  sparse,
  type Originals,
} from '../merge-base.ts';
import {
  entryBaseVersion,
  checkEntryBase,
  originalMark,
} from './web-base-version.ts';
import type { Workspace } from '../core.ts';
import { AppError } from '../errors.ts';

export const originalRange = () =>
  IDBKeyRange.bound(['merge-base'], ['merge-base', []]);
export const originalKey = (name: string) => ['merge-base', name];
function get<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
type Row = { name: string; original: Originals[string] };

/** The baseline header is tiny. Each differing entity owns exactly one
 * preimage, retired only when a new confirmed baseline replaces the old one. */
export function writeBase(
  store: IDBObjectStore,
  current: Workspace,
  base: Workspace | null,
  stamp: string,
) {
  store.delete(originalRange());
  if (!base) {
    store.delete('baseline');
    return;
  }
  const packed = compactBase(current, base, entryBaseVersion, 'by-id');
  const pending = store.transaction.objectStore('pending');
  pending.clear();
  for (const name of Object.keys(packed.originals)) {
    const key = name.includes('/') ? name.split('/') : name;
    pending.put(stamp, key);
  }
  for (const [name, original] of Object.entries(packed.originals))
    store.add(
      { name, original, mark: originalMark(name, original) },
      originalKey(name),
    );
  store.put({ ...packed, originals: {} }, 'baseline');
}
export async function readBase(
  store: IDBObjectStore,
  current: Workspace,
  stored: unknown,
) {
  if (!sparse(stored)) return expandBase(current, stored);
  const rows = await get<Row[]>(store.getAll(originalRange()));
  for (const { name, original } of rows) {
    if (Object.hasOwn(stored.originals, name))
      throw new AppError('sync.baseInvalid');
    stored.originals[name] = original;
  }
  return expandBase(current, stored, checkEntryBase);
}
export async function preserveBase(
  store: IDBObjectStore,
  originals: Originals,
) {
  await Promise.all(
    Object.entries(originals).map(async ([name, original]) => {
      if ((await get(store.getKey(originalKey(name)))) === undefined)
        store.add(
          { name, original, mark: originalMark(name, original) },
          originalKey(name),
        );
    }),
  );
}
